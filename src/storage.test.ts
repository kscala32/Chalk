import { describe, it, expect } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { DocumentStore, atomicWrite, normalizeBoard } from './storage';
const makeBoard = () => normalizeBoard({ formatVersion: 1, boardId: crypto.randomUUID(), elements: [{ id: 'node', type: 'rectangle', x: 0, y: 0, width: 100, height: 100 }] });
async function setup() { const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'visual-store-')); return { directory, store: new DocumentStore(path.join(directory, 'recovery')), file: path.join(directory, 'board.visualboard') }; }
describe('queued document saves and recovery', () => {
    it('migrates Milestone0 optional metadata without changing elements', () => {
        const legacy = { formatVersion: 1, boardId: 'old', elements: [] };
        const board = normalizeBoard(legacy);
        expect(board.elements).toEqual([]); expect(board.revision).toBeTruthy(); expect(board.receipts).toEqual([]); expect(legacy).not.toHaveProperty('revision');
    });
    it('writes complete data before and after an interrupted rename', async () => {
        const { file } = await setup(); await fs.writeFile(file, 'old');
        await expect(atomicWrite(file, 'new', phase => { if (phase === 'beforeRename') throw new Error('crash'); })).rejects.toThrow();
        expect(await fs.readFile(file, 'utf8')).toBe('old');
        await expect(atomicWrite(file, 'new', phase => { if (phase === 'afterRename') throw new Error('crash'); })).rejects.toThrow();
        expect(await fs.readFile(file, 'utf8')).toBe('new');
    });
    it('preserves external edits and saves an independent board with Save As', async () => {
        const { store, file, directory } = await setup(); const board = makeBoard();
        await store.newBoard(board); await store.save(board, file);
        await fs.writeFile(file, 'external change');
        await expect(store.save(board, file)).rejects.toThrow('outside');
        expect(await fs.readFile(file, 'utf8')).toBe('external change');
        const copy = await store.save(board, path.join(directory, 'copy.visualboard'), true);
        expect(copy.document.boardId).not.toBe(board.boardId); await store.flush();
    });
    it('keeps edits made during a save dirty', async () => {
        const { store, file } = await setup(); const first = makeBoard(); await store.newBoard(first);
        const saving = store.save(first, file);
        const newer = { ...first, revision: crypto.randomUUID(), title: 'new edit' }; store.sync(newer);
        await saving; expect(store.dirty).toBe(true); expect(store.document.title).toBe('new edit'); await store.flush();
    });
    it('recovers unnamed boards and preserves diverged named sources', async () => {
        const { store, file, directory } = await setup(); const board = makeBoard(); await store.newBoard(board); await store.flush();
        const restarted = new DocumentStore(path.join(directory, 'recovery'));
        let recovery = (await restarted.recoveries())[0]; expect(recovery.document.boardId).toBe(board.boardId);
        await store.save(board, file);
        store.sync({ ...board, revision: crypto.randomUUID(), title: 'Unsaved' }); await store.flush();
        await fs.writeFile(file, 'changed externally');
        recovery = (await restarted.recoveries())[0]; expect(recovery.conflict).toBe(true);
        const restored = await restarted.recover(recovery.id); expect(restored.path).toBeNull(); expect(restored.document.boardId).not.toBe(board.boardId);
        expect(await fs.readFile(file, 'utf8')).toBe('changed externally'); await restarted.flush();
    });
    it('persists scene and receipt before acknowledging and rejects duplicates', async () => {
        const { store, directory } = await setup(); const board = makeBoard(); await store.newBoard(board);
        const candidate = { ...board, revision: crypto.randomUUID(), title: 'accepted' };
        await store.commit(candidate, 'proposal-1', current => { expect(current.revision).toBe(board.revision); });
        const restarted = new DocumentStore(path.join(directory, 'recovery'));
        const recovery = (await restarted.recoveries())[0]; expect(recovery.document.title).toBe('accepted'); expect(recovery.document.receipts).toEqual(['proposal-1']);
        await expect(store.commit(candidate, 'proposal-1', () => {})).rejects.toThrow('Duplicate'); await store.flush();
    });
    it('keeps proposal pending when checkpoint commit fails', async () => {
        const { directory } = await setup(); const obstruction = path.join(directory, 'file'); await fs.writeFile(obstruction, 'not a directory');
        const store = new DocumentStore(obstruction); const board = makeBoard(); store.document = board;
        await expect(store.commit({ ...board, revision: crypto.randomUUID() }, 'proposal-1', () => {})).rejects.toThrow();
        expect(store.document.revision).toBe(board.revision); expect(store.document.receipts).toEqual([]);
    });
    it('serializes simultaneous saves by this writer without reporting a false external conflict', async () => {
        const { store, file } = await setup(); const first = makeBoard(); await store.newBoard(first);
        const next = { ...first, title: 'second save', revision: crypto.randomUUID() };
        await Promise.all([store.save(first, file), store.save(next, file)]);
        expect(JSON.parse(await fs.readFile(file, 'utf8')).title).toBe('second save'); await store.flush();
    });
    it('retains deduplication receipts after recovery dismissal and reopening an older saved file', async () => {
        const { store, file, directory } = await setup(); const board = makeBoard(); await store.newBoard(board); await store.save(board, file);
        await store.commit({ ...board, revision: crypto.randomUUID(), title: 'proposal applied' }, 'receipt', () => {});
        const recovery = (await store.recoveries())[0]; await store.discardRecovery(recovery.id);
        const restarted = new DocumentStore(path.join(directory, 'recovery')); await restarted.open(file);
        expect(restarted.document.receipts).toContain('receipt'); await restarted.flush();
    });
    it('does not stay locked after rejecting a malformed commit', async () => {
        const { store } = await setup(); const board = makeBoard(); await store.newBoard(board);
        await expect(store.commit({}, 'bad', () => {})).rejects.toThrow();
        expect(() => store.sync(board)).not.toThrow(); await store.flush();
    });

    it('rejects receipt-cap overflow before acknowledging or modifying the live document', async () => {
        const { store } = await setup(); const board = { ...makeBoard(), receipts: Array.from({length:5000}, (_,i)=>`receipt-${i}`) };
        await store.newBoard(board);
        await expect(store.commit({ ...board, revision: crypto.randomUUID() }, 'overflow', () => {})).rejects.toThrow('receipts');
        expect(store.document.receipts).toHaveLength(5000); expect(store.document.revision).toBe(board.revision);
        expect(() => store.sync({ ...board, receipts:['overflow'] })).toThrow('receipts');
        await store.flush();
    });

    it('recovers title-only edits on an unnamed empty board', async () => {
        const { store } = await setup(); const board = { ...makeBoard(), elements: [] }; await store.newBoard(board);
        expect(await store.recoveries()).toEqual([]);
        store.sync({ ...board, revision: crypto.randomUUID(), title: 'Named before drawing' }); await store.flush();
        expect((await store.recoveries())[0].document.title).toBe('Named before drawing');
    });

});

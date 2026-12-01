import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { validateBoard } from './document';

export function normalizeBoard(value: any) {
    validateBoard(value);
    return structuredClone({ ...value, title: value.title || 'Untitled', revision: value.revision || randomUUID(), files: value.files || {}, view: value.view || {}, receipts: value.receipts || [] });
}
export function contentFingerprint(document: any) {
    const elements = document.elements.map(({ version, versionNonce, updated, ...element }) => ({
        ...element,
        ...(element.boundElements ? { boundElements: [...element.boundElements].sort((a, b) => a.id.localeCompare(b.id)) } : {})
    }));
    return digest(JSON.stringify(canonical({ boardId: document.boardId, title: document.title, elements, files: document.files || {} })));
}
function canonical(value: any): any {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
    return value;
}
function digest(value: string | Buffer) { return createHash('sha256').update(value).digest('hex'); }
async function diskFingerprint(file: string) {
    try { return digest(await fs.readFile(file)); }
    catch (error: any) { if (error.code === 'ENOENT') return null; throw error; }
}
export async function atomicWrite(destination: string, data: string | Buffer, fault?: (phase: string) => void) {
    const temporary = `${destination}.${randomUUID()}.tmp`;
    let renamed = false;
    try {
        const handle = await fs.open(temporary, 'wx', 0o600);
        try { await handle.writeFile(data); await handle.sync(); } finally { await handle.close(); }
        fault?.('beforeRename');
        await fs.rename(temporary, destination);
        renamed = true;
        fault?.('afterRename');
        const directory = await fs.open(path.dirname(destination), 'r');
        try { await directory.sync(); } catch (error: any) { if (!['EINVAL', 'ENOTSUP'].includes(error.code)) throw error; } finally { await directory.close(); }
    } finally { if (!renamed) await fs.unlink(temporary).catch(() => {}); }
}
export class DocumentStore {
    document: any = null;
    filePath: string | null = null;
    savedFingerprint: string | null = null;
    private expectedDisk: string | null = null;
    private queue: Promise<any> = Promise.resolve();
    private quietTimer: ReturnType<typeof setTimeout>;
    private continuousTimer: ReturnType<typeof setTimeout>;
    private slot = 0;
    private lastCheckpointTime = 0;
    private committing = false;
    onError: (error: Error) => void = () => {};
    constructor(readonly recoveryDirectory: string) {}
    get dirty() { return !!this.document && contentFingerprint(this.document) !== this.savedFingerprint; }
    status() { return { dirty: this.dirty, path: this.filePath }; }
    private enqueue<T>(work: () => Promise<T>): Promise<T> {
        const operation = this.queue.catch(() => {}).then(work);
        this.queue = operation;
        return operation;
    }
    sync(value: any) {
        if (this.committing) throw new Error('Proposal commit is in progress');
        const next = normalizeBoard(value);
        if (this.document && this.document.boardId !== next.boardId) throw new Error('Active board identity changed');
        next.receipts = [...new Set([...(this.document?.receipts || []), ...next.receipts])];
        validateBoard(next);
        this.document = next;
        this.scheduleCheckpoint();
        return this.status();
    }
    private scheduleCheckpoint() {
        clearTimeout(this.quietTimer);
        this.quietTimer = setTimeout(() => this.checkpoint().catch(this.onError), 1800);
        if (!this.continuousTimer) this.continuousTimer = setTimeout(() => this.checkpoint().catch(this.onError), 9000);
    }
    private clearTimers() { clearTimeout(this.quietTimer); clearTimeout(this.continuousTimer); this.continuousTimer = undefined; }
    async newBoard(value: any) {
        await this.checkpoint();
        this.document = normalizeBoard(value);
        this.filePath = null;
        this.expectedDisk = null;
        this.savedFingerprint = this.document.elements.length === 0 ? contentFingerprint(this.document) : null;
        await this.checkpoint();
        return this.document;
    }
    async open(source: string) {
        return this.enqueue(async () => {
            const stat = await fs.stat(source);
            if (stat.size > 50 * 1024 * 1024) throw new Error('Board exceeds 50 MB');
            const bytes = await fs.readFile(source);
            const document = normalizeBoard(JSON.parse(bytes.toString('utf8')));
            document.receipts = [...new Set([...document.receipts, ...await this.durableReceipts(document.boardId)])];
            validateBoard(document);
            this.clearTimers();
            this.document = document;
            this.filePath = path.resolve(source);
            this.expectedDisk = digest(bytes);
            this.savedFingerprint = contentFingerprint(document);
            return { document, path: this.filePath };
        });
    }
    async save(value: any, destination: string, saveAs = false) {
        const original = normalizeBoard(value);
        if (this.document?.boardId === original.boardId) original.receipts = [...new Set([...original.receipts, ...this.document.receipts])];
        const expected = this.filePath === path.resolve(destination) ? this.expectedDisk : await diskFingerprint(destination);
        validateBoard(original);
        const document = saveAs ? { ...original, boardId: randomUUID(), revision: randomUUID(), receipts: [] } : original;
        return this.enqueue(async () => {
            const expectedAtWrite = this.filePath === path.resolve(destination) ? this.expectedDisk : expected;
            if (await diskFingerprint(destination) !== expectedAtWrite) throw new Error('The file changed outside Visual Workspace. Use Save As to preserve both copies.');
            const bytes = JSON.stringify(document);
            await atomicWrite(destination, bytes);
            this.filePath = path.resolve(destination);
            this.expectedDisk = digest(bytes);
            this.savedFingerprint = contentFingerprint(document);
            // A newer in-flight edit remains dirty, even if an earlier snapshot just finished saving.
            if (!this.document || this.document.revision === original.revision) this.document = document;
            else if (saveAs) this.document = { ...this.document, boardId: document.boardId };
            await this.writeCheckpoint(this.document);
            return { document, path: this.filePath, dirty: this.dirty };
        });
    }
    checkpoint() {
        this.clearTimers();
        return this.enqueue(async () => { if (this.document) await this.writeCheckpoint(this.document); });
    }
    private async writeCheckpoint(document: any) {
        await fs.mkdir(this.recoveryDirectory, { recursive: true, mode: 0o700 });
        const id = digest(document.boardId);
        this.lastCheckpointTime = Math.max(Date.now(), this.lastCheckpointTime + 1);
        const checkpoint = { id, document: structuredClone(document), path: this.filePath, savedFingerprint: this.savedFingerprint, expectedDisk: this.expectedDisk, updatedAt: new Date(this.lastCheckpointTime).toISOString() };
        const destination = path.join(this.recoveryDirectory, `${id}.${this.slot++ % 3}.json`);
        await atomicWrite(destination, JSON.stringify(checkpoint));
    }
    async commit(candidate: any, receipt: string, validate: (current: any) => void) {
        if (this.committing) throw new Error('A proposal is already being committed');
        const document = normalizeBoard(candidate);
        this.committing = true;
        this.clearTimers();
        try {
            return await this.enqueue(async () => {
                validate(this.document);
                if (this.document.receipts.includes(receipt)) throw new Error('Duplicate proposal');
                document.receipts = [...this.document.receipts, receipt];
                validateBoard(document);
                await this.writeCheckpoint(document);
                this.document = document;
                return { document };
            });
        } finally { this.committing = false; }
    }
    private async durableReceipts(boardId: string): Promise<string[]> {
        const receipts = new Set<string>();
        const key = digest(boardId);
        try {
            const ledger = JSON.parse(await fs.readFile(path.join(this.recoveryDirectory, `${key}.receipts.json`), 'utf8'));
            if (ledger.boardId === boardId && Array.isArray(ledger.receipts)) for (const id of ledger.receipts) if (typeof id === 'string' && id.length <= 100) receipts.add(id);
        } catch { /* Existing checkpoints remain authoritative if the optional ledger is unreadable. */ }
        for (let slot = 0; slot < 3; slot++) {
            try {
                const value = JSON.parse(await fs.readFile(path.join(this.recoveryDirectory, `${key}.${slot}.json`), 'utf8'));
                const document = normalizeBoard(value.document);
                if (document.boardId === boardId) for (const id of document.receipts) receipts.add(id);
            } catch { /* Preserve unreadable checkpoints. Other valid slots remain usable. */ }
        }
        return [...receipts];
    }
    async recoveries() {
        await fs.mkdir(this.recoveryDirectory, { recursive: true, mode: 0o700 });
        const latest = new Map<string, any>();
        for (const file of await fs.readdir(this.recoveryDirectory)) {
            if (!/^[a-f0-9]{64}\.[012]\.json$/.test(file)) continue;
            try {
                const value = JSON.parse(await fs.readFile(path.join(this.recoveryDirectory, file), 'utf8'));
                value.document = normalizeBoard(value.document);
                if (!latest.has(value.id) || latest.get(value.id).updatedAt < value.updatedAt) latest.set(value.id, value);
            } catch { /* Preserve malformed checkpoints on disk for inspection. */ }
        }
        const results = [];
        for (const value of latest.values()) {
            if (!value.path && contentFingerprint(value.document) === value.savedFingerprint) continue;
            const currentDisk = value.path ? await diskFingerprint(value.path) : null;
            if (value.path && currentDisk === value.expectedDisk && contentFingerprint(value.document) === value.savedFingerprint) continue;
            results.push({ ...value, conflict: !!value.path && currentDisk !== value.expectedDisk });
        }
        return results.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    }
    async recover(id: string) {
        const found = (await this.recoveries()).find(value => value.id === id);
        if (!found) throw new Error('Recovery checkpoint unavailable');
        await this.checkpoint();
        this.document = found.conflict ? { ...found.document, boardId: randomUUID(), revision: randomUUID(), receipts: [], title: `${found.document.title} (Recovered copy)` } : found.document;
        this.filePath = found.conflict ? null : found.path;
        this.expectedDisk = found.conflict ? null : found.expectedDisk;
        this.savedFingerprint = found.conflict ? null : found.savedFingerprint;
        return { document: this.document, path: this.filePath };
    }
    async discardRecovery(id: string) {
        if (!/^[a-f0-9]{64}$/.test(id)) throw new Error('Invalid recovery ID');
        await this.enqueue(async () => {
            // Forget recovered scenes while retaining only durable deduplication IDs.
            for (let slot = 0; slot < 3; slot++) {
                const file = path.join(this.recoveryDirectory, `${id}.${slot}.json`);
                let checkpoint;
                try { checkpoint = JSON.parse(await fs.readFile(file, 'utf8')); } catch (error: any) { if (error.code === 'ENOENT') continue; throw error; }
                if (digest(checkpoint.document.boardId) !== id) throw new Error('Recovery identity mismatch');
                const receipts = await this.durableReceipts(checkpoint.document.boardId);
                if (receipts.length) await atomicWrite(path.join(this.recoveryDirectory, `${id}.receipts.json`), JSON.stringify({ boardId: checkpoint.document.boardId, receipts }));
            }
            for (let slot = 0; slot < 3; slot++) await fs.unlink(path.join(this.recoveryDirectory, `${id}.${slot}.json`)).catch((error: any) => { if (error.code !== 'ENOENT') throw error; });
        });
    }
    async flush() { await this.checkpoint(); await this.queue; }
}

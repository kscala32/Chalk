import { describe, expect, it } from 'vitest';
import { createSnapshot, proposalSchema, validateProposal, type Operation, type Snapshot } from './proposals';
import publishedSchema from '../schemas/proposal.schema.json';

const shape = (id: string, extra: any = {}) => ({ id, type: 'rectangle', x: 10, y: 20, width: 100, height: 80, ...extra });
const text = (id: string, containerId: string) => shape(id, { type: 'text', containerId, text: 'Synthetic label' });
const arrow = (id: string, from: string, to: string, extra: any = {}) => shape(id, {
    type: 'arrow', startBinding: { elementId: from }, endBinding: { elementId: to }, ...extra
});
const board = (elements = [shape('a'), shape('b')]) => ({
    formatVersion: 1, boardId: 'synthetic-board', revision: 'revision-1', elements,
    files: { privateAsset: { dataURL: 'data:image/png;base64,synthetic' } }
});
const add = (ref = 'new', extra: any = {}): Operation => ({
    type: 'add', ref, kind: 'note', text: 'Synthetic note', x: 0, y: 0, width: 100, height: 100, ...extra
});
const proposal = (snapshot: Snapshot, operations: any[] = [add()], extra: any = {}) => ({
    schemaVersion: 1, id: 'proposal-1', boardId: snapshot.boardId, snapshotId: snapshot.id,
    baseRevision: snapshot.baseRevision, operations, ...extra
});

describe('M2 scoped snapshots', () => {
    it('creates UUID snapshots with detached readable raw elements and no global assets', () => {
        const b = board([shape('a', { customData: { kind: 'note' }, text: 'Synthetic', files: { secret: true } }), shape('b')]);
        const snapshot = createSnapshot(b, ['a', 'a']);
        expect(snapshot).toMatchObject({ schemaVersion: 1, boardId: b.boardId, baseRevision: b.revision, scopeIds: ['a'] });
        expect(snapshot.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
        expect(Number.isFinite(Date.parse(snapshot.createdAt))).toBe(true);
        expect(snapshot.elements[0]).toMatchObject({ id: 'a', text: 'Synthetic', customData: { kind: 'note' } });
        expect(JSON.stringify(snapshot)).not.toContain('privateAsset');
        expect(snapshot.elements[0]).not.toHaveProperty('files');
        snapshot.elements[0].customData.kind = 'changed';
        expect(b.elements[0].customData.kind).toBe('note');
        expect(createSnapshot(b, ['a']).id).not.toBe(snapshot.id);
    });

    it('expands explicitly selected frames recursively and includes contained bound labels', () => {
        const b = board([
            shape('child', { frameId: 'nested' }), text('label', 'child'),
            shape('nested', { type: 'frame', frameId: 'frame' }), shape('frame', { type: 'frame' }),
            shape('outside'), arrow('external-arrow', 'child', 'outside')
        ]);
        expect(new Set(createSnapshot(b, ['frame']).scopeIds)).toEqual(new Set(['frame', 'nested', 'child', 'label']));
        expect(createSnapshot(b, ['child']).scopeIds).toEqual(['child', 'label']);
    });

    it('includes bound text from either binding direction without expanding connectors or endpoints', () => {
        const b = board([
            shape('a', { boundElements: [{ id: 'label', type: 'text' }, { id: 'edge', type: 'arrow' }] }),
            shape('label', { type: 'text', text: 'Only reverse binding' }), shape('b'),
            arrow('edge', 'a', 'b'), text('edge-label', 'edge')
        ]);
        expect(createSnapshot(b, ['a']).scopeIds).toEqual(['a', 'label']);
        expect(createSnapshot(b, ['edge']).scopeIds).toEqual(['edge', 'edge-label']);
        expect(createSnapshot(b, ['edge']).elements[0].endBinding.elementId).toBe('b');
    });

    it('sanitizes unsafe raw fields without invoking accessors', () => {
        const element = shape('a', JSON.parse('{"__proto__":{"polluted":true},"assets":{"private":true},"customData":{"dataURL":"secret","kind":"note"}}'));
        Object.defineProperty(element, 'unsafe', { enumerable: true, get: () => { throw new Error('getter invoked'); } });
        const snapshot = createSnapshot(board([element]), ['a']);
        expect(snapshot.elements[0]).not.toHaveProperty('unsafe');
        expect(Object.hasOwn(snapshot.elements[0], '__proto__')).toBe(false);
        expect(snapshot.elements[0].customData).toEqual({ kind: 'note' });
    });

    it.each([[], ['unknown'], ['deleted'], [null], ['a'.repeat(101)]].map(ids => ({ ids })))('rejects empty, missing or malformed selection $ids', ({ ids }) => {
        expect(() => createSnapshot(board([shape('a'), shape('deleted', { isDeleted: true })]), ids as string[])).toThrow();
    });

    it('rejects missing revisions and malformed board geometry', () => {
        expect(() => createSnapshot({ ...board(), revision: undefined }, ['a'])).toThrow();
        expect(() => createSnapshot(board([shape('a', { x: NaN })]), ['a'])).toThrow();
    });
});

describe('M2 proposal structure and identity', () => {
    it('exports the published schema and returns a detached validated proposal', () => {
        const b = board();
        const snapshot = createSnapshot(b, ['a']);
        const input = proposal(snapshot, [add(), { type: 'rename', id: 'a', text: '' }, { type: 'move', id: 'a', x: -100000, y: 100000 }]);
        const result = validateProposal(input, snapshot, b);
        expect(proposalSchema).toEqual(publishedSchema);
        expect(result).toEqual(input);
        expect(result.operations).not.toBe(input.operations);
        expect(b.elements[0].x).toBe(10);
    });

    it.each([
        { schemaVersion: 2 }, { id: '' }, { id: 'x'.repeat(101) }, { surprise: true },
        { boardId: 'other' }, { snapshotId: 'other' }, { baseRevision: 'old' },
        { operations: [] }, { operations: Array.from({ length: 101 }, (_, i) => add(`new-${i}`)) }
    ])('rejects malformed or mismatched proposal envelope %j', extra => {
        const b = board(), snapshot = createSnapshot(b, ['a']);
        expect(() => validateProposal(proposal(snapshot, [add()], extra), snapshot, b)).toThrow();
    });

    it('rejects stale board revisions and changed board identity', () => {
        const b = board(), snapshot = createSnapshot(b, ['a']), input = proposal(snapshot);
        expect(() => validateProposal(input, snapshot, { ...b, revision: 'revision-2' })).toThrow(/Stale/);
        expect(() => validateProposal(input, snapshot, { ...b, boardId: 'other-board' })).toThrow(/mismatch/);
    });

    it('rejects duplicate receipts and repeated mutation operations', () => {
        const b = board(), snapshot = createSnapshot(b, ['a']);
        expect(() => validateProposal(proposal(snapshot), snapshot, b, ['proposal-1'])).toThrow(/Duplicate/);
        const move = { type: 'move', id: 'a', x: 0, y: 0 };
        expect(() => validateProposal(proposal(snapshot, [move, { ...move, x: 5 }]), snapshot, b)).toThrow(/Duplicate/);
        expect(() => validateProposal(proposal(snapshot), snapshot, b, ['unrelated'])).not.toThrow();
    });

    it.each([
        { type: 'delete', id: 'a' }, { type: 'rename', id: 'a', text: 'ok', isDeleted: true },
        add('new', { kind: 'arrow' }), add('new', { x: '0' }), add('new', { width: 0 }),
        add('new', { height: 10001 }), add('new', { x: 100001 }), add('new', { y: -100001 }),
        add('new', { x: NaN }), add('new', { y: Infinity }), add('new', { height: -Infinity }),
        add('new', { text: 'x'.repeat(4001) }), add('new', { color: 'x'.repeat(4001) }),
        add('new', { ref: 'x'.repeat(101) }), add('new', { frameRef: null }),
        { type: 'connect', ref: 'edge', from: 'a', to: 'a', label: 'x'.repeat(4001) },
        { type: 'move', id: 'a', x: 0, y: undefined }, { type: 'rename', id: 'a', text: null }
    ])('rejects unsupported fields and malformed operations %j', operation => {
        const b = board(), snapshot = createSnapshot(b, ['a']);
        expect(() => validateProposal(proposal(snapshot, [operation]), snapshot, b)).toThrow();
    });

    it('accepts exact geometry, string and operation-count boundaries', () => {
        const b = board(), snapshot = createSnapshot(b, ['a']);
        const operations = Array.from({ length: 100 }, (_, i) => add(`new-${i}`, {
            x: -100000, y: 100000, width: 1, height: 10000, text: i === 0 ? 'x'.repeat(4000) : ''
        }));
        expect(validateProposal(proposal(snapshot, operations, { id: 'x'.repeat(100) }), snapshot, b).operations).toHaveLength(100);
    });

    it('limits serialized UTF-8 bytes and accepts a smaller multibyte proposal', () => {
        const b = board(), snapshot = createSnapshot(b, ['a']);
        const operations = Array.from({ length: 30 }, (_, i) => add(`new-${i}`, { text: '界'.repeat(4000) }));
        expect(() => validateProposal(proposal(snapshot, operations), snapshot, b)).toThrow(/256KB/);
        expect(() => validateProposal(proposal(snapshot, operations.slice(0, 10)), snapshot, b)).not.toThrow();
    });

    it('rejects undefined, sparse, inherited and accessor-backed input', () => {
        const b = board(), snapshot = createSnapshot(b, ['a']);
        for (const value of [null, undefined, 'json', Object.create(proposal(snapshot)), proposal(snapshot, new Array(1))]) {
            expect(() => validateProposal(value, snapshot, b)).toThrow();
        }
        const input = proposal(snapshot);
        Object.defineProperty(input, 'id', { enumerable: true, get: () => 'proposal-1' });
        expect(() => validateProposal(input, snapshot, b)).toThrow();
    });

    it('validates persisted snapshot scope shape and element identities', () => {
        const b = board(), snapshot = createSnapshot(b, ['a']);
        for (const extra of [
            { scopeIds: ['a', 'a'] }, { scopeIds: ['missing'] }, { elements: [] },
            { elements: [shape('b')] }, { schemaVersion: 2 }, { id: 'invalid' },
            { createdAt: 'invalid' }, { unknown: true }
        ]) expect(() => validateProposal(proposal(snapshot), { ...snapshot, ...extra } as Snapshot, b)).toThrow();
    });
});

describe('M2 references and granted scope', () => {
    it('accepts forward and backward add references, including a later frame', () => {
        const b = board(), snapshot = createSnapshot(b, ['a']);
        const operations = [
            { type: 'connect', ref: 'edge', from: 'new', to: 'a', label: 'Synthetic connection' },
            add('new', { frameRef: 'new-frame' }), add('new-frame', { kind: 'frame' }),
            add('second'), { type: 'connect', ref: 'second-edge', from: 'new', to: 'second' }
        ];
        expect(() => validateProposal(proposal(snapshot, operations), snapshot, b)).not.toThrow();
    });

    it.each([
        [add('a')], [add('new'), add('new')], [add('new'), { type: 'connect', ref: 'new', from: 'a', to: 'a' }],
        [{ type: 'connect', ref: 'edge', from: 'a', to: 'missing' }],
        [{ type: 'connect', ref: 'edge', from: 'a', to: 'b' }],
        [{ type: 'move', id: 'b', x: 0, y: 0 }], [{ type: 'rename', id: 'missing', text: 'x' }],
        [add('new'), { type: 'rename', id: 'new', text: 'x' }],
        [add('new', { frameRef: 'a' })], [add('new', { frameRef: 'missing' })],
        [add('new', { frameRef: 'b' })], [add('new', { kind: 'frame', frameRef: 'new' })],
        [add('f1', { kind: 'frame', frameRef: 'f2' }), add('f2', { kind: 'frame', frameRef: 'f1' })]
    ].map(operations => ({ operations })))('rejects invalid IDs, duplicate refs and invalid frame membership %#', ({ operations }) => {
        const b = board(), snapshot = createSnapshot(b, ['a']);
        expect(() => validateProposal(proposal(snapshot, operations), snapshot, b)).toThrow();
    });

    it('rejects shadowing deleted IDs and connections to deleted elements', () => {
        const b = board([shape('a'), shape('deleted', { isDeleted: true })]), snapshot = createSnapshot(b, ['a']);
        expect(() => validateProposal(proposal(snapshot, [add('deleted')]), snapshot, b)).toThrow(/shadowed/);
        expect(() => validateProposal(proposal(snapshot, [{ type: 'connect', ref: 'edge', from: 'a', to: 'deleted' }]), snapshot, b)).toThrow();
    });

    it.each(['text', 'frame', 'arrow'])('rejects existing %s endpoints', type => {
        const b = board([shape('a'), shape('target', { type })]), snapshot = createSnapshot(b, ['a', 'target']);
        expect(() => validateProposal(proposal(snapshot, [{ type: 'connect', ref: 'edge', from: 'a', to: 'target' }]), snapshot, b)).toThrow(/endpoint/);
    });

    it.each(['text', 'frame'])('rejects newly added %s endpoints', kind => {
        const b = board(), snapshot = createSnapshot(b, ['a']);
        expect(() => validateProposal(proposal(snapshot, [
            { type: 'connect', ref: 'edge', from: 'a', to: 'target' }, add('target', { kind })
        ]), snapshot, b)).toThrow(/endpoint/);
    });

    it('rejects a connector ref as another connector endpoint', () => {
        const b = board(), snapshot = createSnapshot(b, ['a']);
        expect(() => validateProposal(proposal(snapshot, [
            { type: 'connect', ref: 'edge', from: 'a', to: 'a' },
            { type: 'connect', ref: 'edge2', from: 'edge', to: 'a' }
        ]), snapshot, b)).toThrow();
    });

    it('permits membership in an existing granted frame', () => {
        const b = board([shape('frame', { type: 'frame' })]), snapshot = createSnapshot(b, ['frame']);
        expect(() => validateProposal(proposal(snapshot, [add('new', { frameRef: 'frame' })]), snapshot, b)).not.toThrow();
    });
});

describe('M2 indirect mutation scope', () => {
    const connected = () => board([
        shape('a'), text('a-label', 'a'), shape('b'),
        arrow('edge', 'a', 'b'), text('edge-label', 'edge'),
        shape('unrelated')
    ]);
    const move = { type: 'move', id: 'a', x: 50, y: 60 };

    it('requires explicitly granted attached arrows, their labels and endpoints', () => {
        const b = connected();
        for (const ids of [['a'], ['a', 'edge']]) {
            const snapshot = createSnapshot(b, ids);
            expect(() => validateProposal(proposal(snapshot, [move]), snapshot, b)).toThrow(/scope/);
        }
        const snapshot = createSnapshot(b, ['a', 'b', 'edge']);
        expect(() => validateProposal(proposal(snapshot, [move]), snapshot, b)).not.toThrow();
        expect(snapshot.scopeIds).not.toContain('unrelated');
    });

    it('finds attached arrows even when reverse bindings are absent', () => {
        const b = connected(), snapshot = createSnapshot(b, ['a', 'b']);
        expect(() => validateProposal(proposal(snapshot, [move]), snapshot, b)).toThrow(/scope/);
    });

    it.each(['move', 'rename'])('requires affected bound text for %s', type => {
        const b = connected(), snapshot = createSnapshot(b, ['a', 'b', 'edge']);
        snapshot.scopeIds = snapshot.scopeIds.filter(id => id !== 'a-label');
        snapshot.elements = snapshot.elements.filter(element => element.id !== 'a-label');
        const operation = type === 'move' ? move : { type, id: 'a', text: 'Renamed synthetic shape' };
        expect(() => validateProposal(proposal(snapshot, [operation]), snapshot, b)).toThrow(/scope/);
    });

    it('requires connector bound labels when moving an attached shape', () => {
        const b = connected(), snapshot = createSnapshot(b, ['a', 'b', 'edge']);
        snapshot.scopeIds = snapshot.scopeIds.filter(id => id !== 'edge-label');
        snapshot.elements = snapshot.elements.filter(element => element.id !== 'edge-label');
        expect(() => validateProposal(proposal(snapshot, [move]), snapshot, b)).toThrow(/scope/);
    });

    it('permits renaming a shape with granted text while its connectors remain outside scope', () => {
        const b = connected(), snapshot = createSnapshot(b, ['a']);
        expect(() => validateProposal(proposal(snapshot, [{ type: 'rename', id: 'a', text: 'Synthetic rename' }]), snapshot, b)).not.toThrow();
    });

    it('rejects direct bound-text edits when the container is outside scope', () => {
        const b = connected(), snapshot = createSnapshot(b, ['a-label']);
        expect(() => validateProposal(proposal(snapshot, [{ type: 'rename', id: 'a-label', text: 'Synthetic rename' }]), snapshot, b)).toThrow(/scope/);
    });

    it('rejects moving an arrow with an outside-scope endpoint', () => {
        const b = connected(), snapshot = createSnapshot(b, ['edge']);
        expect(() => validateProposal(proposal(snapshot, [{ ...move, id: 'edge' }]), snapshot, b)).toThrow(/scope/);
    });

    it('checks connectors attached to descendants of a moving frame', () => {
        const b = board([
            shape('frame', { type: 'frame' }), shape('child', { frameId: 'frame' }),
            shape('outside'), arrow('edge', 'child', 'outside'), text('label', 'edge')
        ]);
        const operation = { ...move, id: 'frame' };
        const limited = createSnapshot(b, ['frame']);
        expect(() => validateProposal(proposal(limited, [operation]), limited, b)).toThrow(/scope/);
        const granted = createSnapshot(b, ['frame', 'edge', 'outside']);
        expect(() => validateProposal(proposal(granted, [operation]), granted, b)).not.toThrow();
    });
});

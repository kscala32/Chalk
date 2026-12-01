import { describe, expect, it } from 'vitest';
import { validateProposalCandidate } from './proposal-commit';
import { createSnapshot, validateProposal, type Operation, type Proposal } from './proposals';

const shape = (id: string, extra: any = {}) => ({ id, type: 'rectangle', x: 0, y: 0, width: 100, height: 100, frameId: null, boundElements: null, ...extra });
const label = (id: string, containerId: string | null, value = 'Synthetic', extra: any = {}) => shape(id, {
    type: 'text', containerId, text: value, originalText: value, x: 20, y: 40, width: 60, height: 20, ...extra
});
const arrow = (id: string, from: string, to: string, extra: any = {}) => shape(id, {
    type: 'arrow', x: 100, y: 50, width: 100, height: 0, points: [[0, 0], [100, 0]],
    startBinding: { elementId: from, focus: 0, gap: 0 }, endBinding: { elementId: to, focus: 0, gap: 0 }, ...extra
});
const addition = (ref = 'new', extra: any = {}): Operation => ({ type: 'add', ref, kind: 'note', text: 'New synthetic note', x: 200, y: 0, width: 100, height: 100, ...extra });
function setup(operations: Operation[], elements = [shape('a'), shape('outside')], selectedIds = ['a']) {
    const current = { formatVersion: 1, boardId: 'synthetic', title: 'Synthetic board', revision: 'r1', elements, files: {}, receipts: [], view: {} };
    const snapshot = createSnapshot(current, selectedIds);
    const proposal: Proposal = { schemaVersion: 1, id: 'proposal-1', boardId: current.boardId, baseRevision: current.revision, snapshotId: snapshot.id, operations };
    const candidate = structuredClone(current);
    candidate.revision = 'r2';
    return { current, candidate, proposal, snapshot, check: () => validateProposalCandidate(current, candidate, proposal, snapshot) };
}
function tagged(id: string, ref: string, extra: any = {}) {
    return shape(id, { x: 200, customData: { kind: 'note', proposalId: 'proposal-1', proposalRef: ref }, ...extra });
}
const find = (board: any, id: string): any => board.elements.find((element: any) => element.id === id);
function bind(board: any, id: string, childId: string, type: 'text' | 'arrow') {
    const element = find(board, id);
    element.boundElements = [...(element.boundElements || []), { id: childId, type }];
}
function connected() {
    return [
        shape('a', { boundElements: [{ id: 'a-text', type: 'text' }, { id: 'edge', type: 'arrow' }] }),
        label('a-text', 'a'), shape('b', { x: 200, boundElements: [{ id: 'edge', type: 'arrow' }] }),
        arrow('edge', 'a', 'b', { boundElements: [{ id: 'edge-text', type: 'text' }] }),
        label('edge-text', 'edge', 'Next', { x: 130, y: 40 }), shape('outside', { x: 700 })
    ];
}

describe('candidate identity and unchanged scene', () => {
    it('allows only the four bookkeeping fields to change on untouched scoped and outside objects', () => {
        const state = setup([{ type: 'move', id: 'a', x: 0, y: 0 }]);
        for (const element of state.candidate.elements) Object.assign(element, { version: 2, versionNonce: 3, updated: 4, index: 'a1' });
        expect(state.check).not.toThrow();
        find(state.candidate, 'outside').seed = 42;
        expect(state.check).toThrow(/Unauthorized/);
    });

    it.each(['missing', 'deleted', 'resurrected'])('rejects %s existing objects', mode => {
        const state = setup([{ type: 'move', id: 'a', x: 0, y: 0 }], [shape('a'), shape('outside'), shape('tombstone', { isDeleted: true })]);
        if (mode === 'missing') state.candidate.elements = state.candidate.elements.filter(element => element.id !== 'a');
        if (mode === 'deleted') find(state.candidate, 'a').isDeleted = true;
        if (mode === 'resurrected') find(state.candidate, 'tombstone').isDeleted = false;
        expect(state.check).toThrow();
    });

    it('rejects unrelated scoped edits and preserves existing scene ordering', () => {
        const state = setup([{ type: 'move', id: 'a', x: 0, y: 0 }], [shape('a'), shape('b')], ['a', 'b']);
        find(state.candidate, 'b').x = 5;
        expect(state.check).toThrow(/Unauthorized/);
        find(state.candidate, 'b').x = 0;
        state.candidate.elements.reverse();
        expect(state.check).toThrow(/reordered/);
    });

    it.each(['revision', 'boardId', 'title', 'files', 'formatVersion'])('rejects changed or stale %s', key => {
        const state = setup([{ type: 'move', id: 'a', x: 0, y: 0 }]);
        const replacements = { revision: 'r1', boardId: 'other', title: 'Other', files: { changed: true }, formatVersion: 2 };
        (state.candidate as any)[key] = replacements[key];
        expect(state.check).toThrow();
    });

    it('rejects stale proposal/snapshot identity and has no input side effects', () => {
        const state = setup([{ type: 'move', id: 'a', x: 0, y: 0 }]);
        const baseline = structuredClone({ current: state.current, candidate: state.candidate });
        expect(state.check).not.toThrow();
        expect(state.current).toEqual(baseline.current);
        expect(state.candidate).toEqual(baseline.candidate);
        state.snapshot.baseRevision = 'old';
        expect(state.check).toThrow(/Stale/);
    });
});

describe('candidate creation provenance', () => {
    function noteState() {
        const state = setup([addition()]);
        state.candidate.elements.push(tagged('created', 'new'), label('created-text', 'created', 'New synthetic note'));
        bind(state.candidate, 'created', 'created-text', 'text');
        return state;
    }

    it('accepts a tagged note and its untagged generated bound label', () => {
        const state = noteState();
        expect(() => validateProposal(state.proposal, state.snapshot, state.current)).not.toThrow();
        expect(state.check).not.toThrow();
    });

    it('rejects the unproposed-arrow-to-outside-scope regression', () => {
        const state = setup([{ type: 'move', id: 'a', x: 0, y: 0 }]);
        state.candidate.elements.push(arrow('extra-edge', 'a', 'outside'));
        expect(state.check).toThrow(/Unproposed/);
    });

    it.each(['missing', 'unknown-ref', 'wrong-proposal', 'duplicate-tag', 'wrong-kind', 'extra-custom-data'])('rejects %s creation provenance', mode => {
        const state = noteState(), primary = find(state.candidate, 'created');
        if (mode === 'missing') state.candidate.elements = state.candidate.elements.filter(element => !['created', 'created-text'].includes(element.id));
        if (mode === 'unknown-ref') primary.customData.proposalRef = 'unknown';
        if (mode === 'wrong-proposal') primary.customData.proposalId = 'other';
        if (mode === 'duplicate-tag') state.candidate.elements.push({ ...primary, id: 'duplicate' });
        if (mode === 'wrong-kind') primary.type = 'ellipse';
        if (mode === 'extra-custom-data') primary.customData.instructions = 'Unproposed';
        expect(state.check).toThrow();
    });

    it.each(['position', 'too-small', 'too-large', 'color', 'frame', 'text', 'rendered-text', 'extra-label', 'link', 'hidden-field', 'deleted'])('rejects incorrect added %s', mode => {
        const state = noteState(), primary = find(state.candidate, 'created'), child = find(state.candidate, 'created-text');
        if (mode === 'position') primary.x++;
        if (mode === 'too-small') primary.width = 99;
        if (mode === 'too-large') primary.height = 10001;
        if (mode === 'color') { (state.proposal.operations[0] as any).color = '#123456'; primary.backgroundColor = '#654321'; }
        if (mode === 'frame') { state.candidate.elements.push(shape('frame', { type: 'frame' })); primary.frameId = 'frame'; }
        if (mode === 'text') child.originalText = 'Wrong';
        if (mode === 'rendered-text') child.text = 'Wrong';
        if (mode === 'extra-label') state.candidate.elements.push(label('extra-label', 'created', 'New synthetic note'));
        if (mode === 'link') primary.link = 'https://unproposed.invalid';
        if (mode === 'hidden-field') primary.fileId = 'hidden-asset';
        if (mode === 'deleted') primary.isDeleted = true;
        expect(state.check).toThrow();
    });

    it('allows bounded SDK dimension expansion and text wrapping', () => {
        const state = noteState();
        find(state.candidate, 'created').width = 150;
        find(state.candidate, 'created').height = 120;
        find(state.candidate, 'created-text').text = 'New synthetic\nnote';
        expect(state.check).not.toThrow();
    });

    it('accepts forward frame references, primary text and frame names', () => {
        const state = setup([
            addition('text', { kind: 'text', text: 'Synthetic text', frameRef: 'frame' }),
            addition('frame', { kind: 'frame', text: 'Synthetic section' })
        ]);
        state.candidate.elements.push(
            tagged('created-text', 'text', { type: 'text', text: 'Synthetic text', originalText: 'Synthetic text', frameId: 'created-frame', customData: { proposalId: 'proposal-1', proposalRef: 'text' } }),
            tagged('created-frame', 'frame', { type: 'frame', name: 'Synthetic section', customData: { proposalId: 'proposal-1', proposalRef: 'frame' } })
        );
        expect(state.check).not.toThrow();
        find(state.candidate, 'created-text').frameId = null;
        expect(state.check).toThrow(/frameRef/);
    });

    it('accepts SDK-measured primary text dimensions smaller than requested while enforcing text and position', () => {
        const state = setup([addition('text', { kind: 'text', text: 'Tiny', width: 200, height: 100 })]);
        state.candidate.elements.push(tagged('created-text', 'text', {
            type: 'text', text: 'Tiny', originalText: 'Tiny', width: 30, height: 25,
            customData: { proposalId: 'proposal-1', proposalRef: 'text' }
        }));
        expect(state.check).not.toThrow();
        find(state.candidate, 'created-text').width = 0;
        expect(state.check).not.toThrow();
        find(state.candidate, 'created-text').x++;
        expect(state.check).toThrow(/position/);
        find(state.candidate, 'created-text').x--;
        find(state.candidate, 'created-text').text = 'Changed';
        expect(state.check).toThrow(/text/);
        find(state.candidate, 'created-text').text = 'Tiny';
        find(state.candidate, 'created-text').width = 10001;
        expect(state.check).toThrow(/dimensions/);
    });

    it('rejects an unproposed generated label on an existing scoped shape', () => {
        const state = setup([{ type: 'move', id: 'a', x: 0, y: 0 }]);
        state.candidate.elements.push(label('extra-label', 'a'));
        bind(state.candidate, 'a', 'extra-label', 'text');
        expect(state.check).toThrow(/Unproposed/);
    });
});

describe('candidate connections', () => {
    function connectionState() {
        const state = setup([
            { type: 'connect', ref: 'edge', from: 'a', to: 'new', label: 'Next' }, addition()
        ]);
        state.candidate.elements.push(tagged('created', 'new'), label('created-text', 'created', 'New synthetic note'));
        bind(state.candidate, 'created', 'created-text', 'text');
        state.candidate.elements.push(arrow('created-edge', 'a', 'created', { customData: { proposalId: 'proposal-1', proposalRef: 'edge' }, boundElements: [{ id: 'edge-text', type: 'text' }] }), label('edge-text', 'created-edge', 'Next'));
        bind(state.candidate, 'a', 'created-edge', 'arrow');
        bind(state.candidate, 'created', 'created-edge', 'arrow');
        return state;
    }

    it('accepts a legitimate add-note plus forward-reference connection', () => {
        const state = connectionState();
        expect(() => validateProposal(state.proposal, state.snapshot, state.current)).not.toThrow();
        expect(state.check).not.toThrow();
    });

    it.each(['outside-endpoint', 'reversed-endpoints', 'extra-binding', 'missing-binding', 'wrong-label'])('rejects %s', mode => {
        const state = connectionState();
        if (mode === 'outside-endpoint') find(state.candidate, 'created-edge').endBinding.elementId = 'outside';
        if (mode === 'reversed-endpoints') {
            find(state.candidate, 'created-edge').startBinding.elementId = 'created';
            find(state.candidate, 'created-edge').endBinding.elementId = 'a';
        }
        if (mode === 'extra-binding') bind(state.candidate, 'a', 'created', 'arrow');
        if (mode === 'missing-binding') find(state.candidate, 'a').boundElements = null;
        if (mode === 'wrong-label') find(state.candidate, 'edge-text').originalText = 'Wrong';
        expect(state.check).toThrow();
    });

    it('preserves existing endpoint boundElements', () => {
        const elements = connected();
        const state = setup([{ type: 'connect', ref: 'new-edge', from: 'a', to: 'b' }], elements, ['a', 'b']);
        state.candidate.elements.push(arrow('created-edge', 'a', 'b', { customData: { proposalId: 'proposal-1', proposalRef: 'new-edge' } }));
        bind(state.candidate, 'a', 'created-edge', 'arrow'); bind(state.candidate, 'b', 'created-edge', 'arrow');
        expect(state.check).not.toThrow();
        find(state.candidate, 'a').boundElements.shift();
        expect(state.check).toThrow(/boundElements/);
    });
});

describe('candidate renames', () => {
    it('accepts bound label content, measurement and positioning changes without changing the shape', () => {
        const state = setup([{ type: 'rename', id: 'a', text: 'Renamed synthetic label' }], connected());
        Object.assign(find(state.candidate, 'a-text'), { text: 'Renamed synthetic\nlabel', originalText: 'Renamed synthetic label', width: 90, height: 40, x: 5, y: 30, autoResize: true });
        expect(state.check).not.toThrow();
        find(state.candidate, 'a').width = 120;
        expect(state.check).toThrow(/Unauthorized/);
    });

    it('permits a new label only when the renamed shape previously lacked one', () => {
        const state = setup([{ type: 'rename', id: 'a', text: 'Created by rename' }]);
        state.candidate.elements.push(label('new-label', 'a', 'Created by rename'));
        bind(state.candidate, 'a', 'new-label', 'text');
        expect(state.check).not.toThrow();
        find(state.candidate, 'new-label').strokeColor = '#123456';
        expect(state.check).not.toThrow();
    });

    it('accepts standalone text and frame name renames', () => {
        const state = setup([{ type: 'rename', id: 'plain-text', text: 'Renamed' }, { type: 'rename', id: 'frame', text: 'New section' }], [label('plain-text', null), shape('frame', { type: 'frame', name: 'Section' })], ['plain-text', 'frame']);
        Object.assign(find(state.candidate, 'plain-text'), { text: 'Renamed', originalText: 'Renamed', width: 80 });
        find(state.candidate, 'frame').name = 'New section';
        expect(state.check).not.toThrow();
        find(state.candidate, 'plain-text').x++;
        expect(state.check).toThrow(/Unauthorized/);
    });

    it.each(['fontSize', 'containerId', 'customData', 'static-arrow-text'])('rejects unauthorized rename change %s', field => {
        const state = setup([{ type: 'rename', id: 'a', text: 'Renamed' }], connected(), ['a', 'b', 'edge']);
        Object.assign(find(state.candidate, 'a-text'), { text: 'Renamed', originalText: 'Renamed' });
        const target = find(state.candidate, field === 'static-arrow-text' ? 'edge-text' : 'a-text');
        if (field === 'fontSize') target.fontSize = 100;
        if (field === 'containerId') target.containerId = 'b';
        if (field === 'customData') target.customData = { unproposed: true };
        if (field === 'static-arrow-text') target.text = 'Changed';
        expect(state.check).toThrow();
    });
});

describe('candidate moves and connector routing', () => {
    function moveState() {
        const state = setup([{ type: 'move', id: 'a', x: 50, y: 20 }], connected(), ['a', 'b', 'edge']);
        Object.assign(find(state.candidate, 'a'), { x: 50, y: 20 });
        Object.assign(find(state.candidate, 'a-text'), { x: 70, y: 60 });
        Object.assign(find(state.candidate, 'edge'), { x: 150, y: 70, width: 50, height: 20, points: [[0, 0], [50, -20]], elbowed: true, startBinding: { elementId: 'a', focus: 0, gap: 0, fixedPoint: [1, 0.5] }, endBinding: { elementId: 'b', focus: 0, gap: 0, fixedPoint: [0, 0.5] } });
        Object.assign(find(state.candidate, 'edge-text'), { x: 160, y: 50 });
        return state;
    }

    it('accepts exact node/text translation and attached connector/label rerouting', () => {
        const state = moveState();
        expect(() => validateProposal(state.proposal, state.snapshot, state.current)).not.toThrow();
        expect(state.check).not.toThrow();
    });

    it.each(['node-position', 'label-position', 'node-dimensions', 'static-text', 'endpoint', 'arrow-style', 'outside', 'binding-focus'])('rejects incorrect move %s', mode => {
        const state = moveState();
        if (mode === 'node-position') find(state.candidate, 'a').x++;
        if (mode === 'label-position') find(state.candidate, 'a-text').x++;
        if (mode === 'node-dimensions') find(state.candidate, 'a').width++;
        if (mode === 'static-text') find(state.candidate, 'edge-text').originalText = 'Changed';
        if (mode === 'endpoint') find(state.candidate, 'edge').endBinding.elementId = 'outside';
        if (mode === 'arrow-style') find(state.candidate, 'edge').endArrowhead = 'diamond';
        if (mode === 'outside') find(state.candidate, 'outside').x++;
        if (mode === 'binding-focus') find(state.candidate, 'edge').startBinding.focus = Infinity;
        expect(state.check).toThrow();
    });

    it('rejects rerouting a connector or endpoint outside the granted scope', () => {
        const state = moveState();
        state.snapshot.scopeIds = state.snapshot.scopeIds.filter(id => id !== 'b');
        state.snapshot.elements = state.snapshot.elements.filter(element => element.id !== 'b');
        expect(state.check).toThrow(/scope/);
    });

    it.each(['lastCommittedPoint', 'fixedSegments', 'startIsSpecial', 'autoResize'])('rejects malformed routing or text field %s', field => {
        const state = moveState(), edge = find(state.candidate, 'edge');
        if (field === 'lastCommittedPoint') edge.lastCommittedPoint = [0, Infinity];
        if (field === 'fixedSegments') edge.fixedSegments = [{ index: 1, start: [NaN, 0], end: [10, 10] }];
        if (field === 'startIsSpecial') edge.startIsSpecial = 'yes';
        if (field === 'autoResize') {
            state.proposal.operations.push({ type: 'rename', id: 'a', text: 'Renamed' });
            Object.assign(find(state.candidate, 'a-text'), { text: 'Renamed', originalText: 'Renamed', autoResize: {} });
        }
        expect(state.check).toThrow();
    });

    it('translates nested frame descendants and applies overlapping moves in operation order', () => {
        const state = setup([
            { type: 'move', id: 'frame', x: 100, y: 50 }, { type: 'move', id: 'child', x: 200, y: 300 }
        ], [shape('frame', { type: 'frame' }), shape('nested', { type: 'frame', frameId: 'frame', x: 10, y: 10 }), shape('child', { frameId: 'nested', x: 20, y: 20 }), label('child-text', 'child', 'Synthetic', { x: 40, y: 60 })], ['frame']);
        Object.assign(find(state.candidate, 'frame'), { x: 100, y: 50 });
        Object.assign(find(state.candidate, 'nested'), { x: 110, y: 60 });
        Object.assign(find(state.candidate, 'child'), { x: 200, y: 300 });
        Object.assign(find(state.candidate, 'child-text'), { x: 220, y: 340 });
        expect(state.check).not.toThrow();
        find(state.candidate, 'nested').x++;
        expect(state.check).toThrow(/position/);
    });

    it('combines rename and move while preserving static text on other objects', () => {
        const state = moveState();
        state.proposal.operations.push({ type: 'rename', id: 'a', text: 'Moved and renamed' });
        Object.assign(find(state.candidate, 'a-text'), { text: 'Moved and\nrenamed', originalText: 'Moved and renamed', width: 90, height: 40, x: 55, y: 50 });
        expect(state.check).not.toThrow();
    });
});

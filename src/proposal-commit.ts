import type { Operation, Proposal, Snapshot } from './proposals';
import { validateBoard } from './document';

const bookkeeping = new Set(['version', 'versionNonce', 'updated', 'index']);
const textFields = ['text', 'originalText', 'width', 'height', 'autoResize'];
const arrowFields = ['x', 'y', 'width', 'height', 'points', 'lastCommittedPoint', 'startBinding', 'endBinding', 'elbowed', 'fixedSegments', 'startIsSpecial', 'endIsSpecial'];
const commonFields = ['id', 'type', 'x', 'y', 'width', 'height', 'angle', 'strokeColor', 'backgroundColor', 'fillStyle', 'strokeWidth', 'strokeStyle', 'roughness', 'opacity', 'groupIds', 'frameId', 'roundness', 'seed', 'isDeleted', 'boundElements', 'link', 'locked', 'customData', ...bookkeeping];
const newTextFields = ['text', 'originalText', 'fontSize', 'fontFamily', 'textAlign', 'verticalAlign', 'containerId', 'autoResize', 'lineHeight'];
type Creation = Extract<Operation, { type: 'add' | 'connect' }>;

function requireValid(condition: unknown, message: string): asserts condition {
    if (!condition) throw new Error(`Invalid proposal candidate. ${message}`);
}

function same(left: any, right: any): boolean {
    if (Object.is(left, right)) return true;
    if (!left || !right || typeof left !== 'object' || typeof right !== 'object' || Array.isArray(left) !== Array.isArray(right)) return false;
    const keys = Object.keys(left);
    return keys.length === Object.keys(right).length && keys.every(key => Object.hasOwn(right, key) && same(left[key], right[key]));
}

function without(value: any, ignored: Set<string>): any {
    return Object.fromEntries(Object.entries(value).filter(([key]) => !ignored.has(key)));
}

function unchanged(before: any, after: any, allowed: Iterable<string> = []): void {
    const ignored = new Set([...bookkeeping, ...allowed]);
    requireValid(same(without(before, ignored), without(after, ignored)), `Unauthorized changes to ${before.id}`);
}

function geometry(element: any, maximumDimension = 10000): void {
    requireValid(['x', 'y'].every(key => Number.isFinite(element[key]) && Math.abs(element[key]) <= 100000), `Invalid position for ${element.id}`);
    requireValid(['width', 'height'].every(key => Number.isFinite(element[key]) && element[key] >= 0 && element[key] <= maximumDimension), `Invalid dimensions for ${element.id}`);
    if (element.type === 'arrow') {
        const pointValid = (point: any) => Array.isArray(point) && point.length === 2 && point.every((n: any) => Number.isFinite(n) && Math.abs(n) <= 200000);
        requireValid(Array.isArray(element.points) && element.points.length >= 2 && element.points.every(pointValid), 'Invalid arrow points');
        if (element.lastCommittedPoint != null) requireValid(pointValid(element.lastCommittedPoint), 'Invalid committed arrow point');
        if (element.fixedSegments != null) requireValid(Array.isArray(element.fixedSegments) && element.fixedSegments.every((segment: any) =>
            segment && Object.keys(segment).length === 3 && Number.isInteger(segment.index) && segment.index > 0 && segment.index < element.points.length && pointValid(segment.start) && pointValid(segment.end)), 'Invalid fixed arrow segments');
        for (const key of ['elbowed', 'startIsSpecial', 'endIsSpecial']) if (element[key] != null) requireValid(typeof element[key] === 'boolean', 'Invalid arrow routing flag');
    }
    if (element.autoResize !== undefined) requireValid(typeof element.autoResize === 'boolean', 'Invalid text autoResize');
}

function textMatches(element: any, expected: string): void {
    requireValid(element.type === 'text' && typeof element.text === 'string' && element.text.length <= 8000, 'Missing or invalid text');
    if (element.originalText === undefined) {
        requireValid(element.text === expected, `Incorrect text for ${element.id}`);
    } else {
        requireValid(element.originalText === expected, `Incorrect originalText for ${element.id}`);
        // SDK wrapping may insert newlines and consume spaces at line boundaries.
        const unwrapped = (value: string) => value.replace(/[ \t\r\n]/g, '');
        requireValid(unwrapped(element.text) === unwrapped(expected), `Incorrect rendered text for ${element.id}`);
    }
}

function bindingUnchanged(before: any, after: any): void {
    if (!before || !after) {
        requireValid(same(before, after), 'Connector binding was added or removed');
        return;
    }
    const routing = new Set(['focus', 'gap', 'fixedPoint']);
    requireValid(same(without(before, routing), without(after, routing)), 'Connector endpoint changed');
    if (after.focus !== undefined) requireValid(Number.isFinite(after.focus) && Math.abs(after.focus) <= 1, 'Invalid binding focus');
    if (after.gap !== undefined) requireValid(Number.isFinite(after.gap) && after.gap >= 0 && after.gap <= 100000, 'Invalid binding gap');
    if (after.fixedPoint !== undefined && after.fixedPoint !== null) requireValid(Array.isArray(after.fixedPoint) && after.fixedPoint.length === 2 && after.fixedPoint.every((n: any) => Number.isFinite(n) && n >= 0 && n <= 1), 'Invalid binding fixed point');
}

export function validateProposalCandidate(current: any, candidate: any, proposal: Proposal, snapshot: Snapshot): void {
    validateBoard(current);
    validateBoard(candidate);
    requireValid(candidate.boardId === current.boardId && proposal.boardId === current.boardId && snapshot.boardId === current.boardId, 'Board identity changed');
    requireValid(typeof candidate.revision === 'string' && candidate.revision.length > 0 && candidate.revision !== current.revision, 'Revision must be fresh');
    requireValid(proposal.baseRevision === current.revision && snapshot.baseRevision === current.revision && proposal.snapshotId === snapshot.id, 'Stale proposal or snapshot');
    const boardFields = new Set(['elements', 'revision', 'receipts', 'view']);
    requireValid(same(without(current, boardFields), without(candidate, boardFields)), 'Board metadata or assets changed');

    const before = new Map<string, any>(current.elements.map((element: any) => [element.id, element]));
    const after = new Map<string, any>(candidate.elements.map((element: any) => [element.id, element]));
    const scope = new Set(snapshot.scopeIds);
    const newElements: any[] = candidate.elements.filter((element: any) => !before.has(element.id));
    requireValid(same(candidate.elements.filter((element: any) => before.has(element.id)).map((element: any) => element.id), current.elements.map((element: any) => element.id)), 'Existing objects were deleted or reordered');
    for (const element of current.elements) {
        requireValid(after.has(element.id) && !!after.get(element.id).isDeleted === !!element.isDeleted, `Deletion or resurrection of ${element.id}`);
        if (!scope.has(element.id) || element.isDeleted) unchanged(element, after.get(element.id));
    }

    const creations = new Map<string, Creation>();
    for (const operation of proposal.operations) if (operation.type === 'add' || operation.type === 'connect') creations.set(operation.ref, operation);
    const primaries = new Map<string, any>();
    const generated: any[] = [];
    for (const element of newElements) {
        requireValid(!element.isDeleted, 'New objects cannot be deleted');
        const tagged = element.customData?.proposalId !== undefined || element.customData?.proposalRef !== undefined;
        if (tagged) {
            const ref = element.customData.proposalRef;
            requireValid(element.customData.proposalId === proposal.id && creations.has(ref) && !primaries.has(ref), 'Unknown or duplicate proposal creation tag');
            primaries.set(ref, element);
        } else {
            requireValid(element.type === 'text' && typeof element.containerId === 'string', 'Unproposed new object');
            generated.push(element);
        }
    }
    requireValid(primaries.size === creations.size, 'Missing proposal-created object');
    function resolve(ref: string): string {
        if (primaries.has(ref)) return primaries.get(ref).id;
        requireValid(before.has(ref) && scope.has(ref) && !before.get(ref).isDeleted, `Reference outside scope ${ref}`);
        return ref;
    }

    const labels = new Map<string, any[]>();
    for (const element of candidate.elements) {
        if (element.type === 'text' && element.containerId && !element.isDeleted) {
            labels.set(element.containerId, [...(labels.get(element.containerId) || []), element]);
        }
    }
    const appendedBindings = new Map<string, any[]>();
    function appendBinding(id: string, binding: any): void {
        appendedBindings.set(id, [...(appendedBindings.get(id) || []), binding]);
    }
    const labelTexts = new Map<string, string>();
    const renamedText = new Map<string, string>();
    const renamedFrames = new Map<string, string>();
    for (const operation of proposal.operations) {
        if (operation.type === 'add') {
            const element = primaries.get(operation.ref);
            if (operation.kind !== 'text' && operation.kind !== 'frame' && operation.text) labelTexts.set(element.id, operation.text);
        } else if (operation.type === 'connect') {
            const element = primaries.get(operation.ref);
            if (operation.label) labelTexts.set(element.id, operation.label);
            appendBinding(resolve(operation.from), { id: element.id, type: 'arrow' });
            appendBinding(resolve(operation.to), { id: element.id, type: 'arrow' });
        } else if (operation.type === 'rename') {
            const target = before.get(operation.id);
            requireValid(target && scope.has(target.id), 'Rename target outside scope');
            if (target.type === 'frame') renamedFrames.set(target.id, operation.text);
            else if (target.type === 'text') renamedText.set(target.id, operation.text);
            else {
                const existing = current.elements.filter((element: any) => !element.isDeleted && element.type === 'text' && element.containerId === target.id);
                requireValid(existing.length <= 1, 'Ambiguous bound text');
                if (existing.length) renamedText.set(existing[0].id, operation.text);
                else labelTexts.set(target.id, operation.text);
            }
        }
    }
    const permittedLabels = new Set<string>();
    for (const [parentId, expected] of labelTexts) {
        const children = labels.get(parentId) || [];
        requireValid(children.length === 1 && !before.has(children[0].id), `Missing or extra generated label for ${parentId}`);
        textMatches(children[0], expected);
        permittedLabels.add(children[0].id);
        appendBinding(parentId, { id: children[0].id, type: 'text' });
    }
    for (const label of generated) requireValid(permittedLabels.has(label.id), 'Unproposed generated label');

    // Simulate translations in operation order, including nested frames and bound text.
    const modeled = new Map(before);
    for (const [ref, operation] of creations) if (operation.type === 'add') modeled.set(primaries.get(ref).id, { ...primaries.get(ref), x: operation.x, y: operation.y, frameId: operation.frameRef ? resolve(operation.frameRef) : null });
    const children = new Map<string, Set<string>>();
    const attachments = new Map<string, Set<string>>();
    function dependency(index: Map<string, Set<string>>, parent: string, child: string): void {
        if (!index.has(parent)) index.set(parent, new Set());
        index.get(parent)!.add(child);
    }
    for (const element of modeled.values()) {
        if (element.isDeleted) continue;
        if (modeled.get(element.frameId)?.type === 'frame') dependency(children, element.frameId, element.id);
        if (element.type === 'text' && element.containerId) dependency(children, element.containerId, element.id);
        if (element.type === 'arrow') for (const binding of [element.startBinding, element.endBinding]) if (binding) dependency(attachments, binding.elementId, element.id);
        for (const binding of element.boundElements || []) if (binding.type === 'arrow') dependency(attachments, element.id, binding.id);
    }
    const positions = new Map<string, { x: number; y: number }>([...modeled.values()].map(element => [element.id, { x: element.x, y: element.y }]));
    const moved = new Set<string>();
    const routed = new Set<string>();
    for (const operation of proposal.operations) {
        if (operation.type !== 'move') continue;
        const target = modeled.get(operation.id);
        requireValid(target && scope.has(target.id), 'Move target outside scope');
        const position = positions.get(target.id)!;
        const dx = operation.x - position.x, dy = operation.y - position.y;
        const closure = new Set([target.id]);
        for (const id of closure) for (const child of children.get(id) || []) closure.add(child);
        for (const id of closure) {
            requireValid(!before.has(id) || scope.has(id), `Move affects object outside scope ${id}`);
            moved.add(id);
            const original = positions.get(id)!;
            positions.set(id, { x: original.x + dx, y: original.y + dy });
            if (before.get(id)?.type === 'arrow') routed.add(id);
            for (const attached of attachments.get(id) || []) if (!before.get(attached)?.isDeleted) routed.add(attached);
        }
    }

    for (const id of routed) {
        requireValid(scope.has(id), 'Rerouted connector outside scope');
        const original = before.get(id), element = after.get(id);
        bindingUnchanged(original.startBinding, element.startBinding);
        bindingUnchanged(original.endBinding, element.endBinding);
        for (const binding of [element.startBinding, element.endBinding]) if (binding) resolve(binding.elementId);
        geometry(element, 200000);
    }

    function validateBindings(element: any, original?: any): void {
        const additions = appendedBindings.get(element.id) || [];
        if (original && additions.length === 0) return;
        const oldBindings = original?.boundElements || [];
        const actual = element.boundElements || [];
        requireValid(Array.isArray(actual) && actual.length === oldBindings.length + additions.length, `Incorrect boundElements for ${element.id}`);
        requireValid(same(actual.slice(0, oldBindings.length), oldBindings), 'Existing boundElements changed');
        const remaining = actual.slice(oldBindings.length);
        requireValid(new Set(remaining.map((binding: any) => binding.id)).size === remaining.length && additions.every(binding => remaining.some((entry: any) => same(entry, binding))), 'Unproposed boundElements');
    }

    for (const element of current.elements) {
        if (!scope.has(element.id) || element.isDeleted) continue;
        const next = after.get(element.id);
        const allowed = new Set<string>();
        const parentRouted = element.type === 'text' && routed.has(element.containerId);
        const isRenamed = renamedText.has(element.id);
        if (moved.has(element.id) || parentRouted || (isRenamed && element.containerId)) {
            allowed.add('x'); allowed.add('y');
            if (!routed.has(element.id) && !parentRouted && !(isRenamed && element.containerId)) {
                const expected = positions.get(element.id)!;
                requireValid(next.x === expected.x && next.y === expected.y, `Incorrect move position for ${element.id}`);
            }
        }
        if (routed.has(element.id)) for (const key of arrowFields) allowed.add(key);
        if (isRenamed) {
            requireValid(element.type === 'text', 'Rename may only change text');
            textMatches(next, renamedText.get(element.id)!);
            for (const key of textFields) allowed.add(key);
        }
        if (renamedFrames.has(element.id)) {
            requireValid(next.name === renamedFrames.get(element.id), 'Incorrect frame name');
            allowed.add('name');
        }
        if (appendedBindings.has(element.id)) {
            validateBindings(next, element);
            allowed.add('boundElements');
        }
        if (moved.has(element.id) || parentRouted || isRenamed) geometry(next, next.type === 'arrow' ? 200000 : 10000);
        unchanged(element, next, allowed);
    }

    for (const element of newElements) {
        const isLabel = permittedLabels.has(element.id);
        const operation = isLabel ? undefined : creations.get(element.customData.proposalRef)!;
        const fields = new Set(commonFields);
        if (element.type === 'text') for (const key of newTextFields) fields.add(key);
        if (element.type === 'frame') fields.add('name');
        if (element.type === 'arrow') for (const key of [...arrowFields, 'startArrowhead', 'endArrowhead']) fields.add(key);
        requireValid(Object.keys(element).every(key => fields.has(key)), 'Unsupported new object fields');
        requireValid(!element.link && !element.locked && (!element.groupIds || element.groupIds.length === 0) && (!element.angle || element.angle === 0), 'Unproposed link, lock, grouping or rotation');
        geometry(element, element.type === 'arrow' ? 200000 : 10000);
        validateBindings(element);
        if (isLabel) {
            requireValid(!element.customData || Object.keys(element.customData).length === 0, 'Generated labels must be untagged');
            const parent = after.get(element.containerId);
            requireValid(parent && (element.frameId ?? null) === (parent.frameId ?? null), 'Incorrect generated label frame');
        } else {
            const customData = operation.type === 'add' && operation.kind === 'note' ? { proposalId: proposal.id, proposalRef: operation.ref, kind: 'note' } : { proposalId: proposal.id, proposalRef: operation.ref };
            requireValid(same(element.customData, customData), 'Unexpected creation customData');
            if (operation.type === 'add') {
                requireValid(element.type === (operation.kind === 'note' ? 'rectangle' : operation.kind), 'Incorrect added kind');
                const expected = positions.get(element.id)!;
                requireValid(element.x === expected.x && element.y === expected.y, 'Incorrect added position');
                if (operation.kind !== 'text') requireValid(element.width >= operation.width && element.height >= operation.height, 'Incorrect added dimensions');
                requireValid((element.frameId ?? null) === (operation.frameRef ? resolve(operation.frameRef) : null), 'Incorrect frameRef');
                requireValid(!element.containerId && !element.startBinding && !element.endBinding, 'Unexpected added object bindings');
                if (operation.color !== undefined) requireValid(element.backgroundColor === operation.color, 'Incorrect added color');
                if (operation.kind === 'text') textMatches(element, operation.text || '');
                if (operation.kind === 'frame') requireValid(element.name === (operation.text || 'Section'), 'Incorrect added frame name');
            } else {
                requireValid(element.type === 'arrow' && element.startBinding?.elementId === resolve(operation.from) && element.endBinding?.elementId === resolve(operation.to), 'Incorrect connect endpoints');
                const from = after.get(resolve(operation.from)), to = after.get(resolve(operation.to));
                requireValid(!['text', 'frame', 'arrow'].includes(from.type) && !['text', 'frame', 'arrow'].includes(to.type), 'Invalid connect endpoint kind');
                const expectedFrame = from.frameId && from.frameId === to.frameId ? from.frameId : null;
                requireValid((element.frameId ?? null) === expectedFrame, 'Incorrect connector frame');
                bindingUnchanged({ elementId: element.startBinding.elementId }, element.startBinding);
                bindingUnchanged({ elementId: element.endBinding.elementId }, element.endBinding);
            }
        }
    }
}

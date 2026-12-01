import schema from '../schemas/proposal.schema.json';
import { validateBoard } from './document';

export interface Snapshot {
    schemaVersion: 1;
    id: string;
    boardId: string;
    baseRevision: string;
    scopeIds: string[];
    elements: any[];
    createdAt: string;
}

export type Operation =
    | { type: 'add'; ref: string; kind: 'note' | 'rectangle' | 'diamond' | 'ellipse' | 'text' | 'frame'; text?: string; x: number; y: number; width: number; height: number; color?: string; frameRef?: string }
    | { type: 'connect'; ref: string; from: string; to: string; label?: string }
    | { type: 'rename'; id: string; text: string }
    | { type: 'move'; id: string; x: number; y: number };

export interface Proposal {
    schemaVersion: 1;
    id: string;
    boardId: string;
    snapshotId: string;
    baseRevision: string;
    operations: Operation[];
}

export const proposalSchema = schema;
export const MAX_PROPOSAL_BYTES = 256 * 1024;
const endpointKinds = new Set(['note', 'rectangle', 'diamond', 'ellipse']);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function check(condition: unknown, message: string): asserts condition {
    if (!condition) throw new Error(message);
}

function record(value: unknown): value is Record<string, any> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const prototype = Object.getPrototypeOf(value);
    return (prototype === Object.prototype || prototype === null) && Reflect.ownKeys(value).every(key => {
        const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
        return typeof key === 'string' && descriptor.enumerable && 'value' in descriptor;
    });
}

// Only the JSON Schema vocabulary used by this contract is needed here.
function validateShape(value: unknown, rule: any, path: string): void {
    if (rule.$ref) return validateShape(value, (schema.$defs as any)[rule.$ref.split('/').at(-1)], path);
    if (rule.oneOf) {
        check(record(value), `${path} must be an operation`);
        const variant = rule.oneOf.find((candidate: any) => {
            const definition = (schema.$defs as any)[candidate.$ref.split('/').at(-1)];
            return definition.properties.type.const === value.type;
        });
        check(variant, `${path} has an unsupported operation type`);
        return validateShape(value, variant, path);
    }
    if ('const' in rule) check(value === rule.const, `${path} must equal ${rule.const}`);
    if (rule.enum) check(rule.enum.includes(value), `${path} has an unsupported value`);
    if (rule.type === 'object') {
        check(record(value), `${path} must be a plain JSON object`);
        check(Object.keys(value).every(key => Object.hasOwn(rule.properties, key)), `${path} has unknown fields`);
        check(rule.required.every((key: string) => Object.hasOwn(value, key)), `${path} has missing fields`);
        for (const key of Object.keys(value)) validateShape(value[key], rule.properties[key], `${path}.${key}`);
    }
    if (rule.type === 'array') {
        check(Array.isArray(value), `${path} must be an array`);
        check(value.length >= rule.minItems && value.length <= rule.maxItems, `${path} has an invalid length`);
        for (let index = 0; index < value.length; index++) validateShape(value[index], rule.items, `${path}[${index}]`);
    }
    if (rule.type === 'string') {
        check(typeof value === 'string', `${path} must be a string`);
        check(value.length <= rule.maxLength * 2, `${path} is too long`);
        const length = Array.from(value).length;
        check(length >= (rule.minLength || 0) && length <= rule.maxLength, `${path} has an invalid length`);
    }
    if (rule.type === 'number') {
        check(typeof value === 'number' && Number.isFinite(value), `${path} must be finite`);
        check(value >= rule.minimum && value <= rule.maximum, `${path} is out of range`);
    }
}

function boardElements(board: any): Map<string, any> {
    validateBoard(board);
    validateShape(board.boardId, schema.$defs.id, 'board.boardId');
    validateShape(board.revision, schema.$defs.id, 'board.revision');
    for (const element of board.elements) validateShape(element.id, schema.$defs.id, 'element.id');
    return new Map(board.elements.map((element: any) => [element.id, element]));
}

function boundTexts(element: any, elements: Map<string, any>): any[] {
    const ids = new Set((element.boundElements || []).filter((binding: any) => binding.type === 'text').map((binding: any) => binding.id));
    return [...elements.values()].filter(candidate => !candidate.isDeleted && candidate.type === 'text' &&
        (candidate.containerId === element.id || ids.has(candidate.id)));
}

function frameContents(frameId: string, elements: Map<string, any>): any[] {
    const frames = new Set([frameId]);
    const contents = new Map<string, any>();
    // Iterate to include nested frames regardless of scene ordering.
    for (const id of frames) {
        for (const element of elements.values()) {
            if (!element.isDeleted && element.frameId === id && !contents.has(element.id)) {
                contents.set(element.id, element);
                if (element.type === 'frame') frames.add(element.id);
            }
        }
    }
    return [...contents.values()];
}

function sanitizedClone(value: any, ancestors = new Set<object>(), depth = 0): any {
    check(depth <= 64, 'Snapshot data is too deeply nested');
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value !== 'object') return undefined;
    check(!ancestors.has(value), 'Snapshot contains circular data');
    ancestors.add(value);
    let result: any;
    if (Array.isArray(value)) {
        result = value.map(item => sanitizedClone(item, ancestors, depth + 1) ?? null);
    } else {
        result = {};
        for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
            if (!descriptor.enumerable || !('value' in descriptor) || ['__proto__', 'constructor', 'prototype', 'files', 'assets', 'dataURL'].includes(key)) continue;
            const item = sanitizedClone(descriptor.value, ancestors, depth + 1);
            if (item !== undefined) result[key] = item;
        }
    }
    ancestors.delete(value);
    return result;
}

export function createSnapshot(board: any, selectedIds: string[]): Snapshot {
    const elements = boardElements(board);
    check(Array.isArray(selectedIds) && selectedIds.length > 0, 'Selection must not be empty');
    const scope = new Set<string>();
    for (const id of selectedIds) {
        validateShape(id, schema.$defs.id, 'selectedId');
        const element = elements.get(id);
        check(element && !element.isDeleted, `Unknown selected element ${id}`);
        scope.add(id);
        if (element.type === 'frame') for (const child of frameContents(id, elements)) scope.add(child.id);
    }
    for (const id of scope) for (const text of boundTexts(elements.get(id), elements)) scope.add(text.id);
    const scopedElements = board.elements.filter((element: any) => scope.has(element.id));
    return {
        schemaVersion: 1,
        id: globalThis.crypto.randomUUID(),
        boardId: board.boardId,
        baseRevision: board.revision,
        scopeIds: scopedElements.map((element: any) => element.id),
        elements: sanitizedClone(scopedElements),
        createdAt: new Date().toISOString()
    };
}

function snapshotScope(snapshot: Snapshot, board: any, elements: Map<string, any>): Set<string> {
    check(record(snapshot), 'Invalid snapshot');
    const fields = ['schemaVersion', 'id', 'boardId', 'baseRevision', 'scopeIds', 'elements', 'createdAt'];
    check(Object.keys(snapshot).length === fields.length && fields.every(key => Object.hasOwn(snapshot, key)), 'Invalid snapshot fields');
    check(snapshot.schemaVersion === 1 && typeof snapshot.id === 'string' && uuid.test(snapshot.id), 'Invalid snapshot version or ID');
    check(snapshot.boardId === board.boardId, 'Snapshot board mismatch');
    check(snapshot.baseRevision === board.revision, 'Stale snapshot revision');
    check(typeof snapshot.createdAt === 'string' && Number.isFinite(Date.parse(snapshot.createdAt)), 'Invalid snapshot timestamp');
    check(Array.isArray(snapshot.scopeIds) && snapshot.scopeIds.length > 0 && snapshot.scopeIds.length <= elements.size, 'Invalid snapshot scope');
    const scope = new Set<string>();
    for (const id of snapshot.scopeIds) {
        validateShape(id, schema.$defs.id, 'snapshot.scopeId');
        check(!scope.has(id) && elements.has(id) && !elements.get(id).isDeleted, 'Unknown or duplicate snapshot scope ID');
        scope.add(id);
    }
    check(Array.isArray(snapshot.elements) && snapshot.elements.length === scope.size, 'Snapshot elements mismatch');
    const snapshotIds = new Set<string>();
    for (const element of snapshot.elements) {
        check(record(element) && scope.has(element.id) && !snapshotIds.has(element.id) && !element.isDeleted, 'Snapshot elements mismatch');
        snapshotIds.add(element.id);
    }
    return scope;
}

export function validateProposal(value: unknown, snapshot: Snapshot, board: any, receipts: string[] = []): Proposal {
    validateShape(value, schema, 'proposal');
    const json = JSON.stringify(value);
    check(new TextEncoder().encode(json).byteLength <= MAX_PROPOSAL_BYTES, 'Proposal exceeds 256KB');
    // Detach validated input so callers cannot mutate it after validation.
    const proposal: Proposal = JSON.parse(json);
    const elements = boardElements(board);
    const scope = snapshotScope(snapshot, board, elements);
    check(proposal.boardId === board.boardId, 'Proposal board mismatch');
    check(proposal.snapshotId === snapshot.id, 'Proposal snapshot mismatch');
    check(proposal.baseRevision === board.revision, 'Stale proposal revision');
    check(Array.isArray(receipts) && receipts.every(id => typeof id === 'string'), 'Invalid proposal receipts');
    check(!receipts.includes(proposal.id), 'Duplicate proposal receipt');

    const additions = new Map<string, Extract<Operation, { type: 'add' }>>();
    const refs = new Set<string>();
    const mutations = new Set<string>();
    for (const operation of proposal.operations) {
        if (operation.type === 'add' || operation.type === 'connect') {
            check(!refs.has(operation.ref) && !elements.has(operation.ref), `Duplicate or shadowed ref ${operation.ref}`);
            refs.add(operation.ref);
            if (operation.type === 'add') additions.set(operation.ref, operation);
        } else {
            const key = `${operation.type}:${operation.id}`;
            check(!mutations.has(key), `Duplicate operation for ${operation.id}`);
            mutations.add(key);
        }
    }

    function scoped(id: string): any {
        check(elements.has(id) && !elements.get(id).isDeleted, `Unknown element ${id}`);
        check(scope.has(id), `Element ${id} is outside scope`);
        return elements.get(id);
    }

    function referenceKind(id: string): string {
        const addition = additions.get(id);
        return addition ? addition.kind : scoped(id).type;
    }

    function requireTexts(element: any): void {
        for (const text of boundTexts(element, elements)) scoped(text.id);
        if (element.type === 'text' && element.containerId) scoped(element.containerId);
    }

    function requireConnector(arrow: any): void {
        scoped(arrow.id);
        requireTexts(arrow);
        for (const binding of [arrow.startBinding, arrow.endBinding]) {
            if (binding) check(endpointKinds.has(scoped(binding.elementId).type), 'Invalid connector endpoint');
        }
    }

    for (const operation of proposal.operations) {
        if (operation.type === 'add') {
            if (operation.frameRef !== undefined) {
                check(referenceKind(operation.frameRef) === 'frame', 'frameRef must reference a scoped frame');
                const visited = new Set([operation.ref]);
                let parent: string | undefined = operation.frameRef;
                while (parent !== undefined && additions.has(parent)) {
                    check(!visited.has(parent), 'Cyclic frameRef');
                    visited.add(parent);
                    parent = additions.get(parent).frameRef;
                }
            }
        } else if (operation.type === 'connect') {
            check(endpointKinds.has(referenceKind(operation.from)) && endpointKinds.has(referenceKind(operation.to)), 'Invalid connector endpoint');
        } else {
            const element = scoped(operation.id);
            requireTexts(element);
            if (operation.type === 'move') {
                const affected = element.type === 'frame' ? [element, ...frameContents(element.id, elements)] : [element];
                const affectedIds = new Set(affected.map(item => item.id));
                for (const item of affected) {
                    scoped(item.id);
                    requireTexts(item);
                    if (item.type === 'arrow') requireConnector(item);
                    for (const binding of item.boundElements || []) {
                        if (binding.type === 'arrow') requireConnector(scoped(binding.id));
                    }
                }
                // Scan bindings too, because an imported scene may omit the reverse boundElements entry.
                for (const arrow of elements.values()) {
                    if (!arrow.isDeleted && arrow.type === 'arrow' &&
                        (affectedIds.has(arrow.startBinding?.elementId) || affectedIds.has(arrow.endBinding?.elementId))) requireConnector(arrow);
                }
            }
        }
    }
    return proposal;
}

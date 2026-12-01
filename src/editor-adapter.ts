import { convertToExcalidrawElements, newElementWith } from '@excalidraw/excalidraw';

export type BoardDocument = {
    formatVersion: 1;
    boardId: string;
    title: string;
    revision: string;
    elements: readonly any[];
    files: Record<string, any>;
    view: any;
    receipts?: string[];
};
export const elementStyle = { strokeColor: '#34465d', backgroundColor: '#e8f0ff', fillStyle: 'solid', roughness: 0, strokeWidth: 1.5, fontFamily: 2 };

export function elementLabel(element: any, elements: readonly any[]): string {
    if (element.type === 'frame') return element.name || 'Untitled section';
    if (element.type === 'text') return element.originalText || element.text || 'Text';
    const label = elements.find(e => !e.isDeleted && e.containerId === element.id && e.type === 'text');
    if (element.type === 'arrow') {
        const endpoint = (id: string, fallback: string) => {
            const object = elements.find(e => e.id === id);
            const text = elements.find(e => e.containerId === id && e.type === 'text');
            return text?.originalText || text?.text || object?.name || object?.text || object?.type || fallback;
        };
        const route = `${endpoint(element.startBinding?.elementId, 'Free start')} → ${endpoint(element.endBinding?.elementId, 'Free end')}`;
        return label ? `${label.originalText || label.text} · ${route}` : route;
    }
    if (label) return label.originalText || label.text;
    return element.customData?.kind === 'note' ? 'Note' : element.type;
}

export function semanticElements(elements: readonly any[]): any[] {
    return elements.filter(e => !e.isDeleted && !(e.type === 'text' && e.containerId));
}

export function selectionClosure(elements: readonly any[], ids: readonly string[]): any[] {
    const selected = new Set(ids);
    let previous = -1;
    while (previous !== selected.size) {
        previous = selected.size;
        for (const e of elements) {
            if (selected.has(e.frameId) || selected.has(e.containerId)) selected.add(e.id);
        }
    }
    return elements.filter(e => !e.isDeleted && selected.has(e.id));
}

export function contentFingerprint(elements: readonly any[], files: any): string {
    return JSON.stringify([elements.filter(e => !e.isDeleted).map(({ version, versionNonce, updated, ...content }) => content), files]);
}

export function renameElement(elements: readonly any[], id: string, text: string): any[] {
    const target = elements.find(e => e.id === id);
    if (!target) throw new Error('Select an object to rename');
    if (target.type === 'frame') return elements.map(e => e.id === id ? newElementWith(e, { name: text }) : e);
    const label = target.type === 'text' ? target : elements.find(e => e.containerId === id && e.type === 'text');
    const [measured]: any[] = convertToExcalidrawElements([{ type: 'text', x: 0, y: 0, text, fontSize: label?.fontSize || 20, fontFamily: label?.fontFamily || 2 }]);
    if (label) return elements.map(e => e.id === label.id ? newElementWith(e, {
        text: measured.text, originalText: text, width: measured.width, height: measured.height,
        x: target.type === 'text' ? e.x : target.x + (target.width - measured.width) / 2,
        y: target.type === 'text' ? e.y : target.y + (target.height - measured.height) / 2,
        autoResize: true,
    } as any) : e);
    const textElement: any = { ...measured, id: crypto.randomUUID(), containerId: id, frameId: target.frameId, x: target.x + (target.width - measured.width) / 2, y: target.y + (target.height - measured.height) / 2 };
    return [...elements.map(e => e.id === id ? newElementWith(e, { boundElements: [...(e.boundElements || []), { id: textElement.id, type: 'text' }] }) : e), textElement];
}

// Route only changed connections so unrelated scene objects retain their identity.
export function routeArrows(elements: readonly any[], ids: Set<string>): any[] {
    const routed = new Map<string, any>();
    for (const arrow of elements) {
        if (arrow.type !== 'arrow' || !ids.has(arrow.id)) continue;
        const start = elements.find(e => e.id === arrow.startBinding?.elementId);
        const end = elements.find(e => e.id === arrow.endBinding?.elementId);
        if (!start || !end) continue;
        const vertical = Math.abs(end.y - start.y) > Math.abs(end.x - start.x);
        const forward = vertical ? end.y >= start.y : end.x >= start.x;
        const startPoint = vertical ? [.5, forward ? 1 : 0] : [forward ? 1 : 0, .5];
        const endPoint = vertical ? [.5, forward ? 0 : 1] : [forward ? 0 : 1, .5];
        const x = start.x + start.width * startPoint[0];
        const y = start.y + start.height * startPoint[1];
        const dx = end.x + end.width * endPoint[0] - x;
        const dy = end.y + end.height * endPoint[1] - y;
        const points = vertical
            ? (dx === 0 ? [[0, 0], [0, dy]] : [[0, 0], [0, dy / 2], [dx, dy / 2], [dx, dy]])
            : (dy === 0 ? [[0, 0], [dx, 0]] : [[0, 0], [dx / 2, 0], [dx / 2, dy], [dx, dy]]);
        routed.set(arrow.id, newElementWith(arrow, { x, y, width: Math.abs(dx), height: Math.abs(dy), points, elbowed: true,
            startBinding: { elementId: start.id, focus: 0, gap: 0, fixedPoint: startPoint },
            endBinding: { elementId: end.id, focus: 0, gap: 0, fixedPoint: endPoint },
        } as any));
    }
    return elements.map(e => {
        if (routed.has(e.id)) return routed.get(e.id);
        const arrow = routed.get(e.containerId);
        if (e.type === 'text' && arrow) {
            const last = arrow.points.at(-1);
            return newElementWith(e, { x: arrow.x + last[0] / 2 - e.width / 2, y: arrow.y + last[1] / 2 - e.height / 2 });
        }
        return e;
    });
}

export function moveElements(elements: readonly any[], positions: Map<string, { x: number; y: number }>): any[] {
    const moved = elements.map(e => {
        const position = positions.get(e.id);
        if (position) return newElementWith(e, position);
        const container = elements.find(parent => parent.id === e.containerId);
        const containerPosition = positions.get(e.containerId);
        if (container && containerPosition) return newElementWith(e, { x: e.x + containerPosition.x - container.x, y: e.y + containerPosition.y - container.y });
        return e;
    });
    const arrows = new Set(elements.filter(e => e.type === 'arrow' && (positions.has(e.startBinding?.elementId) || positions.has(e.endBinding?.elementId))).map(e => e.id));
    return routeArrows(moved, arrows);
}

export function connectElements(elements: readonly any[], from: string, to: string, label = '', id: string = crypto.randomUUID()): any[] {
    if (from === to) throw new Error('Choose two different objects');
    const start = elements.find(e => e.id === from && !e.isDeleted);
    const end = elements.find(e => e.id === to && !e.isDeleted);
    if (!start || !end || ['frame', 'arrow', 'line', 'freedraw', 'image'].includes(start.type) || ['frame', 'arrow', 'line', 'freedraw', 'image'].includes(end.type)) throw new Error('Connect two shapes or text objects');
    const additions: any[] = convertToExcalidrawElements([{ ...elementStyle, id, type: 'arrow', x: start.x + start.width, y: start.y + start.height / 2, width: 100, height: 0, points: [[0, 0], [100, 0]], endArrowhead: 'arrow', ...(label ? { label: { text: label, fontFamily: 2, fontSize: 14 } } : {}) }] as any, { regenerateIds: false });
    const arrow = additions.find(e => e.id === id);
    const withBindings = newElementWith(arrow, { startBinding: { elementId: from, focus: 0, gap: 0 }, endBinding: { elementId: to, focus: 0, gap: 0 }, frameId: start.frameId && start.frameId === end.frameId ? start.frameId : null });
    const updated = elements.map(e => e.id === from || e.id === to ? newElementWith(e, { boundElements: [...(e.boundElements || []), { id, type: 'arrow' }] }) : e);
    return routeArrows([...updated, ...additions.map(e => e.id === id ? withBindings : newElementWith(e, { frameId: withBindings.frameId }))], new Set([id]));
}

export function buildProposalScene(board: Pick<BoardDocument, 'elements'>, proposal: any): any[] {
    const refs = new Map<string, string>();
    for (const operation of proposal.operations) {
        if (operation.ref) refs.set(operation.ref, crypto.randomUUID());
    }
    const resolve = (id: string) => refs.get(id) || id;
    let scene = [...board.elements];
    // Allocate all additions first so references may point forward in the operation list.
    for (const operation of proposal.operations.filter(op => op.type === 'add')) {
        const id = resolve(operation.ref);
        const type = operation.kind === 'note' ? 'rectangle' : operation.kind;
        const skeleton: any = { ...elementStyle, id, type, x: operation.x, y: operation.y, width: operation.width, height: operation.height,
            backgroundColor: operation.color || (operation.kind === 'note' ? '#fff0ad' : '#e8f0ff'),
        };
        skeleton.customData = { ...(operation.kind === 'note' ? { kind: 'note' } : {}), proposalId: proposal.id, proposalRef: operation.ref };
        if (type === 'frame') { skeleton.name = operation.text || 'Section'; skeleton.children = []; }
        else if (type === 'text') skeleton.text = operation.text || '';
        else if (operation.text) skeleton.label = { text: operation.text, fontSize: 20, fontFamily: 2 };
        const additions = convertToExcalidrawElements([skeleton], { regenerateIds: false });
        const frameId = operation.frameRef ? resolve(operation.frameRef) : null;
        scene.push(...additions.map(e => frameId ? newElementWith(e, { frameId }) : e));
    }
    for (const operation of proposal.operations) {
        if (operation.type === 'rename') scene = renameElement(scene, resolve(operation.id), operation.text);
        if (operation.type === 'move') {
            const target = scene.find(e => e.id === resolve(operation.id));
            if (!target) throw new Error('The proposal references a missing object');
            const closure = selectionClosure(scene, [target.id]);
            const positions = new Map<string, { x: number; y: number }>();
            for (const e of closure.filter(e => !e.containerId)) positions.set(e.id, { x: e.x + operation.x - target.x, y: e.y + operation.y - target.y });
            scene = moveElements(scene, positions);
        }
        if (operation.type === 'connect') {
            const id = resolve(operation.ref);
            scene = connectElements(scene, resolve(operation.from), resolve(operation.to), operation.label, id).map(e =>
                e.id === id ? newElementWith(e, { customData: { ...e.customData, proposalId: proposal.id, proposalRef: operation.ref } }) : e);
        }
    }
    return scene;
}

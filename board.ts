import { convertToExcalidrawElements, newElementWith } from '@excalidraw/excalidraw';
const style = { strokeColor: '#34465d', backgroundColor: '#e8f0ff', fillStyle: 'solid', roughness: 0, strokeWidth: 1.5, fontFamily: 2 };
const nodes = [
    ['sku', 'Choose SKU'], ['range', 'Enter range'], ['preview', 'Preview discounts'],
    ['duplicates', 'Check duplicates'], ['confirm', 'Review and confirm'], ['result', 'Show result']
];
export function createPilot(): any[] {
    const skeleton: any[] = nodes.map(([id, text], i) => ({ ...style, id, type: id === 'duplicates' ? 'diamond' : 'rectangle', x: 80 + i * 240, y: id === 'duplicates' ? 110 : 140, width: 180, height: id === 'duplicates' ? 160 : 100, label: { text: id === 'duplicates' ? 'Check\nduplicates' : text, fontSize: id === 'duplicates' ? 14 : 18, fontFamily: 2 } }));
    for (let i = 0; i < nodes.length - 1; i++)
        skeleton.push({ ...style, type: 'arrow', id: `flow-${i}`, x: 260 + i * 240, y: 190, width: 60, height: 0, points: [[0, 0], [60, 0]], start: { id: nodes[i][0] }, end: { id: nodes[i + 1][0] }, label: { text: i === 3 ? 'No duplicates' : 'Next', fontSize: 12, fontFamily: 2 } });
    skeleton.push({ ...style, id: 'discount-note', type: 'rectangle', x: 80, y: 320, width: 240, height: 140, backgroundColor: '#fff0ad', customData: { kind: 'note' }, label: { text: 'Package1\n5% · 10% · 15% · 20%', fontSize: 20, fontFamily: 2 } });
    skeleton.push({ type: 'frame', id: 'bulk-frame', name: 'Bulk discounts · Package1', x: 40, y: 80, width: 1500, height: 430, children: skeleton.map(e => e.id) });
    return routeArrows(convertToExcalidrawElements(skeleton, { regenerateIds: false }));
}
export function applyFixture(elements: readonly any[]): any[] {
    if (elements.some(e => e.id === 'duplicate-branch'))
        throw new Error('Fixture already applied');
    const target = elements.find(e => e.id === 'duplicates');
    if (!target)
        throw new Error('Load the pilot flow first');
    const dx = 0, dy = 100;
    const updated = elements.map(element => {
        if (element.id === target.id || element.containerId === target.id)
            return newElementWith(element, { x: element.x + dx, y: element.y + dy });
        if (element.type !== 'arrow')
            return element;
        return element;
    });
    // Include the existing node only as a binding reference, then retain its original scene object.
    const branch: any[] = convertToExcalidrawElements([
        { ...target, y: target.y + dy, label: undefined },
        { ...style, id: 'duplicate-branch', type: 'rectangle', x: target.x - 20, y: 540, width: 220, height: 90, backgroundColor: '#fbd7d0', label: { text: 'Resolve duplicates', fontSize: 18, fontFamily: 2 } },
        { ...style, id: 'duplicate-arrow', type: 'arrow', x: target.x + 90, y: target.y + dy + 100, width: 20, height: 200, start: { id: target.id }, end: { id: 'duplicate-branch' }, label: { text: 'Duplicates found', fontSize: 14, fontFamily: 2 } },
        { ...style, id: 'retry-note', type: 'rectangle', x: 1100, y: 570, width: 220, height: 100, backgroundColor: '#fff0ad', label: { text: 'When should we retry?', fontSize: 18, fontFamily: 2 } },
        { ...style, id: 'partial-note', type: 'rectangle', x: 1360, y: 570, width: 220, height: 100, backgroundColor: '#d9efdf', label: { text: 'How do we recover\na partial write?', fontSize: 18, fontFamily: 2 } },
        { type: 'frame', id: 'questions-frame', name: 'Open Questions', x: 1070, y: 520, width: 550, height: 200, children: ['retry-note', 'partial-note'] }
    ] as any, { regenerateIds: false });
    const reference = branch.find(e => e.id === target.id);
    return routeArrows([...updated.map(e => e.id === target.id ? newElementWith(e, { boundElements: [...(e.boundElements || []), ...(reference?.boundElements || []).filter((b: any) => b.id === 'duplicate-arrow')] }) : e), ...branch.filter(e => e.id !== target.id)], new Set(['flow-2', 'flow-3', 'duplicate-arrow']));
}
// Public element updates with explicit fixed side anchors keep elbow bindings stable.
function routeArrows(elements: any[], only?: Set<string>): any[] {
    const routes = new Map<string, any>();
    for (const arrow of elements.filter(e => e.type === 'arrow' && (!only || only.has(e.id)))) {
        const start = elements.find(e => e.id === arrow.startBinding?.elementId);
        const end = elements.find(e => e.id === arrow.endBinding?.elementId);
        if (!start || !end)
            continue;
        const vertical = arrow.id === 'duplicate-arrow';
        const x = start.x + (vertical ? start.width / 2 : start.width);
        const y = start.y + (vertical ? start.height : start.height / 2);
        const endX = end.x + (vertical ? end.width / 2 : 0);
        const endY = end.y + (vertical ? 0 : end.height / 2);
        const width = endX - x;
        const height = endY - y;
        const points = vertical ? (width === 0 ? [[0, 0], [0, height]] : [[0, 0], [0, height], [width, height]]) : height === 0 ? [[0, 0], [width, 0]] : [[0, 0], [width / 2, 0], [width / 2, height], [width, height]];
        routes.set(arrow.id, newElementWith(arrow, { x, y, width: Math.abs(width), height: Math.abs(height), points, elbowed: true,
            startBinding: { elementId: start.id, focus: 0, gap: 0, fixedPoint: vertical ? [.5, 1] : [1, .5] },
            endBinding: { elementId: end.id, focus: 0, gap: 0, fixedPoint: vertical ? [.5, 0] : [0, .5] }
        }));
    }
    return elements.map(element => {
        if (routes.has(element.id))
            return routes.get(element.id);
        const arrow = routes.get(element.containerId);
        if (arrow && element.type === 'text')
            return newElementWith(element, { x: arrow.x + arrow.points.at(-1)[0] / 2 - element.width / 2, y: arrow.y + arrow.points.at(-1)[1] / 2 - element.height / 2 });
        return element;
    });
}

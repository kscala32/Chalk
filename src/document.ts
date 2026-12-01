const elementTypes = new Set(['rectangle', 'diamond', 'ellipse', 'arrow', 'line', 'text', 'freedraw', 'image', 'frame', 'magicframe']);
const identifier = (value: unknown) => typeof value === 'string' && value.length > 0 && value.length <= 100;
export function validateBoard(value: any) {
    if (!value || value.formatVersion !== 1 || !identifier(value.boardId) || !Array.isArray(value.elements) || value.elements.length > 10000) throw new Error('Unsupported or malformed board');
    if (value.title !== undefined && (typeof value.title !== 'string' || value.title.length > 200)) throw new Error('Invalid board title');
    if (value.revision !== undefined && !identifier(value.revision)) throw new Error('Invalid board revision');
    if (value.receipts !== undefined && (!Array.isArray(value.receipts) || value.receipts.length > 5000 || value.receipts.some(id => !identifier(id)) || new Set(value.receipts).size !== value.receipts.length)) throw new Error('Invalid proposal receipts');
    const ids = new Map<string, any>();
    for (const element of value.elements) {
        if (!element || !identifier(element.id) || ids.has(element.id) || !elementTypes.has(element.type) || !['x', 'y', 'width', 'height'].every(key => Number.isFinite(element[key]) && Math.abs(element[key]) <= 1e9) || element.width < 0 || element.height < 0) throw new Error('Invalid board element');
        if (element.angle !== undefined && !Number.isFinite(element.angle)) throw new Error('Invalid element rotation');
        if (element.points !== undefined && (!Array.isArray(element.points) || element.points.length > 100000 || element.points.some(point => !Array.isArray(point) || point.length !== 2 || point.some(n => !Number.isFinite(n) || Math.abs(n) > 1e9)))) throw new Error('Invalid element points');
        if (element.text !== undefined && (typeof element.text !== 'string' || element.text.length > 100000)) throw new Error('Invalid element text');
        if (element.boundElements !== undefined && element.boundElements !== null && (!Array.isArray(element.boundElements) || element.boundElements.some(bound => !bound || !identifier(bound.id) || !['arrow', 'text'].includes(bound.type)))) throw new Error('Invalid bound elements');
        for (const key of ['frameId', 'containerId']) if (element[key] !== undefined && element[key] !== null && !identifier(element[key])) throw new Error('Invalid element reference');
        for (const key of ['startBinding', 'endBinding']) if (element[key] && !identifier(element[key].elementId)) throw new Error('Invalid arrow binding');
        ids.set(element.id, element);
    }
    for (const element of value.elements) {
        const references = [element.frameId, element.containerId, element.startBinding?.elementId, element.endBinding?.elementId, ...(element.boundElements || []).map(bound => bound.id)];
        for (const reference of references) if (reference && !ids.has(reference)) throw new Error('Unknown element reference');
        if (element.frameId && !['frame', 'magicframe'].includes(ids.get(element.frameId).type)) throw new Error('Invalid frame reference');
    }
    const checkedFrames = new Set<string>();
    for (const element of value.elements) {
        if (!['frame', 'magicframe'].includes(element.type)) continue;
        const chain = new Set<string>();
        let current = element;
        while (current && !checkedFrames.has(current.id)) {
            if (chain.has(current.id)) throw new Error('Cyclic frame membership');
            chain.add(current.id);
            current = current.frameId ? ids.get(current.frameId) : null;
        }
        for (const id of chain) checkedFrames.add(id);
    }
    if (value.files !== undefined) {
        if (!value.files || typeof value.files !== 'object' || Array.isArray(value.files) || Object.keys(value.files).length > 1000) throw new Error('Invalid assets');
        let bytes = 0;
        for (const [id, file] of Object.entries(value.files) as [string, any][]) {
            if (!identifier(id) || !file || typeof file.dataURL !== 'string' || !/^data:image\/(png|jpeg|webp|gif|svg\+xml);base64,/.test(file.dataURL)) throw new Error('Assets must be embedded local images');
            bytes += file.dataURL.length;
        }
        if (bytes > 50 * 1024 * 1024) throw new Error('Assets exceed 50 MB');
    }
    if (value.view !== undefined) {
        if (!value.view || typeof value.view !== 'object') throw new Error('Invalid view');
        for (const key of ['scrollX', 'scrollY']) if (value.view[key] !== undefined && !Number.isFinite(value.view[key])) throw new Error('Invalid viewport');
        if (value.view.zoom !== undefined && (!Number.isFinite(value.view.zoom?.value) || value.view.zoom.value < 0.1 || value.view.zoom.value > 30)) throw new Error('Invalid zoom');
    }
    return value;
}

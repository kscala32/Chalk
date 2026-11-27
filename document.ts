export function validateBoard(value: any) {
    if (!value || value.formatVersion !== 1 || typeof value.boardId !== 'string' || !Array.isArray(value.elements) || value.elements.length > 10000)
        throw new Error('Unsupported or malformed board');
    const ids = new Set<string>();
    for (const element of value.elements) {
        if (!element || typeof element.id !== 'string' || ids.has(element.id) || !['x', 'y', 'width', 'height'].every(key => Number.isFinite(element[key])) || element.width < 0 || element.height < 0)
            throw new Error('Invalid board element');
        ids.add(element.id);
    }
    for (const element of value.elements) {
        for (const reference of [element.frameId, element.containerId, element.startBinding?.elementId, element.endBinding?.elementId]) {
            if (reference && !ids.has(reference))
                throw new Error('Unknown element reference');
        }
    }
    return value;
}

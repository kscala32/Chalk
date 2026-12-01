export function shortcutCommand(input: { key: string; command: boolean; shift: boolean; alt: boolean; composing: boolean }): string | undefined {
    if (!input.command || input.alt || input.composing) return;
    const key = input.key.toLowerCase();
    if (key === 's') return input.shift ? 'saveAs' : 'save';
    if (key === 'z') return input.shift ? 'redo' : 'undo';
    if (!input.shift) return ({ n: 'new', o: 'open', '1': 'fit', '2': 'fitSelection' } as Record<string, string>)[key];
}

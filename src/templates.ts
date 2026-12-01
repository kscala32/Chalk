import { convertToExcalidrawElements } from '@excalidraw/excalidraw';
import { createPilot } from './board';
import { BoardDocument, elementStyle } from './editor-adapter';

export type Template = 'blank' | 'process' | 'brainstorm';
export const templates: { id: Template; title: string; description: string }[] = [
    { id: 'blank', title: 'Blank', description: 'A clear canvas for your next idea' },
    { id: 'process', title: 'Process Flow', description: 'A connected workflow with a decision' },
    { id: 'brainstorm', title: 'Brainstorm', description: 'Space to collect and organize ideas' },
];
export function createBoard(template: Template = 'blank'): BoardDocument {
    let elements: any[] = [];
    if (template === 'process') elements = createPilot();
    if (template === 'brainstorm') {
        const notes = [
            ['What are we solving?', 100, 150, '#fff0ad'], ['Who is it for?', 380, 150, '#d9efdf'],
            ['What could we try?', 660, 150, '#e8dfff'], ['Questions & next steps', 380, 390, '#ffdacf'],
        ];
        const skeleton: any[] = notes.map(([text, x, y, backgroundColor]) => ({ ...elementStyle, id: crypto.randomUUID(), type: 'rectangle', x, y, width: 240, height: 170, backgroundColor, customData: { kind: 'note' }, label: { text, fontSize: 22, fontFamily: 2 } }));
        skeleton.push({ type: 'frame', id: crypto.randomUUID(), name: 'Ideas worth exploring', x: 60, y: 90, width: 880, height: 520, children: skeleton.map(e => e.id) });
        elements = convertToExcalidrawElements(skeleton, { regenerateIds: false });
    }
    return { formatVersion: 1, boardId: crypto.randomUUID(), title: template === 'blank' ? 'Untitled board' : template === 'process' ? 'Process Flow' : 'Brainstorm', revision: crypto.randomUUID(), elements, files: {}, view: { zoom: { value: 1 }, scrollX: 0, scrollY: 0, viewBackgroundColor: '#fbfcfe' }, receipts: [] };
}

import React, { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Excalidraw, CaptureUpdateAction, exportToBlob } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import { createPilot, applyFixture as buildFixture } from './board';
import './style.css';
function App() {
    const api = useRef<any>(null);
    const boardId = useRef(crypto.randomUUID());
    const revision = useRef(crypto.randomUUID());
    const fingerprint = useRef('');
    const [status, setStatus] = useState('Untitled board · local');
    const [outline, setOutline] = useState<any[]>([]);
    const [ready, setReady] = useState(false);
    const settle = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    async function loadPilot() {
        api.current.updateScene({ elements: createPilot(), appState: { viewBackgroundColor: '#fbfcfe' }, captureUpdate: CaptureUpdateAction.NEVER });
        boardId.current = crypto.randomUUID();
        await settle();
        api.current.history.clear();
        api.current.scrollToContent(undefined, { fitToContent: true });
        await settle();
        setStatus('Pilot flow · unsaved');
    }
    async function applyFixture() {
        api.current.updateScene({ elements: buildFixture(api.current.getSceneElements()), captureUpdate: CaptureUpdateAction.IMMEDIATELY });
        await settle();
        setStatus('Fixture applied · ⌘Z to undo once');
    }
    async function save(path?: string) {
        const state = api.current.getAppState();
        const document = { formatVersion: 1, boardId: boardId.current, title: 'Visual Workspace', revision: revision.current, elements: api.current.getSceneElements(), files: api.current.getFiles(), view: { zoom: state.zoom, scrollX: state.scrollX, scrollY: state.scrollY, viewBackgroundColor: state.viewBackgroundColor } };
        const result = await window.desktop.save(document, path);
        if (result)
            setStatus(`Saved · ${result.path.split('/').pop()}`);
        return result;
    }
    async function open(path?: string) {
        const result = await window.desktop.open(path);
        if (!result)
            return;
        const document = result.document;
        api.current.resetScene();
        api.current.addFiles(Object.values(document.files || {}));
        api.current.updateScene({ elements: document.elements, appState: document.view, captureUpdate: CaptureUpdateAction.NEVER });
        boardId.current = document.boardId;
        revision.current = document.revision;
        await settle();
        api.current.history.clear();
        setStatus(`Opened · ${result.path.split('/').pop()}`);
        return result;
    }
    async function exportPNG(path?: string) {
        await document.fonts.ready;
        const blob = await exportToBlob({ elements: api.current.getSceneElements(), files: api.current.getFiles(), appState: { ...api.current.getAppState(), exportBackground: true }, mimeType: 'image/png' });
        const result = await window.desktop.exportPNG(Array.from(new Uint8Array(await blob.arrayBuffer())), path);
        if (result)
            setStatus('PNG exported');
        return result;
    }
    function perform(action: () => Promise<any>) { action().catch(error => setStatus(`Error · ${error.message}`)); }
    function initialize(editor: any) {
        api.current = editor;
        setReady(true);
        if (window.desktop.testMode)
            window.spike = { getScene: () => editor.getSceneElements(), getAppState: () => { const s = editor.getAppState(); return { zoom: s.zoom, scrollX: s.scrollX, scrollY: s.scrollY, selectedElementIds: s.selectedElementIds }; }, loadPilot, applyFixture, save, open, exportPNG, setView: async (zoom: number, scrollX: number, scrollY: number) => { editor.updateScene({ appState: { zoom: { value: zoom }, scrollX, scrollY }, captureUpdate: CaptureUpdateAction.NEVER }); await settle(); } };
        window.desktop.onMenu(command => perform(command === 'open' ? () => open() : command === 'save' ? () => save() : () => exportPNG()));
    }
    return <main>
    <header><div><strong>Visual Workspace</strong><small>Canvas spike · Milestone 0</small></div><nav aria-label="Board actions">
      <button disabled={!ready} onClick={() => perform(loadPilot)}>Pilot flow</button>
      <button disabled={!ready} onClick={() => perform(applyFixture)}>Apply fixture</button>
      <button disabled={!ready} onClick={() => perform(() => save())}>Save</button>
      <button disabled={!ready} onClick={() => perform(() => open())}>Open</button>
      <button disabled={!ready} onClick={() => perform(() => exportPNG())}>Export PNG</button>
      <button disabled={!ready} onClick={() => api.current.scrollToContent(undefined, { fitToContent: true })}>Fit</button>
    </nav></header>
    <div className="workspace"><section aria-label="Drawing canvas" className="canvas"><Excalidraw excalidrawAPI={initialize} initialData={{ appState: { currentItemFontFamily: 2, gridSize: 20, viewBackgroundColor: '#fbfcfe' } }} onChange={elements => {
            const next = JSON.stringify(elements);
            if (fingerprint.current !== next) {
                fingerprint.current = next;
                revision.current = crypto.randomUUID();
                setOutline(elements.filter((e: any) => !e.isDeleted && (e.type === 'text' || e.type === 'frame' || e.type === 'arrow')));
            }
        }} UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false, export: false, saveAsImage: false } }}/></section>
    <aside><h2>Board outline</h2><p>Space-drag to pan. Pinch or ⌘ +/− to zoom. Use ⌘Z / ⇧⌘Z for undo and redo.</p><ul>{outline.map(element => <li key={element.id}>{element.type === 'arrow' ? `${element.startBinding?.elementId || 'Free'} → ${element.endBinding?.elementId || 'Free'}` : element.text || element.name}</li>)}</ul></aside></div>
    <footer role="status">{status}</footer>
  </main>;
}
createRoot(document.getElementById('root')!).render(<App />);

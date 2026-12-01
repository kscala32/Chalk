import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Excalidraw, CaptureUpdateAction, exportToBlob, convertToExcalidrawElements, newElementWith, getCommonBounds } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import { createPilot, applyFixture as buildFixture } from './board';
import { BoardDocument, buildProposalScene, connectElements, contentFingerprint, elementLabel, moveElements, renameElement, selectionClosure, semanticElements } from './editor-adapter';
import { createBoard, Template, templates } from './templates';
import { createSnapshot as makeSnapshot, validateProposal, Snapshot, Proposal } from './proposals';
import './style.css';
import { shortcutCommand } from './shortcuts';

const settle = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
const delay = (milliseconds: number) => new Promise(resolve => setTimeout(resolve, milliseconds));
type Pending = { proposal: Proposal; snapshot: Snapshot; scene: any[] };
type Tab = 'outline' | 'inspector' | 'assistant';

function editableLabel(element: any, elements: readonly any[]): string {
    if (element.type !== 'arrow') return elementLabel(element, elements);
    const text = elements.find(e => e.containerId === element.id && e.type === 'text');
    return text?.originalText || text?.text || '';
}

function ProposalPreview({ pending, board }: { pending: Pending; board: BoardDocument }) {
    const original = new Map(board.elements.map(e => [e.id, e]));
    const changed = new Set(pending.scene.filter(e => JSON.stringify(original.get(e.id)) !== JSON.stringify(e)).map(e => e.id));
    const scope = new Set(changed);
    for (const element of pending.scene) {
        if (!changed.has(element.id)) continue;
        for (const id of [element.containerId, element.startBinding?.elementId, element.endBinding?.elementId]) if (id) scope.add(id);
    }
    for (const element of pending.scene) if (scope.has(element.containerId)) scope.add(element.id);
    const elements = pending.scene.filter(e => scope.has(e.id)).map(e => {
        // Preview clones carry visual annotations without altering the candidate scene.
        const preview = { ...e, frameId: scope.has(e.frameId) ? e.frameId : null,
            boundElements: e.boundElements?.filter(binding => scope.has(binding.id)) || null };
        return changed.has(e.id) ? { ...preview, strokeColor: original.has(e.id) ? '#a35b00' : '#19754b', strokeWidth: 2.5 } : preview;
    });
    return <div className="proposal-preview" aria-label="Read-only proposal preview">
        <Excalidraw key={pending.proposal.id} initialData={{ elements, files: board.files, appState: { viewBackgroundColor: '#fbfcfe', viewModeEnabled: true } }}
            excalidrawAPI={editor => requestAnimationFrame(() => editor.scrollToContent(elements, { fitToContent: true, maxZoom: 1 }))}
            viewModeEnabled zenModeEnabled handleKeyboardGlobally={false} autoFocus={false}
            UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false, export: false, saveAsImage: false, changeViewBackgroundColor: false } }} />
    </div>;
}

function App() {
    const api = useRef<any>(null);
    const meta = useRef<BoardDocument>(createBoard());
    const loading = useRef(true);
    const committing = useRef(false);
    const switching = useRef(false);
    const applying = useRef(false);
    const composing = useRef(false);
    const lastContent = useRef('');
    const lastView = useRef('');
    const selection = useRef<string[]>([]);
    const syncTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const snapshotRef = useRef<Snapshot | null>(null);
    const pendingRef = useRef<Pending | null>(null);
    const generation = useRef(0);
    const conversationHistory = useRef<{ role: 'user' | 'assistant'; content: string }[]>([]);
    const actions = useRef<any>({});
    const lastRetry = useRef<(() => Promise<any>) | null>(null);
    const recoveryRef = useRef<any[]>([]);
    const [ready, setReady] = useState(false);
    const [scene, setScene] = useState<any[]>([]);
    const [selected, setSelected] = useState<string[]>([]);
    const [title, setTitle] = useState(meta.current.title);
    const [path, setPath] = useState<string | null>(null);
    const [dirty, setDirty] = useState(false);
    const [status, setStatus] = useState('Opening workspace…');
    const [error, setError] = useState<string | null>(null);
    const [tab, setTab] = useState<Tab>('outline');
    const [collapsed, setCollapsed] = useState(false);
    const [showNew, setShowNew] = useState(false);
    const [label, setLabel] = useState('');
    const [connectTarget, setConnectTarget] = useState('');
    const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
    const [pending, setPendingState] = useState<Pending | null>(null);
    const [prompt, setPrompt] = useState('');
    const [generating, setGenerating] = useState(false);
    const [frozen, setFrozen] = useState(false);
    const [working, setWorking] = useState(false);
    const [recoveries, setRecoveries] = useState<any[]>([]);
    const [zoom, setZoom] = useState(100);
    const [previewExpanded, setPreviewExpanded] = useState(false);
    const previewDialog = useRef<HTMLDialogElement>(null);
    useEffect(() => {
        const dialog = previewDialog.current;
        if (previewExpanded && pending && !dialog?.open) dialog?.showModal();
        else if ((!previewExpanded || !pending) && dialog?.open) dialog.close();
    }, [previewExpanded, !!pending]);
    const [currentRevision, setCurrentRevision] = useState(meta.current.revision);

    function report(cause: any, retry?: () => Promise<any>) {
        const message = cause instanceof Error ? cause.message : String(cause);
        setError(message);
        setStatus('Action needs attention');
        lastRetry.current = retry || null;
    }
    function perform(action: () => Promise<any> | any) {
        Promise.resolve().then(action).catch(cause => report(cause, action));
    }
    function getDocument(): BoardDocument {
        if (!api.current) return structuredClone(meta.current);
        const state = api.current.getAppState();
        return { ...meta.current, elements: api.current.getSceneElements(), files: api.current.getFiles(), view: {
            zoom: state.zoom, scrollX: state.scrollX, scrollY: state.scrollY, viewBackgroundColor: state.viewBackgroundColor,
        } };
    }
    function bumpRevision() {
        meta.current = { ...meta.current, revision: crypto.randomUUID() };
        setCurrentRevision(meta.current.revision);
        setDirty(true);
    }
    async function syncNow() {
        if (loading.current || committing.current || !api.current) return;
        if (syncTimer.current) clearTimeout(syncTimer.current);
        syncTimer.current = null;
        const document = getDocument();
        const result = await window.desktop.sync(document);
        if (meta.current.boardId === document.boardId && meta.current.revision === document.revision) {
            setDirty(result.dirty);
            setPath(result.path || null);
        }
        return result;
    }
    function scheduleSync() {
        if (loading.current || committing.current || syncTimer.current) return;
        syncTimer.current = setTimeout(() => {
            syncTimer.current = null;
            syncNow().catch(cause => report(cause, syncNow));
        }, 80);
    }
    function setPending(value: Pending | null) {
        if (!value) setPreviewExpanded(false);
        pendingRef.current = value;
        setPendingState(value);
    }
    function setPublished(value: Snapshot | null) {
        snapshotRef.current = value;
        setSnapshot(value);
    }
    async function cancelGeneration() {
        generation.current++;
        setGenerating(false);
        await window.desktop.cancelGeneration();
        setStatus('Generation cancelled');
    }
    async function install(document: BoardDocument, filePath: string | null, fit = false) {
        loading.current = true;
        if (syncTimer.current) clearTimeout(syncTimer.current);
        syncTimer.current = null;
        generation.current++;
        conversationHistory.current = [];
        setGenerating(false);
        setPending(null);
        setPublished(null);
        api.current.resetScene();
        api.current.addFiles(Object.values(document.files || {}));
        meta.current = { ...document, files: document.files || {}, receipts: document.receipts || [] };
        api.current.updateScene({ elements: document.elements, appState: { ...document.view, selectedElementIds: {}, selectedGroupIds: {} }, captureUpdate: CaptureUpdateAction.NEVER });
        await settle();
        api.current.history.clear();
        if (fit && document.elements.length) api.current.scrollToContent(undefined, { fitToContent: true, maxZoom: 1 });
        await settle();
        lastContent.current = contentFingerprint(api.current.getSceneElements(), api.current.getFiles());
        lastView.current = JSON.stringify(getDocument().view);
        selection.current = [];
        setSelected([]);
        setLabel('');
        setScene([...api.current.getSceneElements()]);
        setTitle(meta.current.title);
        setCurrentRevision(meta.current.revision);
        setPath(filePath);
        setShowNew(false);
        setError(null);
        loading.current = false;
        await syncNow();
    }
    async function documentAction(action: () => Promise<any>) {
        if (switching.current || applying.current) return;
        switching.current = true;
        setWorking(true);
        try {
            (document.activeElement as HTMLElement)?.blur();
            await settle();
            return await action();
        } finally { switching.current = false; setWorking(false); }
    }
    async function newBoard(template: Template = 'blank') {
        return documentAction(async () => {
            await syncNow();
            // Main owns the dirty guard for newBoard, including Save from the guard dialog.
            const document = await window.desktop.newBoard(createBoard(template));
            if (!document) return null;
            await install(document, null, true);
            setStatus(`${document.title} created`);
            return getDocument();
        });
    }
    async function loadPilot() {
        return documentAction(async () => {
            await syncNow();
            const document = await window.desktop.newBoard({ ...createBoard('process'), title: 'Pilot flow', elements: createPilot() });
            if (!document) return null;
            await install(document, null, true);
            setStatus('Pilot flow · unsaved');
        });
    }
    async function open(filePath?: string) {
        return documentAction(async () => {
            await syncNow();
            const result = await window.desktop.open(filePath);
            if (!result) return null;
            await install(result.document, result.path);
            setStatus('Board opened');
            return result;
        });
    }
    async function save(filePath?: string, saveAs = false) {
        return documentAction(async () => {
            setStatus('Saving…');
            await syncNow();
            const before = getDocument();
            const result = await window.desktop.save(before, filePath, saveAs);
            if (!result) { setStatus('Save cancelled'); return null; }
            const saved = result.document || before;
            const latest = getDocument();
            if (latest.boardId !== before.boardId) return result;
            const changed = latest.revision !== before.revision;
            meta.current = changed ? { ...latest, boardId: saved.boardId, receipts: saveAs ? [] : latest.receipts } : saved;
            setCurrentRevision(meta.current.revision);
            if (saved.boardId !== before.boardId) {
                generation.current++;
                conversationHistory.current = [];
                setGenerating(false);
                setPending(null);
                setPublished(null);
                await window.desktop.cancelGeneration();
            }
            setPath(result.path);
            await syncNow();
            setError(null);
            setStatus(changed ? 'Saved · newer edits pending' : 'Saved');
            return result;
        });
    }
    function selectedElements() { return selectionClosure(api.current.getSceneElements(), selection.current); }
    async function exportPNG(filePath?: string, onlySelection = false) {
        (document.activeElement as HTMLElement)?.blur();
        await settle();
        const elements = onlySelection ? selectedElements() : api.current.getSceneElements();
        if (!elements.length) throw new Error(onlySelection ? 'Select objects to export' : 'Add objects before exporting');
        await document.fonts.ready;
        const blob = await exportToBlob({ elements, files: api.current.getFiles(), appState: { ...api.current.getAppState(), exportBackground: true, exportingFrame: null }, mimeType: 'image/png' });
        const result = await window.desktop.exportPNG(Array.from(new Uint8Array(await blob.arrayBuffer())), filePath);
        if (result) setStatus(onlySelection ? 'Selection PNG exported' : 'Board PNG exported');
        return result;
    }
    function fit(onlySelection = false) {
        const elements = onlySelection ? selectedElements() : api.current.getSceneElements();
        if (elements.length) api.current.scrollToContent(elements, { fitToContent: true, maxZoom: 1.5, animate: true });
    }
    async function select(ids: string[]) {
        const elements = api.current.getSceneElements();
        const available = new Set(elements.map(e => e.id));
        const valid = ids.filter(id => available.has(id));
        api.current.updateScene({ appState: { selectedElementIds: Object.fromEntries(valid.map(id => [id, true])), selectedGroupIds: {} }, captureUpdate: CaptureUpdateAction.NEVER });
        await settle();
        return valid;
    }
    async function editScene(elements: any[]) {
        if (committing.current || loading.current) throw new Error('The editor is busy');
        api.current.updateScene({ elements, captureUpdate: CaptureUpdateAction.IMMEDIATELY });
        await settle();
        await syncNow();
    }
    async function addObject(kind: 'note' | 'shape' | 'text' | 'decision') {
        const state = api.current.getAppState();
        const id = crypto.randomUUID();
        const target = api.current.getSceneElements().find(e => e.id === selection.current[0]);
        const width = kind === 'note' ? 220 : 200;
        const height = kind === 'decision' ? 160 : kind === 'note' ? 160 : 100;
        const x = target ? target.x + target.width + 60 : state.width / state.zoom.value / 2 - state.scrollX - width / 2;
        const y = target ? target.y : state.height / state.zoom.value / 2 - state.scrollY - height / 2;
        const type = kind === 'decision' ? 'diamond' : kind === 'text' ? 'text' : 'rectangle';
        const text = { note: 'New note', shape: 'New shape', text: 'New text', decision: 'Decision' }[kind];
        const skeleton: any = { id, type, x, y, width, height, strokeColor: '#34465d', roughness: 0, fillStyle: 'solid',
            backgroundColor: kind === 'note' ? '#fff0ad' : kind === 'text' ? 'transparent' : '#e8f0ff',
            ...(kind === 'note' ? { customData: { kind: 'note' } } : {}),
            ...(kind === 'text' ? { text, fontFamily: 2, fontSize: 24 } : { label: { text, fontSize: 20, fontFamily: 2 } }),
        };
        await editScene([...api.current.getSceneElements(), ...convertToExcalidrawElements([skeleton], { regenerateIds: false })]);
        await select([id]);
        setTab('inspector');
        setCollapsed(false);
        requestAnimationFrame(() => { const input = document.getElementById('object-label') as HTMLTextAreaElement; input?.focus(); input?.select(); });
        setStatus(`${text} added`);
        return id;
    }
    async function applyFixture() {
        await editScene(buildFixture(api.current.getSceneElements()));
        setStatus('Fixture applied · ⌘Z to undo once');
    }
    async function rename(text = label) {
        if (selection.current.length !== 1) throw new Error('Select one object to rename');
        await editScene(renameElement(api.current.getSceneElements(), selection.current[0], text));
        setStatus('Label updated');
    }
    async function nudge(dx: number, dy: number) {
        const elements = selectedElements().filter(e => !e.containerId);
        await editScene(moveElements(api.current.getSceneElements(), new Map(elements.map(e => [e.id, { x: e.x + dx, y: e.y + dy }]))));
    }
    async function connect() {
        const ids = selection.current;
        const to = ids.length === 2 ? ids[1] : connectTarget;
        if (!ids[0] || !to) throw new Error('Select a source and a connection target');
        await editScene(connectElements(api.current.getSceneElements(), ids[0], to));
        setStatus('Objects connected');
    }
    async function align(mode: 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom') {
        const elements = api.current.getSceneElements().filter(e => selection.current.includes(e.id));
        if (elements.length < 2) throw new Error('Select two or more objects to align');
        const [left, top, right, bottom] = getCommonBounds(elements);
        const positions = new Map<string, { x: number; y: number }>();
        for (const e of elements) {
            const x = mode === 'left' ? left : mode === 'center' ? (left + right - e.width) / 2 : mode === 'right' ? right - e.width : e.x;
            const y = mode === 'top' ? top : mode === 'middle' ? (top + bottom - e.height) / 2 : mode === 'bottom' ? bottom - e.height : e.y;
            for (const child of selectionClosure(api.current.getSceneElements(), [e.id]).filter(item => !item.containerId)) {
                positions.set(child.id, { x: child.x + x - e.x, y: child.y + y - e.y });
            }
        }
        await editScene(moveElements(api.current.getSceneElements(), positions));
    }
    async function group(ungroup = false) {
        const ids = new Set(selectedElements().map(e => e.id));
        const groupId = crypto.randomUUID();
        const groups = new Set(api.current.getSceneElements().filter(e => ids.has(e.id)).flatMap(e => e.groupIds || []));
        await editScene(api.current.getSceneElements().map(e => ids.has(e.id) ? newElementWith(e, { groupIds: ungroup ? e.groupIds.filter(id => !groups.has(id)) : [...e.groupIds, groupId] }) : e));
        setStatus(ungroup ? 'Objects ungrouped' : 'Objects grouped');
    }
    async function section() {
        const chosen = selectedElements();
        if (!chosen.length) throw new Error('Select objects to create a section');
        if (chosen.some(e => e.type === 'frame')) throw new Error('Select objects within a section to create a new section');
        const [x, y, right, bottom] = getCommonBounds(chosen);
        const id = crypto.randomUUID();
        const [frame] = convertToExcalidrawElements([{ type: 'frame', id, name: 'New section', x: x - 40, y: y - 60, width: right - x + 80, height: bottom - y + 100, children: [] }], { regenerateIds: false });
        const ids = new Set(chosen.map(e => e.id));
        await editScene([...api.current.getSceneElements().map(e => ids.has(e.id) ? newElementWith(e, { frameId: id }) : e), frame]);
        await select([id]);
        setStatus('Section created');
    }
    async function undo(redo = false) {
        if (committing.current) return;
        const active = document.activeElement as HTMLElement;
        if (active?.matches('input, textarea, [contenteditable="true"]')) { document.execCommand(redo ? 'redo' : 'undo'); return; }
        await settle();
        if (committing.current) return;
        const canvas = document.querySelector('.canvas .excalidraw') as HTMLElement;
        canvas?.focus({ preventScroll: true });
        (canvas || document).dispatchEvent(new KeyboardEvent('keydown', { key: 'z', code: 'KeyZ', keyCode: 90, which: 90, metaKey: navigator.platform.includes('Mac'), ctrlKey: !navigator.platform.includes('Mac'), shiftKey: redo, bubbles: true, cancelable: true }));
    }
    async function createSnapshot(ids: string[] = selection.current) {
        if (committing.current) throw new Error('Wait for the proposal commit');
        (document.activeElement as HTMLElement)?.blur();
        await settle();
        await syncNow();
        const next = makeSnapshot(getDocument(), ids);
        const published = await window.desktop.publishSnapshot(next);
        generation.current++;
        setGenerating(false);
        setPublished(published || next);
        conversationHistory.current = [];
        setPending(null);
        setTab('assistant');
        setCollapsed(false);
        setStatus('Selection snapshot published');
        return snapshotRef.current;
    }
    async function revokeSnapshot() {
        const current = snapshotRef.current;
        if (!current) return;
        generation.current++;
        await window.desktop.revokeSnapshot(current.id);
        setGenerating(false);
        setPublished(null);
        conversationHistory.current = [];
        setPending(null);
        setStatus('Snapshot access revoked');
    }
    async function previewProposal(value: Proposal) {
        if (applying.current) throw new Error('A proposal is being applied');
        await syncNow();
        const grant = await window.desktop.getSnapshot(value.snapshotId);
        const document = getDocument();
        const proposal = validateProposal(value, grant, document, document.receipts || []);
        const scene = buildProposalScene(document, proposal);
        const next = { proposal, snapshot: grant, scene };
        setPublished(grant);
        setPending(next);
        setTab('assistant');
        setCollapsed(false);
        setError(null);
        setStatus('Proposal ready to review');
        return { proposal, snapshot: grant };
    }
    async function importProposal(filePath?: string) {
        await syncNow();
        const proposal = await window.desktop.importProposal(filePath);
        if (proposal) return previewProposal(proposal);
        return null;
    }
    async function generate() {
        const grant = snapshotRef.current;
        if (!grant) throw new Error('Publish a selection snapshot first');
        if (!prompt.trim()) throw new Error('Enter a request for the selected objects');
        if (grant.baseRevision !== meta.current.revision) throw new Error('The board changed. Refresh the snapshot before generating.');
        const token = ++generation.current;
        setGenerating(true);
        setError(null);
        setStatus('Generating proposal · you can keep editing');
        try {
            await syncNow();
            const request = prompt.trim();
            const proposal = await window.desktop.generate(grant, request, conversationHistory.current);
            if (generation.current === token) {
                conversationHistory.current = [...conversationHistory.current,
                    { role: 'user' as const, content: request.slice(0, 2000) },
                    { role: 'assistant' as const, content: JSON.stringify(proposal).slice(0, 2000) },
                ].slice(-4);
                return await previewProposal(proposal);
            }
        } catch (cause) {
            if (generation.current === token) throw cause;
        } finally { if (generation.current === token) setGenerating(false); }
    }
    async function applyProposal() {
        if (applying.current) throw new Error('A proposal is already being applied');
        const pending = pendingRef.current;
        if (!pending) throw new Error('Preview a proposal first');
        applying.current = true;
        try {
            setStatus('Waiting for editing to finish…');
            const deadline = Date.now() + 30000;
            while (true) {
                const state = api.current.getAppState();
                if (!composing.current && !state.editingTextElement && state.cursorButton !== 'down' && !state.isResizing && !state.isRotating) break;
                if (Date.now() > deadline) throw new Error('Finish the current text edit or drag, then apply again');
                await delay(60);
            }
            if (pendingRef.current !== pending) throw new Error('The pending proposal changed');
            const grant = await window.desktop.getSnapshot(pending.proposal.snapshotId);
            const before = getDocument();
            validateProposal(pending.proposal, grant, before, before.receipts || []);
            // Flush the old revision before freezing. Candidate onChange events must never reach main.
            await syncNow();
            validateProposal(pending.proposal, grant, getDocument(), getDocument().receipts || []);
            committing.current = true;
            (document.activeElement as HTMLElement)?.blur();
            setFrozen(true);
            const candidate = { ...before, elements: pending.scene, revision: crypto.randomUUID() };
            await settle();
            try {
                setStatus('Committing proposal…');
                const result = await window.desktop.commitProposal({ document: candidate, proposal: pending.proposal, snapshotId: grant.id });
                api.current.updateScene({ elements: result.document.elements, captureUpdate: CaptureUpdateAction.IMMEDIATELY });
                await settle();
                meta.current = result.document;
                lastContent.current = contentFingerprint(api.current.getSceneElements(), api.current.getFiles());
                setCurrentRevision(meta.current.revision);
                setScene([...api.current.getSceneElements()]);
                setPending(null);
                setDirty(true);
                setError(null);
                setStatus('Proposal applied · ⌘Z to undo once');
                return result;
            } catch (cause) {
                setStatus('Commit failed · proposal kept for retry');
                throw cause;
            } finally {
                setFrozen(false);
                await settle();
                committing.current = false;
            }
        } finally { applying.current = false; }
    }
    function dismissProposal() {
        if (applying.current) return;
        setPending(null);
        setStatus('Proposal dismissed');
    }
    function updateRecoveries(values: any[]) { recoveryRef.current = values; setRecoveries(values); }
    async function recover(id: string) {
        return documentAction(async () => {
            await syncNow();
            const result = await window.desktop.recover(id);
            if (!result) return null;
            await install(result.document, result.path);
            updateRecoveries(recoveryRef.current.filter(item => item.id !== id));
            setStatus('Recovery restored · save to keep your work');
            return result;
        });
    }
    async function discardRecovery(id: string) {
        await window.desktop.discardRecovery(id);
        updateRecoveries(recoveryRef.current.filter(item => item.id !== id));
        setStatus('Recovery dismissed');
    }
    async function menu(command: string, payload?: any) {
        if (command === 'prepareClose') {
            if (committing.current) return;
            (document.activeElement as HTMLElement)?.blur();
            await settle();
            await syncNow();
            await window.desktop.closeReady(payload.id);
            return;
        }
        if (command === 'error') { report(payload?.message || payload || 'Desktop operation failed', syncNow); return; }
        if (command === 'openDocument') {
            if (applying.current) throw new Error('Wait for the proposal commit before opening a board');
            await install(payload.document, payload.path);
            setStatus('Board opened');
            return;
        }
        if (!ready || committing.current) return;
        const commands: Record<string, () => any> = {
            new: () => { setShowNew(true); }, open: () => open(), save: () => save(), saveAs: () => save(undefined, true),
            export: () => exportPNG(), exportSelection: () => exportPNG(undefined, true), undo: () => undo(), redo: () => undo(true), fit: () => fit(), fitSelection: () => fit(true),
        };
        return commands[command]?.();
    }
    actions.current = { loadPilot, applyFixture, save, open, exportPNG, select, getDocument, createSnapshot, previewProposal, applyProposal, dismissProposal,
        newBoard, saveAs: (filePath?: string) => save(filePath, true), getPending: () => pendingRef.current ? { proposal: pendingRef.current.proposal, snapshot: pendingRef.current.snapshot } : null,
        getRecoveries: () => recoveryRef.current, recover, importProposal, addObject, undo: () => undo(), redo: () => undo(true), menu,
    };
    function initialize(editor: any) {
        if (api.current) return;
        api.current = editor;
        window.desktop.onMenu((command, payload) => perform(() => actions.current.menu(command, payload)));
        if (window.desktop.testMode) {
            const methods = ['loadPilot', 'applyFixture', 'save', 'open', 'exportPNG', 'select', 'getDocument', 'createSnapshot', 'previewProposal', 'applyProposal', 'dismissProposal', 'newBoard', 'saveAs', 'getPending', 'getRecoveries', 'recover', 'importProposal', 'addObject', 'undo', 'redo'];
            window.spike = Object.fromEntries(methods.map(name => [name, (...args: any[]) => actions.current[name](...args)]));
            Object.assign(window.spike, {
                getScene: () => editor.getSceneElements(),
                getAppState: () => { const state = editor.getAppState(); return { zoom: state.zoom, scrollX: state.scrollX, scrollY: state.scrollY, selectedElementIds: state.selectedElementIds }; },
                setView: async (value: number, scrollX: number, scrollY: number) => { editor.updateScene({ appState: { zoom: { value }, scrollX, scrollY }, captureUpdate: CaptureUpdateAction.NEVER }); await settle(); },
                isReady: () => !loading.current,
                getInteractionState: () => {
                    const state = editor.getAppState();
                    return { viewMode: state.viewModeEnabled, dragging: state.selectedElementsAreBeingDragged, cursorButton: state.cursorButton,
                        textEditing: !!state.editingTextElement, resizing: !!state.resizingElement, newElement: !!state.newElement, selectionBox: !!state.selectionElement };
                },
            });
        }
        perform(async () => {
            const result = await window.desktop.ready();
            updateRecoveries(result?.recoveries || []);
            if (result?.document) await install(result.document, result.path);
            else {
                const document = await window.desktop.newBoard(meta.current);
                if (document) await install(document, null);
            }
            setReady(true);
            setError(null);
            setStatus('Ready · local workspace');
        });
    }
    function onChange(elements: readonly any[], state: any, files: any) {
        if (loading.current || committing.current) return;
        const next = contentFingerprint(elements, files);
        if (next !== lastContent.current) {
            lastContent.current = next;
            bumpRevision();
            setScene([...elements]);
            const selectedElement = elements.find(e => e.id === selection.current[0]);
            if (selection.current.length === 1 && selectedElement) setLabel(editableLabel(selectedElement, elements));
            setStatus('Edited');
            scheduleSync();
        }
        const nextSelected = semanticElements(elements).filter(e => {
            if (!state.selectedElementIds[e.id]) return false;
            let parent = elements.find(candidate => candidate.id === e.frameId);
            const visited = new Set<string>();
            while (parent && !visited.has(parent.id)) {
                if (state.selectedElementIds[parent.id]) return false;
                visited.add(parent.id);
                parent = elements.find(candidate => candidate.id === parent.frameId);
            }
            return true;
        }).map(e => e.id);
        if (nextSelected.join('\0') !== selection.current.join('\0')) {
            selection.current = nextSelected;
            setSelected(nextSelected);
            setLabel(nextSelected.length === 1 ? editableLabel(elements.find(e => e.id === nextSelected[0]), elements) : '');
        }
        const view = JSON.stringify([state.zoom, state.scrollX, state.scrollY, state.viewBackgroundColor]);
        if (view !== lastView.current) { lastView.current = view; scheduleSync(); setZoom(Math.round(state.zoom.value * 100)); }
    }
    function outlineKey(event: React.KeyboardEvent, element: any) {
        if (event.nativeEvent.isComposing || event.altKey || event.metaKey || event.ctrlKey) return;
        const steps: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
        if (steps[event.key]) {
            event.preventDefault(); event.stopPropagation();
            const [dx, dy] = steps[event.key];
            perform(async () => { if (!selection.current.includes(element.id)) await select([element.id]); await nudge(dx * (event.shiftKey ? 10 : 1), dy * (event.shiftKey ? 10 : 1)); });
        } else if (event.key === 'F2' || event.key === 'Enter') {
            event.preventDefault(); event.stopPropagation();
            perform(async () => { await select([element.id]); setTab('inspector'); requestAnimationFrame(() => document.getElementById('object-label')?.focus()); });
        } else if (event.key.toLowerCase() === 'c') { event.preventDefault(); event.stopPropagation(); perform(connect); }
    }

    const objects = semanticElements(scene);
    const connectable = objects.filter(e => !['frame', 'arrow', 'line', 'freedraw', 'image'].includes(e.type));
    const disabled = !ready || frozen || working;
    const stale = !!snapshot && snapshot.baseRevision !== currentRevision;
    const selectedObject = selected.length === 1 ? scene.find(e => e.id === selected[0]) : null;
    return <main onKeyDownCapture={event => {
        if (!event.nativeEvent.isTrusted) return;
        const command = shortcutCommand({ key: event.key, command: navigator.platform.includes('Mac') ? event.metaKey : event.ctrlKey, shift: event.shiftKey, alt: event.altKey, composing: event.nativeEvent.isComposing });
        if (!command) return;
        event.preventDefault(); event.stopPropagation();
        perform(() => menu(command));
    }} inert={frozen} className={frozen ? 'editor is-committing' : 'editor'} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}>
        <header className="app-header">
            <div className="brand-mark" aria-hidden="true">◈</div>
            <div className="document-heading">
                <input className="board-title" aria-label="Board title" value={title} maxLength={200} disabled={disabled} onChange={event => {
                    setTitle(event.target.value); meta.current = { ...meta.current, title: event.target.value || 'Untitled board' }; bumpRevision(); setStatus('Edited'); scheduleSync();
                }} onBlur={() => setTitle(meta.current.title)} onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur(); }} />
                <div className="document-meta"><span className={dirty ? 'dirty-dot' : 'saved-dot'} aria-hidden="true" /> <span>{dirty ? 'Unsaved changes' : path ? 'Saved' : 'New board'}</span><span className="path" title={path || 'Local board'}>{path ? path.split('/').pop() : 'Local workspace'}</span></div>
            </div>
            <nav className="board-actions" aria-label="Board actions">
                <button disabled={disabled} onClick={() => setShowNew(!showNew)} aria-expanded={showNew}>New</button>
                <button disabled={disabled} onClick={() => perform(() => open())}>Open</button>
                <button className="primary" disabled={disabled} onClick={() => perform(() => save())}>Save</button>
                <button disabled={disabled} onClick={() => perform(() => save(undefined, true))}>Save As…</button>
                <details className="action-menu"><summary aria-label="Export options">Export</summary><div className="menu-items"><button disabled={disabled || !objects.length} onClick={() => perform(() => exportPNG())}>Board PNG</button><button disabled={disabled || !selected.length} onClick={() => perform(() => exportPNG(undefined, true))}>Selection PNG</button></div></details>
                <details className="action-menu"><summary aria-label="View options">View</summary><div className="menu-items"><button disabled={disabled} onClick={() => fit()}>Fit board</button><button disabled={disabled || !selected.length} onClick={() => fit(true)}>Fit selection</button><button disabled={disabled} onClick={() => undo()}>Undo</button><button disabled={disabled} onClick={() => undo(true)}>Redo</button></div></details>
                {window.desktop.testMode && <><button disabled={disabled} onClick={() => perform(loadPilot)}>Pilot flow</button><button disabled={disabled} onClick={() => perform(applyFixture)}>Apply fixture</button></>}
            </nav>
        </header>
        {showNew && <section className="starter-picker" aria-label="Starter boards"><div><h2>Start a board</h2><p>Choose a starting point.</p></div>{templates.map(template => <button key={template.id} disabled={disabled} onClick={() => perform(() => newBoard(template.id))}><strong>{template.title}</strong><span>{template.description}</span></button>)}<button aria-label="Close starter boards" onClick={() => setShowNew(false)}>×</button></section>}
        {error && <div className="error-banner" role="alert"><span>{error}</span><button disabled={frozen || working} onClick={() => perform(lastRetry.current || syncNow)}>Retry</button><button disabled={disabled} onClick={() => perform(() => save(undefined, true))}>Save As…</button><button aria-label="Dismiss error" onClick={() => setError(null)}>×</button></div>}
        {!!recoveries.length && <section className="recovery-banner" aria-label="Recoverable boards"><h2>Recovered work is available</h2>{recoveries.map(item => <div className="recovery-row" key={item.id}><span><strong>{item.document?.title || item.title || 'Untitled board'}</strong><small>{item.updatedAt ? new Date(item.updatedAt).toLocaleString() : 'Local checkpoint'}</small></span><button disabled={disabled} onClick={() => perform(() => recover(item.id))}>Recover</button><button disabled={disabled} onClick={() => updateRecoveries(recoveryRef.current.filter(value => value.id !== item.id))}>Keep for later</button><button disabled={disabled} onClick={() => perform(() => discardRecovery(item.id))}>Dismiss</button></div>)}</section>}
        <div className="workspace">
            <section aria-label="Drawing canvas" className="canvas" onPointerDownCapture={event => {
                const target = event.target as HTMLElement;
                if (target.closest('button, input, textarea, select, summary, a, [contenteditable="true"], [role="button"]')) return;
                (target.closest('.excalidraw') as HTMLElement)?.focus({ preventScroll: true });
            }}>
                <Excalidraw excalidrawAPI={initialize} initialData={{ appState: { currentItemFontFamily: 2, gridSize: 20, viewBackgroundColor: '#fbfcfe' } }} onChange={onChange} viewModeEnabled={false} handleKeyboardGlobally={false}
                    UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false, export: false, saveAsImage: false } }} />
                {!scene.length && ready && <div className="empty-board"><span>YOUR NEXT IDEA STARTS HERE</span><h1>A little space to think.</h1><p>Draw anywhere, or start with a board.</p><div><button disabled={disabled} onClick={() => perform(() => newBoard('process'))}>Process Flow</button><button disabled={disabled} onClick={() => perform(() => newBoard('brainstorm'))}>Brainstorm</button></div></div>}
                {frozen && <div className="commit-shield" role="status" tabIndex={0}>Saving proposal checkpoint…</div>}
            </section>
            <aside className={collapsed ? 'sidebar collapsed' : 'sidebar'} aria-label="Board sidebar">
                <div className="sidebar-heading"><button className="collapse-button" aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}>{collapsed ? '‹' : '›'}</button>{!collapsed && <span>WORKSPACE</span>}</div>
                <div className="sidebar-tabs" role="tablist" aria-label="Sidebar panels">{(['outline', 'inspector', 'assistant'] as Tab[]).map(name => <button key={name} id={`tab-${name}`} role="tab" aria-selected={tab === name && !collapsed} aria-controls={`panel-${name}`} title={name} onClick={() => { setTab(name); setCollapsed(false); }}>{collapsed ? { outline: '☷', inspector: '⚙', assistant: '✧' }[name] : name[0].toUpperCase() + name.slice(1)}</button>)}</div>
                {!collapsed && <div className="sidebar-body" role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
                    {tab === 'outline' && <><div className="panel-heading"><h2>Board outline</h2><span>{objects.length} objects</span></div><div className="semantic-add" role="group" aria-label="Add objects">{(['note', 'shape', 'text', 'decision'] as const).map(kind => <button key={kind} disabled={disabled} onClick={() => perform(() => addObject(kind))}>Add {kind}</button>)}</div><p className="hint">Click to select. ⇧ click adds to selection. Arrow keys nudge, ⇧ nudges 10. Enter renames. C connects two selected shapes.</p>
                        {!objects.length ? <div className="panel-empty">Your objects will appear here as you draw.</div> : <ul className="outline-list" aria-label="Board objects">{objects.map(element => <li key={element.id}><button className={`${selected.includes(element.id) ? 'selected' : ''} ${element.frameId ? 'nested' : ''}`} disabled={disabled} aria-pressed={selected.includes(element.id)} onKeyDown={event => outlineKey(event, element)} onClick={event => perform(() => select(event.shiftKey ? selected.includes(element.id) ? selected.filter(id => id !== element.id) : [...selected, element.id] : [element.id]))}><span className="object-icon" aria-hidden="true">{({ frame: '▣', arrow: '↗', text: 'T', diamond: '◇', ellipse: '○' } as any)[element.type] || '□'}</span><span className="object-name">{elementLabel(element, scene).replace(/\n/g, ' ')}</span><span className="object-type">{element.customData?.kind || element.type}</span></button></li>)}</ul>}
                    </>}
                    {tab === 'inspector' && <><div className="panel-heading"><h2>Inspector</h2><span>{selected.length} selected</span></div>{!selected.length ? <div className="panel-empty">Select an object on the canvas or in the outline.</div> : <fieldset disabled={disabled} className="inspector-fields"><label htmlFor="object-label">{selectedObject?.type === 'frame' ? 'Section name' : 'Label'}</label><form onSubmit={event => { event.preventDefault(); perform(() => rename()); }}><textarea id="object-label" value={label} disabled={selected.length !== 1} onChange={event => setLabel(event.target.value)} rows={3} /><button type="submit" disabled={selected.length !== 1}>Update label</button></form>
                        <h3>Position</h3><div className="nudge-controls"><button aria-label="Nudge left" onClick={() => perform(() => nudge(-10, 0))}>←</button><button aria-label="Nudge up" onClick={() => perform(() => nudge(0, -10))}>↑</button><button aria-label="Nudge down" onClick={() => perform(() => nudge(0, 10))}>↓</button><button aria-label="Nudge right" onClick={() => perform(() => nudge(10, 0))}>→</button></div><p className="hint">Moves the selection 10 canvas units.</p>
                        <h3>Connections</h3><label htmlFor="connect-target">Connect {selected.length === 2 ? 'selected objects' : 'to'}</label>{selected.length !== 2 && <select id="connect-target" value={connectTarget} onChange={event => setConnectTarget(event.target.value)}><option value="">Choose an object…</option>{connectable.filter(e => !selected.includes(e.id)).map(e => <option key={e.id} value={e.id}>{elementLabel(e, scene)}</option>)}</select>}<button disabled={selected.length !== 2 && !(selected.length === 1 && connectTarget)} onClick={() => perform(connect)}>Connect →</button>
                        <h3>Alignment</h3><div className="alignment-grid">{(['left', 'center', 'right', 'top', 'middle', 'bottom'] as const).map(mode => <button key={mode} disabled={selected.length < 2} onClick={() => perform(() => align(mode))}>{mode[0].toUpperCase() + mode.slice(1)}</button>)}</div>
                        <h3>Organization</h3><div className="button-row"><button disabled={selected.length < 2} onClick={() => perform(() => group())}>Group</button><button onClick={() => perform(() => group(true))}>Ungroup</button></div><button onClick={() => perform(section)}>Create section from selection</button><button onClick={() => fit(true)}>Fit selection</button>
                    </fieldset>}</>}
                    {tab === 'assistant' && <><div className="panel-heading"><h2>Assistant</h2><span>Selection scoped</span></div><p className="hint">Publish selected objects to grant access to a fixed snapshot. Review each proposal before applying it.</p>
                        <div className="snapshot-card"><strong>{snapshot ? `${snapshot.scopeIds.length} shared objects` : 'Choose what to share'}</strong><p>{snapshot ? stale ? 'Board changed. Refresh to share the current revision.' : 'Snapshot matches the current board revision.' : 'Select shapes or a section, then publish a snapshot.'}</p>{snapshot && <code title={snapshot.id}>{snapshot.id.slice(0, 8)} · {new Date(snapshot.createdAt).toLocaleTimeString()}</code>}<div className="button-row"><button disabled={disabled || !selected.length || generating} onClick={() => perform(() => createSnapshot())}>{snapshot ? 'Refresh snapshot' : 'Publish selection'}</button>{snapshot && <button disabled={disabled} onClick={() => perform(revokeSnapshot)}>Revoke</button>}</div>{snapshot && <button disabled={disabled} onClick={() => perform(() => window.desktop.exportSnapshot(snapshot))}>Export snapshot JSON…</button>}</div>
                        <label htmlFor="assistant-prompt">Request a change</label><textarea id="assistant-prompt" maxLength={4000} rows={4} value={prompt} onChange={event => setPrompt(event.target.value)} placeholder="Add a review step and connect it to the decision…" disabled={frozen} /><div className="button-row"><button className="primary" disabled={disabled || generating || !snapshot || stale || !prompt.trim()} onClick={() => perform(generate)}>Generate proposal</button>{generating && <button onClick={() => perform(cancelGeneration)}>Cancel</button>}</div>{generating && <p className="hint" role="status">Generating… You can keep editing the board.</p>}
                        <button disabled={disabled || generating} onClick={() => perform(() => importProposal())}>Import proposal JSON…</button>
                        {pending && <section className="pending-proposal" aria-label="Pending proposal"><div className="panel-heading"><h3>Review proposal</h3><span>{pending.proposal.operations.length} changes</span></div>{!previewExpanded && <ProposalPreview pending={pending} board={getDocument()} />}<button onClick={() => setPreviewExpanded(true)}>Expand preview</button><p className="preview-legend"><span>● Additions</span><span>● Edits</span></p><ol className="operation-list">{pending.proposal.operations.map((operation: any, index) => <li key={index}><strong>{operation.type}</strong> {operation.text || operation.label || operation.ref || operation.id}{operation.type === 'move' && ` → (${operation.x}, ${operation.y})`}{operation.type === 'connect' && ` · ${operation.from} → ${operation.to}`}</li>)}</ol>{pending.proposal.baseRevision !== currentRevision && <p className="stale-warning">The board changed. Publish a fresh snapshot and request another proposal.</p>}<div className="button-row"><button className="primary" disabled={disabled || pending.proposal.baseRevision !== currentRevision} onClick={() => perform(applyProposal)}>Apply proposal</button><button disabled={frozen} onClick={dismissProposal}>Dismiss</button></div></section>}
                    </>}
                </div>}
            </aside>
        </div>
        <dialog ref={previewDialog} className="preview-dialog" aria-label="Proposal changes" onCancel={event => { event.preventDefault(); if (!committing.current) setPreviewExpanded(false); }}>
            <div className="panel-heading"><h2>Proposal changes</h2><button disabled={frozen} onClick={() => setPreviewExpanded(false)}>Close preview</button></div>
            {pending && previewExpanded && <ProposalPreview pending={pending} board={getDocument()} />}
            <p className="hint">Green marks additions. Amber marks edits. Pan or pinch to inspect the affected area, then close this preview to apply or dismiss.</p>
        </dialog>
        <footer className="status-bar"><span role="status" aria-live="polite">{status}</span><span className="canvas-help">Space-drag to pan · ⌘Z undo · ⇧⌘Z redo</span><button disabled={disabled} onClick={() => fit()} title="Fit board">{zoom}% · Fit board</button></footer>
    </main>;
}
createRoot(document.getElementById('root')!).render(<App />);

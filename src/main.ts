import { app, BrowserWindow, dialog, ipcMain, Menu, session } from 'electron';
import { promises as fs } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DocumentStore, atomicWrite, normalizeBoard, contentFingerprint } from './storage';
import { createSnapshot, validateProposal, MAX_PROPOSAL_BYTES } from './proposals';
import { shortcutCommand } from './shortcuts';
import { LocalAssistant } from './ollama';
import { validateProposalCandidate } from './proposal-commit';

const testMode = process.env.VISUAL_WORKSPACE_TEST === '1';
if (testMode) app.setPath('userData', process.env.VISUAL_WORKSPACE_DATA || path.join(app.getPath('temp'), `visual-workspace-test-${process.pid}`));
let window: BrowserWindow | null = null;
let rendererReady = false;
let closeAllowed = false;
let closeRequest: { id: string; resolve: () => void } | null = null;
let documentOperation = false;
let pendingFinder: string[] = [];
let grants: Record<string, { snapshot: any; active: boolean; fingerprint?: string }> = Object.create(null);
let grantQueue: Promise<any> = Promise.resolve();
const store = new DocumentStore(path.join(app.getPath('userData'), 'recovery'));
const assistant = new LocalAssistant();
const grantsPath = path.join(app.getPath('userData'), 'grants.json');
const boardFilters = [{ name: 'Visual Board', extensions: ['visualboard'] }];

async function flushRenderer() {
    if (!rendererReady || !window || window.webContents.isDestroyed()) return;
    const id = randomUUID();
    await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => { closeRequest = null; reject(new Error('Editor did not respond. Finish editing, then try closing again.')); }, 5000);
        closeRequest = { id, resolve: () => { clearTimeout(timeout); closeRequest = null; resolve(); } };
        window.webContents.send('board:menu', 'prepareClose', { id });
    });
}
async function serialDocument<T>(work: () => Promise<T>) {
    if (documentOperation) throw new Error('Another document operation is in progress');
    documentOperation = true;
    try { return await work(); } finally { documentOperation = false; if (pendingFinder.length && rendererReady) setTimeout(() => void drainFinder(), 0); }
}
async function persistGrants() {
    const text = JSON.stringify(grants);
    grantQueue = grantQueue.catch(() => {}).then(async () => {
        await fs.mkdir(path.dirname(grantsPath), { recursive: true, mode: 0o700 });
        await atomicWrite(grantsPath, text);
    });
    await grantQueue;
}
function snapshotGrant(id: string) {
    const grant = grants[id];
    if (!grant?.active || grant.snapshot.boardId !== store.document?.boardId) throw new Error('Selection share was revoked or belongs to another board');
    return grant.snapshot;
}
function validateAuthorizedProposal(value: any, snapshot: any, document: any) {
    if (grants[snapshot.id]?.fingerprint && grants[snapshot.id].fingerprint !== contentFingerprint(document)) throw new Error('Board content changed. Refresh the share.');
    const actual = createSnapshot(document, snapshot.scopeIds);
    if (contentFingerprint({ boardId: document.boardId, title: '', elements: actual.elements }) !== contentFingerprint({ boardId: document.boardId, title: '', elements: snapshot.elements })) throw new Error('Shared selection content changed. Refresh the share.');
    return validateProposal(value, snapshot, document, document.receipts || []);
}
async function saveDocument(document: any, requestedPath?: string, saveAs = false) {
    const destination = testMode && requestedPath ? requestedPath : !saveAs && store.filePath || (await dialog.showSaveDialog(window, { defaultPath: `${document.title || 'Untitled'}.visualboard`, filters: boardFilters })).filePath;
    if (!destination) return null;
    return store.save(document, destination, saveAs);
}
async function confirmDiscard() {
    if (!store.dirty) return true;
    if (testMode) {
        const action = process.env.VISUAL_WORKSPACE_DIRTY || 'discard';
        if (action === 'cancel') return false;
        if (action === 'save') return !!await saveDocument(store.document);
        return true;
    }
    const choice = await dialog.showMessageBox(window, { type: 'warning', message: `Save changes to “${store.document.title}”?`, detail: 'Your latest edits also have local recovery checkpoints.', buttons: ['Save', 'Cancel', 'Discard Changes'], defaultId: 0, cancelId: 1 });
    if (choice.response === 1) return false;
    if (choice.response === 0) return !!await saveDocument(store.document);
    return true;
}
async function openDocument(source?: string, focusDuplicate = false) {
    const selected = testMode && source ? source : source || (await dialog.showOpenDialog(window, { properties: ['openFile'], filters: boardFilters })).filePaths[0];
    if (!selected) return null;
    if (focusDuplicate && path.resolve(selected) === store.filePath) { window?.focus(); return null; }
    // Validate before asking to discard the current board or changing its state.
    const stat = await fs.stat(selected);
    if (stat.size > 50 * 1024 * 1024) throw new Error('Board exceeds 50 MB');
    normalizeBoard(JSON.parse(await fs.readFile(selected, 'utf8')));
    await flushRenderer();
    if (!await confirmDiscard()) return null;
    await store.checkpoint();
    return store.open(selected);
}
async function drainFinder() {
    if (!rendererReady || documentOperation) return;
    while (pendingFinder.length) {
        const file = pendingFinder.shift();
        try {
            const result = await serialDocument(() => openDocument(file, true));
            if (result) window?.webContents.send('board:menu', 'openDocument', result);
        } catch (error: any) { window?.webContents.send('board:menu', 'error', error.message); }
    }
}
app.on('open-file', (event, file) => { event.preventDefault(); pendingFinder.push(file); window?.focus(); void drainFinder(); });
if (!app.requestSingleInstanceLock()) app.quit();
else {
    app.on('second-instance', (_event, argv) => {
        const file = argv.find(arg => arg.toLowerCase().endsWith('.visualboard'));
        if (file) pendingFinder.push(file);
        window?.show(); window?.focus(); void drainFinder();
    });
    app.whenReady().then(async () => {
        try { grants = JSON.parse(await fs.readFile(grantsPath, 'utf8')); } catch { /* Leave malformed grant sources untouched. */ }
        session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
            const url = new URL(details.url);
            const assetRoot = path.resolve(app.getAppPath(), '.webpack', 'renderer') + path.sep;
            const packagedAsset = url.protocol === 'file:' && path.resolve(fileURLToPath(url)).startsWith(assetRoot);
            const allowed = packagedAsset || ['data:', 'blob:', 'devtools:'].includes(url.protocol) || (!app.isPackaged && ['127.0.0.1', 'localhost'].includes(url.hostname));
            callback({ cancel: !allowed });
        });
        session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
        createWindow();
        const launchFile = process.argv.find(arg => arg.toLowerCase().endsWith('.visualboard'));
        if (launchFile) pendingFinder.push(launchFile);
    });
}
function createWindow() {
    closeAllowed = false; rendererReady = false;
    window = new BrowserWindow({ width: 1440, height: 950, title: 'Visual Workspace', titleBarStyle: 'default', webPreferences: {
        preload: MAIN_WINDOW_PRELOAD_WEBPACK_ENTRY, sandbox: true, contextIsolation: true, nodeIntegration: false,
        additionalArguments: testMode ? ['--spike-test'] : []
    } });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('before-input-event', (event, input) => {
        const commandKey = process.platform === 'darwin' ? input.meta : input.control;
        if (input.type !== 'keyDown') return;
        const command = shortcutCommand({ key: input.key, command: commandKey, shift: input.shift, alt: input.alt, composing: input.isComposing });
        if (command) {
            // One route for keyboard shortcuts and native menu commands, preserving focused text undo.
            event.preventDefault();
            window?.webContents.send('board:menu', command);
        }
    });
    window.webContents.on('will-navigate', event => event.preventDefault());
    window.webContents.on('will-frame-navigate', event => event.preventDefault());
    window.loadURL(MAIN_WINDOW_WEBPACK_ENTRY);
    window.on('close', event => {
        if (closeAllowed) return;
        event.preventDefault();
        void serialDocument(async () => {
            await flushRenderer();
            if (!await confirmDiscard()) return;
            await store.flush(); await grantQueue;
            assistant.cancel(); closeAllowed = true; window?.close();
        }).catch((error: any) => window?.webContents.send('board:menu', 'error', error.message));
    });
    window.on('closed', () => { window = null; rendererReady = false; store.document = null; store.filePath = null; store.savedFingerprint = null; });
    const send = (command: string) => () => window?.webContents.send('board:menu', command);
    Menu.setApplicationMenu(Menu.buildFromTemplate([
        { role: 'appMenu' },
        { label: 'File', submenu: [
            { label: 'New Board', accelerator: 'CmdOrCtrl+N', click: send('new') },
            { label: 'Open…', accelerator: 'CmdOrCtrl+O', click: send('open') },
            { label: 'Save', accelerator: 'CmdOrCtrl+S', click: send('save') },
            { label: 'Save As…', accelerator: 'CmdOrCtrl+Shift+S', click: send('saveAs') },
            { type: 'separator' }, { label: 'Export Board PNG…', click: send('export') },
            { label: 'Export Selection PNG…', click: send('exportSelection') }, { type: 'separator' }, { role: 'close' }
        ] },
        { label: 'Edit', submenu: [
            { label: 'Undo', accelerator: 'CmdOrCtrl+Z', click: send('undo') },
            { label: 'Redo', accelerator: 'CmdOrCtrl+Shift+Z', click: send('redo') },
            { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }
        ] },
        { label: 'View', submenu: [{ label: 'Fit Board', accelerator: 'CmdOrCtrl+1', click: send('fit') }, { label: 'Fit Selection', accelerator: 'CmdOrCtrl+2', click: send('fitSelection') }, { role: 'togglefullscreen' }, ...(testMode ? [{ role: 'toggleDevTools' as const }] : [])] }
    ]));
    store.onError = error => window?.webContents.send('board:menu', 'error', `Recovery checkpoint failed. ${error.message}`);
}
function handle(channel: string, callback: (...args: any[]) => any) {
    ipcMain.handle(channel, async (event, ...args) => {
        if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw new Error('Unauthorized IPC');
        return callback(...args);
    });
}
handle('board:ready', async () => {
    rendererReady = true;
    const result = { document: store.document, path: store.filePath, recoveries: await store.recoveries() };
    setTimeout(() => void drainFinder(), 100);
    return result;
});
handle('board:sync', document => {
    const status = store.sync(document);
    window?.setTitle(`${document.title || 'Untitled'}${status.dirty ? ' — Edited' : ''} · Visual Workspace`);
    if (store.filePath) window?.setRepresentedFilename(store.filePath);
    window?.setDocumentEdited(status.dirty);
    return status;
});
handle('board:closeReady', id => { if (closeRequest?.id === id) closeRequest.resolve(); });
handle('board:confirmDiscard', confirmDiscard);
handle('board:new', document => serialDocument(async () => {
    if (!await confirmDiscard()) return null;
    assistant.cancel();
    return store.newBoard(document);
}));
handle('board:save', (document, requestedPath, saveAs) => serialDocument(() => saveDocument(document, requestedPath, saveAs === true)));
handle('board:open', source => serialDocument(() => openDocument(testMode ? source : undefined)));
handle('board:recover', id => serialDocument(async () => { if (!await confirmDiscard()) return null; return store.recover(id); }));
handle('board:discardRecovery', id => store.discardRecovery(id));
handle('board:png', async (bytes, requestedPath) => {
    if (!Array.isArray(bytes) || bytes.length > 50 * 1024 * 1024 || !bytes.every(n => Number.isInteger(n) && n >= 0 && n <= 255)) throw new Error('Invalid PNG bytes');
    const buffer = Buffer.from(bytes);
    if (buffer.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error('Invalid PNG');
    const destination = testMode && requestedPath ? requestedPath : (await dialog.showSaveDialog(window, { filters: [{ name: 'PNG', extensions: ['png'] }] })).filePath;
    if (!destination) return null;
    await atomicWrite(destination, buffer);
    return { path: destination };
});
handle('assistant:publish', async snapshot => {
    if (documentOperation) throw new Error('Wait for the document operation to finish');
    if (!store.document || snapshot.baseRevision !== store.document.revision || snapshot.boardId !== store.document.boardId || typeof snapshot.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(snapshot.id)) throw new Error('Selection snapshot is stale');
    const canonical = { ...createSnapshot(store.document, snapshot.scopeIds), id: snapshot.id, createdAt: snapshot.createdAt };
    for (const [id, grant] of Object.entries(grants)) if (grant.snapshot.boardId === canonical.boardId) delete grants[id];
    grants[canonical.id] = { snapshot: canonical, active: true, fingerprint: contentFingerprint(store.document) };
    assistant.cancel(); await persistGrants();
    return canonical;
});
handle('assistant:snapshot', id => snapshotGrant(id));
handle('assistant:revoke', async id => { if (documentOperation) throw new Error('Wait for the document operation to finish'); if (grants[id]) grants[id].active = false; assistant.cancel(); await persistGrants(); });
handle('assistant:export', async (snapshot, requestedPath) => {
    const grant = snapshotGrant(snapshot.id);
    const destination = testMode && requestedPath ? requestedPath : (await dialog.showSaveDialog(window, { defaultPath: 'selection.snapshot.json', filters: [{ name: 'JSON snapshot', extensions: ['json'] }] })).filePath;
    if (!destination) return null;
    await atomicWrite(destination, JSON.stringify(grant, null, 2));
    return { path: destination };
});
handle('assistant:import', async requestedPath => {
    const source = testMode && requestedPath ? requestedPath : (await dialog.showOpenDialog(window, { properties: ['openFile'], filters: [{ name: 'Proposal JSON', extensions: ['json'] }] })).filePaths[0];
    if (!source) return null;
    if ((await fs.stat(source)).size > MAX_PROPOSAL_BYTES) throw new Error('Proposal exceeds 256 KiB');
    const value = JSON.parse(await fs.readFile(source, 'utf8'));
    return validateAuthorizedProposal(value, snapshotGrant(value.snapshotId), store.document);
});
handle('assistant:generate', async (snapshot, prompt, history) => {
    const grant = snapshotGrant(snapshot.id);
    if (grant.baseRevision !== store.document?.revision) throw new Error('Selection snapshot is stale. Refresh the share.');
    const { proposal } = await assistant.generate(grant, prompt, structuredClone(store.document), history);
    validateAuthorizedProposal(proposal, snapshotGrant(snapshot.id), store.document);
    return proposal;
});
handle('assistant:cancel', () => assistant.cancel());
handle('assistant:commit', async ({ document, proposal, snapshotId }) => serialDocument(async () => {
    const candidate = normalizeBoard(document);
    return store.commit(candidate, proposal.id, current => {
        const snapshot = snapshotGrant(snapshotId);
        validateAuthorizedProposal(proposal, snapshot, current);
        validateProposalCandidate(current, candidate, proposal, snapshot);
        if (contentFingerprint(current) === contentFingerprint(candidate)) throw new Error('Proposal makes no content changes. Dismiss it or request a different edit.');
    });
}));
app.on('activate', () => { if (app.isReady() && !window) createWindow(); else window?.show(); });
app.on('window-all-closed', () => { if (testMode || process.platform !== 'darwin') app.quit(); });

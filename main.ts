import { app, BrowserWindow, dialog, ipcMain, Menu, session } from 'electron';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { validateBoard as validate } from './document';
let window: BrowserWindow;
let currentPath: string | undefined;
let namedBoardId: string | undefined;
const testMode = process.env.VISUAL_WORKSPACE_TEST === '1';
let saveQueue: Promise<unknown> = Promise.resolve();
async function atomicWrite(destination: string, data: string | Buffer) {
    const temporary = `${destination}.${randomUUID()}.tmp`;
    const handle = await fs.open(temporary, 'wx', 0o600);
    try {
        await handle.writeFile(data);
        await handle.sync();
    }
    finally {
        await handle.close();
    }
    try {
        await fs.rename(temporary, destination);
    }
    catch (error) {
        await fs.unlink(temporary).catch(() => { });
        throw error;
    }
}
function checkSender(event: Electron.IpcMainInvokeEvent) {
    if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame)
        throw new Error('Unauthorized IPC');
}
app.whenReady().then(() => {
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
        const url = new URL(details.url);
        const allowed = ['file:', 'data:', 'blob:', 'devtools:'].includes(url.protocol) || (!app.isPackaged && ['127.0.0.1', 'localhost'].includes(url.hostname));
        callback({ cancel: !allowed });
    });
    session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
    window = new BrowserWindow({ width: 1440, height: 950, title: 'Visual Workspace', webPreferences: {
            preload: MAIN_WINDOW_PRELOAD_WEBPACK_ENTRY, sandbox: true, contextIsolation: true, nodeIntegration: false,
            additionalArguments: testMode ? ['--spike-test'] : []
        } });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    window.loadURL(MAIN_WINDOW_WEBPACK_ENTRY);
    Menu.setApplicationMenu(Menu.buildFromTemplate([
        { role: 'appMenu' },
        { label: 'File', submenu: [
                { label: 'Open…', accelerator: 'CmdOrCtrl+O', click: () => window.webContents.send('board:menu', 'open') },
                { label: 'Save…', accelerator: 'CmdOrCtrl+S', click: () => window.webContents.send('board:menu', 'save') },
                { label: 'Export PNG…', click: () => window.webContents.send('board:menu', 'export') }
            ] }, { role: 'editMenu' }, { role: 'viewMenu' }
    ]));
});
ipcMain.handle('board:save', async (event, document, requestedPath) => {
    checkSender(event);
    validate(document);
    const destination = testMode && typeof requestedPath === 'string' ? requestedPath : (namedBoardId === document.boardId ? currentPath : undefined) || (await dialog.showSaveDialog(window, { filters: [{ name: 'Visual Board', extensions: ['visualboard'] }] })).filePath;
    if (!destination)
        return null;
    const snapshot = JSON.stringify(document);
    const operation = saveQueue.catch(() => { }).then(() => atomicWrite(destination, snapshot));
    saveQueue = operation;
    await operation;
    currentPath = destination;
    namedBoardId = document.boardId;
    return { path: destination };
});
ipcMain.handle('board:open', async (event, requestedPath) => {
    checkSender(event);
    const source = testMode && typeof requestedPath === 'string' ? requestedPath : (await dialog.showOpenDialog(window, { properties: ['openFile'], filters: [{ name: 'Visual Board', extensions: ['visualboard'] }] })).filePaths[0];
    if (!source)
        return null;
    const stat = await fs.stat(source);
    if (stat.size > 50 * 1024 * 1024)
        throw new Error('Board exceeds 50 MB');
    const document = validate(JSON.parse(await fs.readFile(source, 'utf8')));
    currentPath = source;
    namedBoardId = document.boardId;
    return { document, path: source };
});
ipcMain.handle('board:png', async (event, bytes, requestedPath) => {
    checkSender(event);
    if (!Array.isArray(bytes) || bytes.length > 50 * 1024 * 1024 || !bytes.every(n => Number.isInteger(n) && n >= 0 && n <= 255))
        throw new Error('Invalid PNG bytes');
    const buffer = Buffer.from(bytes);
    if (buffer.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a')
        throw new Error('Invalid PNG');
    const destination = testMode && typeof requestedPath === 'string' ? requestedPath : (await dialog.showSaveDialog(window, { filters: [{ name: 'PNG', extensions: ['png'] }] })).filePath;
    if (!destination)
        return null;
    await atomicWrite(destination, buffer);
    return { path: destination };
});
app.on('window-all-closed', () => app.quit());

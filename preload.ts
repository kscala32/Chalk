import { contextBridge, ipcRenderer } from 'electron';
contextBridge.exposeInMainWorld('desktop', {
    testMode: process.argv.includes('--spike-test'),
    save: (document: unknown, path?: string) => ipcRenderer.invoke('board:save', document, path),
    open: (path?: string) => ipcRenderer.invoke('board:open', path),
    exportPNG: (bytes: number[], path?: string) => ipcRenderer.invoke('board:png', bytes, path),
    onMenu: (callback: (command: string) => void) => {
        const listener = (_event: unknown, command: string) => callback(command);
        ipcRenderer.on('board:menu', listener);
        return () => ipcRenderer.removeListener('board:menu', listener);
    }
});

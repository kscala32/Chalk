import { contextBridge, ipcRenderer } from 'electron';
const invoke = (channel: string) => (...args: any[]) => ipcRenderer.invoke(channel, ...args);
contextBridge.exposeInMainWorld('desktop', {
    testMode: process.argv.includes('--spike-test'),
    ready: invoke('board:ready'), closeReady: invoke('board:closeReady'), sync: invoke('board:sync'), newBoard: invoke('board:new'),
    confirmDiscard: invoke('board:confirmDiscard'), save: invoke('board:save'), open: invoke('board:open'),
    recover: invoke('board:recover'), discardRecovery: invoke('board:discardRecovery'), exportPNG: invoke('board:png'),
    publishSnapshot: invoke('assistant:publish'), getSnapshot: invoke('assistant:snapshot'), revokeSnapshot: invoke('assistant:revoke'),
    exportSnapshot: invoke('assistant:export'), importProposal: invoke('assistant:import'), generate: invoke('assistant:generate'),
    cancelGeneration: invoke('assistant:cancel'), commitProposal: invoke('assistant:commit'),
    onMenu: (callback: (command: string, payload?: any) => void) => {
        const listener = (_event: unknown, command: string, payload: any) => callback(command, payload);
        ipcRenderer.on('board:menu', listener);
        return () => ipcRenderer.removeListener('board:menu', listener);
    }
});

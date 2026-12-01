declare const MAIN_WINDOW_WEBPACK_ENTRY: string;
declare const MAIN_WINDOW_PRELOAD_WEBPACK_ENTRY: string;
interface Window {
    desktop: {
        testMode: boolean;
        ready(): Promise<any>;
        closeReady(id: string): Promise<void>;
        sync(document: any): Promise<{dirty: boolean; path: string | null}>;
        newBoard(document: any): Promise<any>;
        confirmDiscard(): Promise<boolean>;
        save(document: any, path?: string, saveAs?: boolean): Promise<any>;
        open(path?: string): Promise<any>;
        recover(id: string): Promise<any>;
        discardRecovery(id: string): Promise<any>;
        exportPNG(bytes: number[], path?: string): Promise<any>;
        publishSnapshot(snapshot: any): Promise<any>;
        getSnapshot(id: string): Promise<any>;
        revokeSnapshot(id: string): Promise<any>;
        exportSnapshot(snapshot: any, path?: string): Promise<any>;
        importProposal(path?: string): Promise<any>;
        generate(snapshot: any, prompt: string, history?: any[]): Promise<any>;
        cancelGeneration(): Promise<any>;
        commitProposal(value: any): Promise<any>;
        onMenu(callback: (command: string, payload?: any) => void): () => void;
    };
    spike: any;
}

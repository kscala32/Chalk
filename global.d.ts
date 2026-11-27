declare const MAIN_WINDOW_WEBPACK_ENTRY: string;
declare const MAIN_WINDOW_PRELOAD_WEBPACK_ENTRY: string;
interface Window {
    desktop: {
        testMode: boolean;
        save(document: unknown, path?: string): Promise<any>;
        open(path?: string): Promise<any>;
        exportPNG(bytes: number[], path?: string): Promise<any>;
        onMenu(callback: (command: string) => void): () => void;
    };
    spike: any;
}

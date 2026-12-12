// node:fs/promises in the browser bundle: there is no file system, so every call rejects and says so. The
// browser reads its fixtures from fixtures.json and keeps its receipts in memory (src/receipts/memory-log.ts).

const none = (): Promise<never> => Promise.reject(new Error('there is no file system in the browser'));

export const readFile = (_path: string, _encoding?: string): Promise<never> => none();
export const readdir = (_path: string): Promise<never> => none();
export const appendFile = (_path: string, _data: string, _encoding?: string): Promise<never> => none();
export const mkdir = (_path: string, _options?: unknown): Promise<never> => none();

export function imageMimeType(filePath: string): string;
export function audioMimeType(filePath: string): string;
export function imageDataUrl(filePath: string, bytes: Uint8Array): string;
export function audioDataUrl(filePath: string, bytes: Uint8Array): string;
export function dataUrlOf(mime: string, bytes: Uint8Array): string;

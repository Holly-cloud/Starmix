export function hashText(text: string): string;
export function hashFields(fields: Record<string, unknown>): string;
export function assetVersionHash(version: { description: string; gen_prompt?: string | null }): string;
export function segmentHash(segment: unknown, shots: unknown[], bindings?: unknown[]): string;
export function canonicalKey(name: string): string;

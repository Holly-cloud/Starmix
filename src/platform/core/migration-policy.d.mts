export const DESTRUCTIVE_MIGRATIONS: Set<string>;

export function pendingDestructiveMigrations(files: string[], appliedVersions: Set<string>): string[];

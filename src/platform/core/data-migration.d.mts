import type { DataLayout } from './data-layout.mjs';

export interface LegacyDataLocations {
  database?: string | null;
  media?: string | null;
  config?: string | null;
  secrets?: string | null;
  skills?: string | null;
  workflows?: string | null;
  prompts?: string | null;
}

export interface LayoutMigrationResult {
  status: 'ready' | 'migrated' | 'both' | 'empty';
  copied: string[];
  legacyFound: string[];
}

export function readLayoutMarker(layout: DataLayout): { layout: number; profile?: string } | null;

export function runDataLayoutMigration(input: {
  dataRoot: string;
  profile: 'prod' | 'dev';
  legacy: LegacyDataLocations;
}): LayoutMigrationResult;

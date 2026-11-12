import type { BackupContents, BackupStats } from '../../shared/contract';

export const BACKUP_FORMAT: 'starmix-backup';
export const BACKUP_FORMAT_VERSION: number;

export interface BackupManifest {
  format: 'starmix-backup';
  formatVersion: number;
  appVersion: string;
  createdAt: number;
  /** 导出时数据库已应用到哪一版迁移（如 "0023"）；导入时用来拒绝未来版本 */
  schemaVersion: string;
  contents: BackupContents;
  stats: BackupStats;
}

export interface BackupFileInfo {
  path: string;
  size: number;
  sha256: string;
}

export function assertSafeArchivePath(archivePath: string): void;

export class BackupWriter {
  constructor(filePath: string);
  addFile(archivePath: string, diskPath: string): number;
  setManifest(manifest: unknown): void;
  close(): void;
}

export class BackupReader {
  constructor(filePath: string);
  manifest(): BackupManifest;
  files(): BackupFileInfo[];
  extract(archivePath: string, destPath: string): void;
  close(): void;
}

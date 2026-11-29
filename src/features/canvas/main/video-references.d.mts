export interface VideoReferenceRow {
  id: string;
  assetVersionId: string;
  role: string;
  file: string;
  isPrimary: number;
  createdAt: number;
  firstShot: number;
}

export function chooseReferenceImages(rows: VideoReferenceRow[]): string[];
export function chooseReferenceRows(rows: VideoReferenceRow[]): VideoReferenceRow[];

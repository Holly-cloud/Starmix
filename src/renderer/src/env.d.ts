import type { StarmixApi } from '../../shared/contract';

declare global {
  interface Window {
    starmix: StarmixApi;
  }
}

export {};

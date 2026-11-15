import type { StarmixApi } from '../../platform/contract';

declare global {
  interface Window {
    starmix: StarmixApi;
  }
}

export {};

// PURPOSE: Types for the cloud-engine pass module imported by its Edge Function door (server/functions/cloud-engine/index.ts).
// Types for the cloud-engine pass module imported by its Edge Function door (server/functions/cloud-engine/index.ts).
declare module '*/engine.mjs' {
  export const SERVICE: string;
  export const STALE_SEC: number;
  export const CHAIN_ID: number;
  export interface CloudPassResult {
    ok: boolean;
    status?: number;
    why?: string;
    [key: string]: unknown;
  }
  export function runCloudPass(opts: {
    fetchImpl: typeof fetch;
    now: number;
    supabaseUrl: string;
    serviceKey: string;
    version: string | null;
  }): Promise<CloudPassResult>;
}

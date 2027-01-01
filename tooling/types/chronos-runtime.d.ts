// PURPOSE: Minimal runtime declarations for the Chronos TypeScript edge functions.
// Minimal runtime declarations for the Chronos TypeScript edge functions
// (Deno runtime, Supabase client and the Next.js scrape route).
declare namespace Deno {
  const env: { get(name: string): string | undefined };
  function serve(handler: (req: Request) => Response | Promise<Response>, options?: unknown): unknown;
}

declare module "next/server" {
  export const NextResponse: {
    json(body: unknown, init?: { status?: number }): Response;
  };
}

declare module "npm:@supabase/supabase-js@2.45.4" {
  export type DbError = { message: string; code?: string } | null;
  export type DbRow = Record<string, unknown>;
  type Reply = { data: DbRow | DbRow[] | null; error: DbError; count?: number | null };
  type SingleReply = { data: DbRow | null; error: DbError; count?: number | null };
  interface Query extends PromiseLike<Reply> {
    select(columns?: string, opts?: unknown): Query;
    insert(rows: unknown): Query;
    update(rows: unknown): Query;
    upsert(rows: unknown, opts?: unknown): Query;
    delete(): Query;
    eq(column: string, value: unknown): Query;
    neq(column: string, value: unknown): Query;
    in(column: string, values: readonly unknown[]): Query;
    is(column: string, value: unknown): Query;
    not(column: string, op: string, value: unknown): Query;
    gte(column: string, value: unknown): Query;
    lte(column: string, value: unknown): Query;
    order(column: string, opts?: unknown): Query;
    limit(count: number): Query;
    maybeSingle(): Promise<SingleReply>;
    single(): Promise<SingleReply>;
  }
  interface StorageBucket {
    download(path: string): Promise<{ data: Blob | null; error: DbError }>;
    createSignedUrl(path: string, expires: number): Promise<{ data: { signedUrl: string } | null; error: DbError }>;
    upload(path: string, body: Uint8Array | ArrayBuffer | Blob, opts?: unknown): Promise<{ data: DbRow | null; error: DbError }>;
  }
  interface Client {
    from(table: string): Query;
    rpc(fn: string, args?: Record<string, unknown>): Promise<Reply>;
    storage: { from(bucket: string): StorageBucket };
  }
  export function createClient(url: string, key: string, options?: unknown): Client;
}

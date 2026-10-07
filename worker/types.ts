export interface Statement {
  bind(...values: unknown[]): Statement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<{ meta: { changes: number } }>;
}
export interface Database { prepare(sql: string): Statement; batch(statements: Statement[]): Promise<unknown[]> }
export interface Bucket {
  put(key: string, value: string): Promise<unknown>;
  get(key: string): Promise<{ text(): Promise<string> } | null>;
  delete(key: string): Promise<void>;
}
export interface Env {
  DB: Database;
  BUCKET: Bucket;
  ASSETS: { fetch(request: Request): Promise<Response> };
  PLAYTEST_ACCESS_CODE: string;
  PLAYTEST_SESSION_SECRET: string;
  OPENAI_API_KEY?: string;
  OPENAI_GOAL_MODEL?: string;
  OPENAI_ROOM_MODEL?: string;
  OPENAI_FUTURE_MODEL?: string;
  OPENAI_IMAGE_MODEL?: string;
  OPENAI_IMAGE_QUALITY?: string;
}
export interface Operation {
  id: string; owner: string; kind: import('./ai').Kind; fingerprint: string;
  status: 'running' | 'completed' | 'failed' | 'acknowledged';
  provider_id: string | null; context_json: string; result_json: string | null;
  blob_key: string | null; error: string | null; created_at: number;
}

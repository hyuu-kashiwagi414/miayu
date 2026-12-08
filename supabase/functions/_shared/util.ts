// 共通の小さな道具
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

export const TH_GRAPH = "https://graph.threads.com";
export const TH_AUTH = "https://threads.com/oauth/authorize";

export const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json; charset=utf-8" } });
}

export function env(name: string, required = true): string {
  const v = Deno.env.get(name) ?? "";
  if (required && !v) throw new Error(`環境変数 ${name} が設定されていません`);
  return v;
}

function serviceKey(): string {
  // 古いプロジェクトは SUPABASE_SERVICE_ROLE_KEY、新しいプロジェクトは SUPABASE_SECRET_KEYS（JSON）で渡される
  let k = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SECRET_KEY") || Deno.env.get("SERVICE_ROLE_KEY") || "";
  if (!k) {
    const raw = Deno.env.get("SUPABASE_SECRET_KEYS");
    if (raw) {
      try {
        const o = JSON.parse(raw);
        k = typeof o === "string" ? o : (o.default || Object.values(o)[0] || "") as string;
      } catch { k = raw; }
    }
  }
  return k;
}

/** service role で動くクライアント（RLSを越えてトークン等を扱う。サーバー内でのみ使う） */
export function admin(): SupabaseClient {
  const key = serviceKey();
  if (!key) throw new Error("サーバー用の鍵（SUPABASE_SERVICE_ROLE_KEY / SUPABASE_SECRET_KEYS）が見つかりません");
  return createClient(env("SUPABASE_URL"), key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** リクエストの Authorization ヘッダーからログイン中のユーザーを確かめる */
export async function requireUser(req: Request): Promise<{ id: string; email?: string }> {
  const auth = req.headers.get("Authorization") || "";
  const token = auth.replace(/^Bearer\s+/i, "");
  if (!token) throw new HttpError(401, "ログインが必要です");
  const { data, error } = await admin().auth.getUser(token);
  if (error || !data?.user) throw new HttpError(401, "ログインの有効期限が切れています。もう一度ログインしてください");
  return { id: data.user.id, email: data.user.email ?? undefined };
}

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export function handle(fn: (req: Request) => Promise<Response>) {
  return async (req: Request): Promise<Response> => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
    try {
      return await fn(req);
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      const o = e as Record<string, unknown>;
      const message = e instanceof Error ? e.message
        : (o && typeof o === "object") ? [o.message, o.details, o.hint, o.code].filter(Boolean).join(" / ") || JSON.stringify(o)
        : String(e);
      if (status === 500) console.error(e);
      return json({ error: message }, status);
    }
  };
}

export function randomState(): string {
  const a = new Uint8Array(24);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Threads API を呼ぶ。失敗したら Threads のエラーメッセージを投げる */
export async function th(method: "GET" | "POST", path: string, params: Record<string, string>): Promise<any> {
  const url = new URL(path.startsWith("http") ? path : TH_GRAPH + path);
  let body: URLSearchParams | undefined;
  if (method === "GET") Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
  else body = new URLSearchParams(params);
  const res = await fetch(url, { method, body });
  const text = await res.text();
  let data: any = null;
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  if (!res.ok || data?.error) {
    const msg = data?.error?.error_user_msg || data?.error?.message || `Threads API エラー (${res.status})`;
    throw new Error(msg);
  }
  return data;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

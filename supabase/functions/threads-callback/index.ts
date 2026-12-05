// Threads の認可画面から戻ってくる先（ログイン不要の公開URL。state で本人を確かめる）
import { admin, env, th } from "../_shared/util.ts";

function back(params: Record<string, string>): Response {
  const url = new URL(env("APP_URL"));
  url.hash = "settings?" + new URLSearchParams(params).toString();
  return Response.redirect(url.toString(), 302);
}

Deno.serve(async (req) => {
  const u = new URL(req.url);
  const code = u.searchParams.get("code");
  const state = u.searchParams.get("state");
  const denied = u.searchParams.get("error_description") || u.searchParams.get("error");
  if (denied) return back({ threads: "error", message: "連携がキャンセルされました" });
  if (!code || !state) return back({ threads: "error", message: "連携の情報が足りません" });

  const db = admin();
  try {
    const { data: st } = await db.from("oauth_states").select("user_id, created_at").eq("state", state).maybeSingle();
    if (!st) return back({ threads: "error", message: "連携の有効期限が切れました。もう一度お試しください" });
    await db.from("oauth_states").delete().eq("state", state);
    if (Date.now() - new Date(st.created_at).getTime() > 3600e3) return back({ threads: "error", message: "連携の有効期限が切れました。もう一度お試しください" });

    // 1) 認可コード → 短期トークン（1時間）
    const short = await th("POST", "/oauth/access_token", {
      client_id: env("THREADS_APP_ID"),
      client_secret: env("THREADS_APP_SECRET"),
      code: code.replace(/#_$/, ""),
      grant_type: "authorization_code",
      redirect_uri: `${env("SUPABASE_URL")}/functions/v1/threads-callback`,
    });
    // 2) 短期 → 長期トークン（60日）
    const long = await th("GET", "/access_token", {
      grant_type: "th_exchange_token",
      client_secret: env("THREADS_APP_SECRET"),
      access_token: short.access_token,
    });
    // 3) アカウント名
    const me = await th("GET", "/v1.0/me", { fields: "id,username", access_token: long.access_token });

    const { error } = await db.from("sns_accounts").upsert({
      user_id: st.user_id,
      provider: "threads",
      ext_user_id: String(me.id || short.user_id),
      username: me.username || null,
      access_token: long.access_token,
      token_expires_at: new Date(Date.now() + (Number(long.expires_in) || 5184000) * 1000).toISOString(),
      token_refreshed_at: new Date().toISOString(),
    });
    if (error) throw error;
    return back({ threads: "ok", username: me.username || "" });
  } catch (e) {
    console.error(e);
    return back({ threads: "error", message: e instanceof Error ? e.message : "連携に失敗しました" });
  }
});

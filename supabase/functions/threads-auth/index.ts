// Threads 連携：開始・状態確認・解除（ログイン中のユーザーだけ）
import { admin, env, handle, HttpError, json, randomState, requireUser, TH_AUTH } from "../_shared/util.ts";

Deno.serve(handle(async (req) => {
  const user = await requireUser(req);
  const { action } = await req.json().catch(() => ({ action: "status" }));
  const db = admin();

  if (action === "start") {
    const state = randomState();
    await db.from("oauth_states").delete().lt("created_at", new Date(Date.now() - 3600e3).toISOString());
    const { error } = await db.from("oauth_states").insert({ state, user_id: user.id, provider: "threads" });
    if (error) throw error;
    const url = new URL(TH_AUTH);
    url.searchParams.set("client_id", env("THREADS_APP_ID"));
    url.searchParams.set("redirect_uri", `${env("SUPABASE_URL")}/functions/v1/threads-callback`);
    url.searchParams.set("scope", "threads_basic,threads_content_publish");
    url.searchParams.set("response_type", "code");
    url.searchParams.set("state", state);
    return json({ url: url.toString() });
  }

  if (action === "status") {
    const { data } = await db.from("sns_accounts").select("username, token_expires_at, created_at").eq("user_id", user.id).eq("provider", "threads").maybeSingle();
    return json({ threads: data ? { connected: true, username: data.username, expiresAt: data.token_expires_at, since: data.created_at } : { connected: false } });
  }

  if (action === "disconnect") {
    await db.from("sns_accounts").delete().eq("user_id", user.id).eq("provider", "threads");
    await db.from("post_queue").update({ status: "canceled", error: "Threadsの連携を解除したため取り消しました", updated_at: new Date().toISOString() })
      .eq("user_id", user.id).eq("provider", "threads").eq("status", "scheduled");
    return json({ ok: true });
  }

  throw new HttpError(400, "不明な操作です");
}));

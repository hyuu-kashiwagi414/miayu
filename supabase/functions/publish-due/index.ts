// 予約時刻を過ぎた投稿を Threads に投稿する。あわせてトークンを更新する。
// GitHub Actions から10分ごとに呼ばれる（x-cron-secret で保護）。
import { admin, env, handle, HttpError, json, sleep, th } from "../_shared/util.ts";

type Row = { id: string; user_id: string; text: string; topic: string | null; image_urls: string[]; attempts: number };

const cleanTopic = (t: string | null) => (t || "").replace(/[\n\t.&]/g, "").slice(0, 50);

async function waitReady(containerId: string, token: string) {
  // 画像はサーバー側の処理が終わるまで待つ（公式の目安は平均30秒）
  for (let i = 0; i < 12; i++) {
    const s = await th("GET", `/v1.0/${containerId}`, { fields: "status,error_message", access_token: token });
    if (s.status === "FINISHED") return;
    if (s.status === "ERROR" || s.status === "EXPIRED") throw new Error(s.error_message || "画像の処理に失敗しました");
    await sleep(5000);
  }
  throw new Error("画像の処理が時間内に終わりませんでした");
}

async function publishOne(row: Row, acct: { ext_user_id: string; access_token: string }) {
  const uid = acct.ext_user_id, token = acct.access_token, topic = cleanTopic(row.topic);
  const imgs = (row.image_urls || []).filter((u) => /^https:\/\//.test(u)).slice(0, 10);
  let creationId: string;
  if (imgs.length === 0) {
    const p: Record<string, string> = { media_type: "TEXT", text: row.text, access_token: token };
    if (topic) p.topic_tag = topic;
    creationId = (await th("POST", `/v1.0/${uid}/threads`, p)).id;
  } else if (imgs.length === 1) {
    const p: Record<string, string> = { media_type: "IMAGE", image_url: imgs[0], text: row.text, access_token: token };
    if (topic) p.topic_tag = topic;
    creationId = (await th("POST", `/v1.0/${uid}/threads`, p)).id;
    await waitReady(creationId, token);
  } else {
    const children: string[] = [];
    for (const url of imgs) {
      const c = await th("POST", `/v1.0/${uid}/threads`, { media_type: "IMAGE", image_url: url, is_carousel_item: "true", access_token: token });
      children.push(c.id);
    }
    for (const c of children) await waitReady(c, token);
    const p: Record<string, string> = { media_type: "CAROUSEL", children: children.join(","), text: row.text, access_token: token };
    if (topic) p.topic_tag = topic;
    creationId = (await th("POST", `/v1.0/${uid}/threads`, p)).id;
    await waitReady(creationId, token);
  }
  const pub = await th("POST", `/v1.0/${uid}/threads_publish`, { creation_id: creationId, access_token: token });
  let permalink: string | null = null;
  try { permalink = (await th("GET", `/v1.0/${pub.id}`, { fields: "permalink", access_token: token })).permalink || null; } catch { /* なくても投稿は成功 */ }
  return { id: String(pub.id), permalink };
}

async function refreshTokens(db: ReturnType<typeof admin>) {
  // 24時間以上前に更新したトークンのうち、残り20日を切ったものを更新（60日で失効するため）
  const soon = new Date(Date.now() + 20 * 864e5).toISOString();
  const dayAgo = new Date(Date.now() - 864e5).toISOString();
  const { data } = await db.from("sns_accounts").select("user_id, access_token").eq("provider", "threads").lt("token_expires_at", soon).lt("token_refreshed_at", dayAgo).limit(50);
  let n = 0;
  for (const a of data || []) {
    try {
      const r = await th("GET", "/refresh_access_token", { grant_type: "th_refresh_token", access_token: a.access_token });
      await db.from("sns_accounts").update({
        access_token: r.access_token,
        token_expires_at: new Date(Date.now() + (Number(r.expires_in) || 5184000) * 1000).toISOString(),
        token_refreshed_at: new Date().toISOString(),
      }).eq("user_id", a.user_id).eq("provider", "threads");
      n++;
    } catch (e) { console.error("token refresh failed", a.user_id, e); }
  }
  return n;
}

Deno.serve(handle(async (req) => {
  if ((req.headers.get("x-cron-secret") || "").trim() !== env("CRON_SECRET").trim()) throw new HttpError(401, "unauthorized");
  const db = admin();
  const now = new Date().toISOString();

  // 途中で止まった投稿（15分以上 publishing のまま）は失敗扱いにして二重投稿を防ぐ
  await db.from("post_queue").update({ status: "failed", error: "投稿の途中で止まりました。Threadsで投稿されたか確認してから、必要なら再試行してください", updated_at: now })
    .eq("status", "publishing").lt("updated_at", new Date(Date.now() - 15 * 60e3).toISOString());

  const { data: due, error } = await db.from("post_queue").select("id, user_id, text, topic, image_urls, attempts")
    .eq("status", "scheduled").eq("provider", "threads").lte("scheduled_at", now).order("scheduled_at").limit(20);
  if (error) throw error;

  const results: Record<string, string> = {};
  for (const row of (due || []) as Row[]) {
    // 取り合い防止：scheduled のときだけ publishing に変える
    const { data: claimed } = await db.from("post_queue").update({ status: "publishing", attempts: row.attempts + 1, updated_at: new Date().toISOString() })
      .eq("id", row.id).eq("status", "scheduled").select("id");
    if (!claimed?.length) continue;
    const { data: acct } = await db.from("sns_accounts").select("ext_user_id, access_token").eq("user_id", row.user_id).eq("provider", "threads").maybeSingle();
    if (!acct) {
      await db.from("post_queue").update({ status: "failed", error: "Threadsと連携されていません", updated_at: new Date().toISOString() }).eq("id", row.id);
      results[row.id] = "no-account"; continue;
    }
    try {
      const r = await publishOne(row, acct);
      await db.from("post_queue").update({ status: "published", result_id: r.id, permalink: r.permalink, error: null, published_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", row.id);
      results[row.id] = "published";
    } catch (e) {
      await db.from("post_queue").update({ status: "failed", error: e instanceof Error ? e.message : String(e), updated_at: new Date().toISOString() }).eq("id", row.id);
      results[row.id] = "failed";
    }
  }
  const refreshed = await refreshTokens(db);
  return json({ checked: due?.length || 0, results, refreshed });
}));

// AI（Muse）：各ユーザーが自分のAPIキーを登録し、そのキーで下書きを作る
import { admin, handle, HttpError, json, requireUser } from "../_shared/util.ts";

const MUSE_BASE = "https://api.meta.ai/v1";
const DEFAULT_MODEL = "muse-spark-1.2";

Deno.serve(handle(async (req) => {
  const user = await requireUser(req);
  const body = await req.json().catch(() => ({}));
  const db = admin();

  if (body.action === "status") {
    const { data } = await db.from("user_secrets").select("muse_api_key, muse_model").eq("user_id", user.id).maybeSingle();
    const k = data?.muse_api_key || "";
    return json({ hasKey: !!k, hint: k ? "…" + k.slice(-4) : "", model: data?.muse_model || DEFAULT_MODEL });
  }

  if (body.action === "setKey") {
    const key = String(body.key || "").trim();
    const model = String(body.model || DEFAULT_MODEL).trim().slice(0, 60) || DEFAULT_MODEL;
    if (key) {
      // 保存前にキーが使えるか確かめる
      const t = await fetch(`${MUSE_BASE}/chat/completions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model, messages: [{ role: "user", content: "OKとだけ返してください" }], max_tokens: 5 }),
      });
      if (!t.ok) throw new HttpError(400, `Muse のAPIキーかモデル名を確認してください（${t.status}）`);
    }
    const { error } = await db.from("user_secrets").upsert({ user_id: user.id, muse_api_key: key || null, muse_model: model, updated_at: new Date().toISOString() });
    if (error) throw error;
    return json({ ok: true, hasKey: !!key });
  }

  if (body.action === "generate") {
    const { data } = await db.from("user_secrets").select("muse_api_key, muse_model").eq("user_id", user.id).maybeSingle();
    if (!data?.muse_api_key) throw new HttpError(400, "Muse のAPIキーが登録されていません。設定から登録してください");
    const prompt = String(body.prompt || "").slice(0, 60000);
    if (!prompt) throw new HttpError(400, "依頼が空です");
    const r = await fetch(`${MUSE_BASE}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${data.muse_api_key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: data.muse_model || DEFAULT_MODEL,
        messages: [
          { role: "system", content: "あなたは美容師専用の集客アシスタントです。美容師のモデル集めとSNS投稿以外の話題には答えません。" },
          { role: "user", content: prompt },
        ],
        ...(body.json ? { response_format: { type: "json_object" } } : {}),
      }),
    });
    const out = await r.json().catch(() => null);
    if (!r.ok) throw new HttpError(r.status === 429 ? 429 : 502, out?.error?.message || `Muse でエラーが起きました（${r.status}）`);
    const text = out?.choices?.[0]?.message?.content ?? "";
    return json({ text: typeof text === "string" ? text : JSON.stringify(text) });
  }

  throw new HttpError(400, "不明な操作です");
}));

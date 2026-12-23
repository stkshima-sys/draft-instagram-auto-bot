// 読み取りだけの接続試験(GETのみ)。投稿・変更はしない。トークンは出力しない。
const BASE = "https://graph.facebook.com/v23.0";
const TOKEN = process.env.INSTAGRAM_ACCESS_TOKEN;
const ME = process.env.INSTAGRAM_BUSINESS_ACCOUNT_ID;
const TAG = process.env.CHECK_HASHTAG || "野球観戦";
const USER = (process.env.CHECK_USERNAME || "").replace(/[^A-Za-z0-9._]/g, "");

async function get(path, params = {}) {
  const u = new URL(`${BASE}/${path}`);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  u.searchParams.set("access_token", TOKEN);
  const res = await fetch(u);
  const j = await res.json();
  if (j.error) throw new Error(`${j.error.code}/${j.error.error_subcode ?? "-"} ${j.error.message}`);
  return j;
}
function summarize(name, list) {
  console.log(`✅ ${name}: ${list.length}件`);
  const fields = {};
  for (const m of list) for (const [k, v] of Object.entries(m)) if (v !== null && v !== undefined) fields[k] = (fields[k] || 0) + 1;
  console.log(`   取れた項目(件数): ${JSON.stringify(fields)}`);
  const likes = list.map((m) => m.like_count).filter((n) => typeof n === "number");
  if (likes.length) console.log(`   いいね数 最大${Math.max(...likes)} 最小${Math.min(...likes)}`);
  const ts = list.map((m) => m.timestamp).filter(Boolean).sort();
  if (ts.length) console.log(`   投稿日時の範囲: ${ts[0]} 〜 ${ts[ts.length - 1]}`);
}
async function step(name, fn) {
  try { await fn(); } catch (e) { console.log(`❌ ${name}: ${e.message}`); }
}

let tagId;
await step("ハッシュタグID検索", async () => {
  const j = await get("ig_hashtag_search", { user_id: ME, q: TAG });
  tagId = j.data?.[0]?.id;
  console.log(tagId ? `✅ ハッシュタグID検索: #${TAG} 成功` : `❌ #${TAG} が見つかりません`);
});
if (tagId) {
  const fields = "id,caption,media_type,like_count,comments_count,permalink,timestamp,media_url";
  for (const edge of ["top_media", "recent_media"]) {
    await step(edge, async () => {
      const j = await get(`${tagId}/${edge}`, { user_id: ME, fields, limit: "25" });
      summarize(edge, j.data || []);
    });
  }
}
await step("今週使ったハッシュタグ枠", async () => {
  const j = await get(`${ME}/recently_searched_hashtags`);
  console.log(`✅ 直近7日の使用枠: ${(j.data || []).length}/30`);
});
if (USER) {
  await step("指定アカウント調査", async () => {
    const j = await get(ME, { fields: `business_discovery.username(${USER}){followers_count,media_count,media.limit(5){like_count,comments_count,view_count,media_product_type,timestamp}}` });
    const b = j.business_discovery;
    console.log(`✅ 指定アカウント調査 @${USER}: フォロワー${b.followers_count} 投稿数${b.media_count}`);
    summarize("  直近の投稿", b.media?.data || []);
  });
}

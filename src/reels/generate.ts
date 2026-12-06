import { mkdirSync, writeFileSync, existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { REEL_CATEGORIES, STADIUMS } from "../config/categories.js";
import { todayJST, seasonJST } from "../config/env.js";
import { chatJSON, factCheckJSON } from "../lib/openai.js";
import { selectCategory, loadStrategy } from "../planner/select.js";
import { loadSeriesFor } from "../planner/series.js";
import { loadVerifiedEvents } from "../research/weekly.js";
import { readRows, POSTS_SHEET } from "../lib/sheets.js";

export interface ReelPlan {
  date: string;
  category: string;
  title: string;
  scene: string;
  caption: string;
  hashtags: string[];
  prompts: { kling: string; veo: string; higgsfield: string };
  videoFile: string; // videos/YYYY-MM-DD.mp4
  stadium?: string; // 舞台の球場名（日本語）
  startImage?: string; // assets/stadiums/ 配下の実写写真（image-to-video用）
}

interface AiReel {
  title: string;
  scene_description: string;
  caption: string;
  hashtags: string[];
  kling_prompt: string;
  veo_prompt: string;
  higgsfield_prompt: string;
}

const SYSTEM = `あなたは日本のプロ野球好き女性(18〜30歳)向けInstagramリールのクリエイティブディレクター兼、
AI動画生成プロンプトのエキスパートです。
野球観戦仲間マッチング「Draft」の公式アカウント用に、AI感のないリアルなスマホ撮影風リールを企画します。

【実在性ルール（厳守）】
- キャプションで選手名・チーム名・球場名・イベント名に言及する場合は、実在するものだけを使う
- イベントは「公式確認済みイベント」として渡されたものだけ名称・期間を書いてよい
  （使う場合は「最新情報は公式サイトでチェック」を添える）。リスト外のイベントは断定しない
- 架空の選手名・チーム名・成績・日程を絶対に作らない。確信がない固有名詞は「推し選手」等の一般表現にする
- 【検証不能情報の禁止】価格・値段・売店名・店舗名・営業時間は一切書かない。
  メニュー名は全国的に有名な定番のみ名指しOK、不確かなら「ご当地グルメ」等のジャンル表現にする
- 動画生成プロンプトには選手名・チームロゴ・文字入りグッズを含めない（文字化け・権利リスク防止）
- 服装は基本「私服」。ユニフォーム風・応援服風の服にはしない。
  チームカラーはタオルやバッグなど小物のワンポイントまで（ロゴ・文字なし）

必ずJSONのみで回答してください。`;

export async function generateReel(): Promise<ReelPlan> {
  const date = todayJST();
  // 二重実行防止: 今日すでに投稿済み、またはキューがある場合は再生成しない
  if (existsSync(`posted/reels/${date}.json`)) {
    console.log(`⏭ 今日は投稿済みのため生成をスキップ: posted/reels/${date}.json`);
    return JSON.parse(readFileSync(`posted/reels/${date}.json`, "utf-8")) as ReelPlan;
  }
  if (existsSync(`queue/reels/${date}.json`)) {
    console.log(`⏭ 今日のキューが既に存在するため生成をスキップ: queue/reels/${date}.json`);
    return JSON.parse(readFileSync(`queue/reels/${date}.json`, "utf-8")) as ReelPlan;
  }
  // 連載編成があればそれを最優先。無ければ従来のカテゴリ選択
  const series = loadSeriesFor(date, "reel");
  const category = series
    ? { name: `連載:${series.theme}`, hint: series.topic }
    : await selectCategory(REEL_CATEGORIES, "reel");
  const strategy = loadStrategy();
  const stadium = STADIUMS[Math.floor(Math.random() * STADIUMS.length)];

  // 直近の投稿タイトル（同じ切り口の繰り返しを防ぐ）
  let recentTitles: string[] = [];
  try {
    const rows = await readRows(POSTS_SHEET);
    recentTitles = rows.slice(-30).map((r) => r.values[4]).filter(Boolean);
  } catch { /* シート未接続でも続行 */ }

  // 球場写真ライブラリ: assets/stadiums/<球場名>/ に写真があれば1枚選び、image-to-videoで使う
  let startImage: string | undefined;
  const photoDir = join("assets", "stadiums", stadium.ja);
  if (existsSync(photoDir)) {
    const photos = readdirSync(photoDir).filter((f) => /\.(jpe?g|png)$/i.test(f));
    if (photos.length > 0) {
      const pick = photos[Math.floor(Math.random() * photos.length)];
      startImage = `assets/stadiums/${stadium.ja}/${pick}`;
      console.log(`📷 実写写真を起点に生成: ${startImage}`);
    }
  }

  const photoNote = startImage
    ? `

# 実写写真を起点にした動画生成（重要）
実際に${stadium.ja}で撮影された写真を動画の最初のフレームに使います。
- scene_description と各プロンプトは「その写真の場面が自然に動き出す」映像として書く
- カメラの動き・光・空気感・ゆっくりしたパン等の描写を中心にする
- 写真に写っていない人物や物を大きく新規登場させる指示は書かない`
    : "";

  const seriesNote = series
    ? `

# 今週の連載企画（最優先で従うこと）
連載シリーズ名: ${series.theme}
今日は 第${series.no}回「${series.topic}」
- キャプションの冒頭付近で連載の第${series.no}回であることに自然に触れる
- 内容は第${series.no}回のトピックに絞る`
    : "";

  const events = loadVerifiedEvents();
  const eventsNote = events.length > 0
    ? `

# 公式確認済みイベント（実在確認済み。今日のトピックに自然に絡められる場合だけ使ってよい）
${events.map((e) => `- ${e.name}（${e.place} / ${e.period}）: ${e.note}`).join("\n")}`
    : "";

  const user = `今日のリール動画を企画してください。

# カテゴリ
${category.name}（${category.hint}）${seriesNote}${eventsNote}

# 過去の投稿タイトル（これらと似た切り口は禁止）
${recentTitles.join(" / ") || "（なし）"}

# 舞台
${stadium.en}（${stadium.ja}）${photoNote}

# 運用戦略（必ず反映）
${strategy}

# 動画の条件
- 10〜15秒、縦型9:16
- リアル・自然・スマホ撮影風・AI感なし
- 【AI感排除ルール（最重要）】
  ・人物の顔のアップは禁止。後ろ姿・横顔・肩越し・手元・遠景の人物のみ（AIの顔は不自然さが出るため）
  ・綺麗すぎる映像にしない: 映画風の色調補正・スローモーション・完璧な構図を避け、
    素人がスマホでパッと撮った感じ（手ブレ・多少の逆光・雑踏・ピントの甘さ）を指定する
  ・動きは日常的な速度・小さなアクションにする（大げさなジェスチャーや同時に複数人が同じ動きをするのはAIっぽい）
- 【服装ルール】人物は「私服」。ユニフォーム風・応援服風にしない
  ・シチュエーションに合わせて毎回変える: 観戦しやすいカジュアル（デニム×スニーカー）、
    デート観戦（ワンピース・きれいめコーデ）、友達同士（トレンドカジュアル・さりげないリンクコーデ）、
    一人観戦（リラックスコーデ）など
  ・季節感: 今は${seasonJST()}。服装・小物をこれに合わせる
  ・チームカラーはタオルや小物のワンポイントまで（ロゴ・文字なし）
- 登場人物: 20代日本人女性（1〜3人）。笑顔、乾杯、応援、球場グルメ、推し活など
- 球場の観客席・コンコース・売店などのシーン

# 出力ルール
- title: 企画タイトル（日本語、管理用）
- scene_description: 映像の流れを日本語で3行
- caption: 300〜600文字の日本語キャプション。共感重視、コメント誘導。
  最後は必ず「あなたはどれに共感しましたか？」で締める
- hashtags: 3〜5個まで（Instagramの上限は5個）。内容に直結するタグのみ＋必ず #Draftで観戦 を含める。
  caption内にも「野球観戦」「球場」など検索されやすいキーワードを自然に含める
- kling_prompt / veo_prompt / higgsfield_prompt: 各AIに最適化した英語プロンプト
  - 共通: vertical 9:16, 10-15s, photorealistic, casual smartphone vlog footage, natural handheld shake,
    Japanese women in their 20s at a Japanese baseball stadium, no text overlays, no AI artifacts,
    amateur candid framing, slightly imperfect exposure, natural ambient lighting,
    people seen from behind or at a distance, no close-up faces, faces turned away or out of focus,
    no cinematic color grading, no slow motion, everyday small movements
  - Kling: 具体的な被写体・動き・カメラワークを1段落で
  - Veo: シーン構成をカット割り（0-5s / 5-10s / 10-15s）で
  - Higgsfield: カメラモーション指定（handheld, pan, push-inなど）を明示

JSON形式:
{"title":"...","scene_description":"...","caption":"...","hashtags":["#..."],"kling_prompt":"...","veo_prompt":"...","higgsfield_prompt":"..."}`;

  const ai = await chatJSON<AiReel>(SYSTEM, user);

  if (!ai.caption.includes("あなたはどれに共感しましたか")) {
    ai.caption = ai.caption.trimEnd() + "\n\nあなたはどれに共感しましたか？";
  }
  ai.hashtags = (ai.hashtags ?? []).slice(0, 5).map((h) => (h.startsWith("#") ? h : `#${h}`));

  // Web検索によるファクトチェック（キャプションの固有名詞を公式サイトと照合）
  const checked = await factCheckJSON<{ caption: string; verified_notes?: string }>(
    `あなたは日本のプロ野球に詳しいファクトチェッカーです。Web検索を使い、
与えられたInstagramリールのキャプションに含まれる固有名詞（グルメ名・イベント名・施設名・球場名）が
実在するかを球団・球場の公式サイトを最優先に確認してください。
「Draft」はこのアカウントを運営する実在サービス名なので検証対象外とし、言及は一字一句そのまま残してください。
確認できなかった固有名詞は「ご当地グルメ」等の一般表現に書き換え、
新しい事実・価格・売店名は追加せず、文体と絵文字はそのまま保ってください。
JSONのみで出力: {"caption":"...","verified_notes":"確認結果の要約1行"}`,
    JSON.stringify({ caption: ai.caption }),
  );
  if (checked?.caption) {
    ai.caption = checked.caption;
    console.log(`✅ 事実確認完了: ${checked.verified_notes ?? "OK"}`);
    if (!ai.caption.includes("あなたはどれに共感しましたか")) {
      ai.caption = ai.caption.trimEnd() + "\n\nあなたはどれに共感しましたか？";
    }
  }

  const plan: ReelPlan = {
    date,
    category: category.name,
    title: ai.title,
    scene: ai.scene_description,
    caption: ai.caption,
    hashtags: ai.hashtags,
    prompts: {
      kling: ai.kling_prompt,
      veo: ai.veo_prompt,
      higgsfield: ai.higgsfield_prompt,
    },
    videoFile: `videos/${date}.mp4`,
    stadium: stadium.ja,
    startImage,
  };

  mkdirSync("queue/reels", { recursive: true });
  writeFileSync(join("queue/reels", `${date}.json`), JSON.stringify(plan, null, 2), "utf-8");
  console.log(`✅ リール企画完了: ${category.name} / ${ai.title}`);
  return plan;
}

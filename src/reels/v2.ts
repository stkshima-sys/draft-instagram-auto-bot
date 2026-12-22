import { mkdirSync, writeFileSync, readFileSync, existsSync, copyFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { env, todayJST, seasonJST } from "../config/env.js";
import { chatJSON } from "../lib/openai.js";
import { loadStrategy } from "../planner/select.js";
import { loadVerifiedEvents } from "../research/weekly.js";
import { readRows, POSTS_SHEET } from "../lib/sheets.js";

/**
 * Reels v2: 「Draft Instagram Reels 動画制作マスタープロンプト」準拠。
 * 企画(複数カット+テロップ+CTA) → カットごとにAI動画生成 → ffmpegで結合・日本語テロップ・エンドカード → サムネ。
 * 既定ではプレビュー出力のみ（投稿しない）: preview/reel-v2/<日付>/
 */

type StyleId = "A" | "B" | "C" | "D";

const STYLES: Record<StyleId, { name: string; goal: string; guide: string }> = {
  A: {
    name: "CM / テレビCM・広告系",
    goal: "ブランド認知・共感獲得・Draftへの興味づけ",
    guide:
      "テレビCMのように明るく爽やかで、メッセージが一目で伝わる広告クリエイティブ。映画風の暗いトーン・スローモーション・浅い被写界深度・シネマティックなカメラワークは使わない。" +
      "映像: 晴れやかな自然光、明るくクリーンな色味、笑顔で球場に向かう女性、友達と笑い合う観戦シーン、球場グルメで乾杯、スタンドで応援して盛り上がる様子、ホームの歓声。" +
      "カメラはしっかり安定した広告らしい構図(正面〜斜めのミディアムショット)、テンポよく場面が変わる。" +
      "構成はCMらしく『共感の入口(あるある)→ Draftで解決 → 楽しい未来 → ブランド名とキャッチコピー』。キャッチコピーが主役で、テロップは大きく分かりやすく。",
  },
  B: {
    name: "TREND / TikTok系",
    goal: "再生数・リーチ・新規フォロワー獲得",
    guide:
      "テンポの速い球場シーン、試合開始前のワクワク、応援する姿、球場グルメ、女性同士の観戦、試合中のリアクション。" +
      "最初の1秒で興味を引く、1〜2カット単位で場面転換、インパクトのあるテロップ、最後まで見たくなる構成。",
  },
  C: {
    name: "LIFESTYLE / 女性向けライフスタイル系",
    goal: "保存・シェア・フォロワー獲得",
    guide:
      "おしゃれな野球観戦コーデ、球場グルメ、球場までの移動、試合前のカフェ、友達との写真撮影、球場での休日、観戦後の食事や会話。" +
      "自然体・清潔感・親しみやすさ・女性誌のような世界観。過度に高級にせず、真似したくなる雰囲気。",
  },
  D: {
    name: "SERVICE / Draft紹介系",
    goal: "サービス理解・女性会員登録",
    guide:
      "野球観戦仲間を探す女性、スマートフォンを使うシーン、一緒に観戦を楽しむシーン、新しい友達と出会うシーン。" +
      "【重要】架空のアプリ画面・機能を本物のように映さない。スマホ画面は映さない(背面・手元・ぼかし)。サービス説明はテロップで短く。",
  },
};

interface Shot {
  role: string; // hook / empathy / value / cta
  visual_prompt: string; // English
  telop: string; // Japanese, <=2 lines
}

interface PlanV2 {
  style: StyleId;
  purpose: string;
  target: string;
  title: string;
  character: string;
  shots: Shot[];
  end_card_lines: string[];
  cta: string;
  caption_first_line: string;
  caption: string;
  hashtags: string[];
  thumbnail_title: string;
  self_check: string;
}

const SYSTEM = `あなたは、SNSマーケティング、映像ディレクション、広告クリエイティブ、動画編集に精通したプロフェッショナルチームです。
野球観戦マッチングサービス「Draft」のInstagram公式アカウント向けに、女性会員の獲得を目的とした高品質なショート動画(Reels)を企画します。
視聴者の感情を動かし、共感を生み、Draftに興味を持ち、最終的に会員登録したくなる動画にすることが最重要ミッションです。

# ブランド
- サービス名: Draft / コンセプト: 「野球観戦を、もっと楽しく。」/ メッセージ: 「好きな野球を、好きな仲間と。」
- 価値: 野球好き同士がつながれる、一緒に観戦する仲間を探せる、一人では行きにくかった球場にも行くきっかけになる、共通の趣味から新しい出会いが生まれる
- サービスの機能・利用条件で確認できないことは勝手に作らない。架空の画面・機能を本物のように見せない

# ターゲット(最優先)
18〜30歳の女性。プロ野球が好き、推しの球団や選手がいる、友達と観戦に行きたい、一緒に行く仲間が少ない、一人観戦もする、球場グルメも楽しみたい。
視聴者が「これ、私のことだ」「こういう友達が欲しかった」「次は誰かと行きたい」「使ってみたい」と思う内容にする。

# 品質基準(最重要は人物のリアリティ)
- 登場人物: 20代の自然な日本人女性。実際に観戦に来ているような自然な服装。過剰なモデル風の演出は禁止。自然な笑顔やリアクション。不自然なポーズは避ける
- 球場: 日本のプロ野球球場らしい雰囲気、リアルな観客席、自然な照明、臨場感、スケール感
- 禁止: 顔の崩れ、指や手の異常、不自然な身体の動き、意味のないカメラワーク、不自然な人物の入れ替わり、実在しない球団ロゴの生成、誤った球団名の表示、著作権に問題のある映像・音楽
- 動画生成プロンプトに選手名・球団ロゴ・文字入りグッズを入れない(文字化け・権利リスク)。画面内に文字は一切入れない(テロップは後工程で重ねる)。タオル・ユニフォーム・看板は文字やロゴが崩れるので、無地・柄なし・ロゴなしにするか映さない
- 顔のアップは長く続けない。AI動画は顔が崩れやすいので、表情は「中景〜ミディアム」「横顔・斜め後ろ」「笑う一瞬」を中心にし、動きは小さく自然に(同時に多人数が同じ動きをしない)
- 服装は基本「私服」(ユニフォーム風にしない)。チームカラーはタオル等の小物のワンポイントまで(ロゴ・文字なし)

# 構成ルール
- 0〜3秒: 強いフック(最初のカットで必ず興味を引く) / 4〜10秒: 共感・期待感 / 11〜20秒: 観戦の魅力やDraftの価値 / 最後: ブランド名とCTA
- カットは5秒ずつ。4〜5カット(合計20〜25秒)+エンドカード3秒
- 音声なしでも内容が理解できること。テロップは短く自然で、女性が共感できる表現。1カット1テロップ、最大2行、1行12文字以内(改行は\\n)
- 参考コピー(そのまま使い回さず毎回新しい切り口で): 野球好きの友達、もっと欲しくない？/ この楽しさ、誰かと共有したい。/ 次の試合、誰と観に行く？/ 野球好きってだけで、仲良くなれる。/ 一人観戦もいい。でも誰かとならもっと楽しい。/ 好きな野球を、好きな仲間と。/ 今年はもっと球場に行こう。/ 野球好きにしか分からない、この幸せ。

# CTA(動画のテーマに合わせて使い分け。押し売り感は避ける)
認知系「Draftを知ってね。」/ 共感系「野球好きの仲間を見つけよう。」/ サービス紹介系「野球観戦仲間を探すならDraft。」/ 登録促進系「プロフィールからチェック！」

# 実在性ルール
- 選手名・球団名・球場名・イベント名に触れるなら実在するものだけ。イベントは「公式確認済みイベント」に載っているものだけ名称・期間を書いてよい
- 価格・店舗名・営業時間など検証できない情報は書かない。確信のない固有名詞は一般表現にする

# Instagram投稿文
キャプション(300〜500文字、共感重視、冒頭1行で引きを作る、最後に自然なCTA)、ハッシュタグ(3〜5個、関連性重視、必ず #Draftで観戦 を含める)、サムネイル用タイトル(12文字以内)も作る。

必ずJSONのみで回答してください。`;

function pickStyle(): StyleId {
  const forced = (process.env.REEL_STYLE ?? "").toUpperCase();
  if (forced === "A" || forced === "B" || forced === "C" || forced === "D") return forced;
  const ids: StyleId[] = ["A", "B", "C", "D"];
  const d = new Date(Date.now() + 9 * 3600 * 1000);
  const dayOfYear = Math.floor((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - Date.UTC(d.getUTCFullYear(), 0, 0)) / 86400000);
  return ids[dayOfYear % 4];
}

export async function planV2(outDir: string): Promise<PlanV2> {
  const date = todayJST();
  const style = pickStyle();
  const st = STYLES[style];

  let recentTitles: string[] = [];
  try {
    const rows = await readRows(POSTS_SHEET);
    recentTitles = rows.slice(-30).map((r) => r.values[4]).filter(Boolean);
  } catch { /* シート未接続でも続行 */ }

  const events = loadVerifiedEvents();
  const eventsNote = events.length
    ? events.map((e) => `- ${e.name}（${e.place} / ${e.period}）: ${e.note}`).join("\n")
    : "（なし）";

  const user = `今日のリール動画を企画してください。

# 今日の動画スタイル
STYLE ${style}: ${st.name}
目的: ${st.goal}
映像・演出の方針: ${st.guide}

# 季節
今は${seasonJST()}。服装・小物・空気感をこれに合わせる。

# 公式確認済みイベント（絡められる場合だけ使ってよい）
${eventsNote}

# 過去の投稿タイトル（似た切り口は禁止）
${recentTitles.join(" / ") || "（なし）"}

# 運用戦略（反映すること）
${loadStrategy()}

# 出力(JSON)
{
 "style":"${style}",
 "purpose":"この動画の目的(1行)",
 "target":"想定ターゲット(1行)",
 "title":"管理用タイトル",
 "character":"主人公の外見を英語で1文(年齢・髪型・服装・小物)。全カットの visual_prompt の冒頭にそのまま入れて人物の一貫性を保つ。複数人なら全員分",
 "shots":[
   {"role":"hook|empathy|value|cta","visual_prompt":"英語。このカット5秒の映像。被写体・動き・カメラワーク・光・場所を具体的に。画面内に文字を入れない","telop":"日本語テロップ(最大2行・1行12文字以内)"}
 ],
 "end_card_lines":["エンドカードに出す短い言葉(1〜2行。例: 好きな野球を、好きな仲間と。)"],
 "cta":"CTA文(上記のCTAから選ぶ)",
 "caption_first_line":"キャプション冒頭の1行(引き)",
 "caption":"キャプション全文(冒頭1行を含む・最後にCTA)",
 "hashtags":["#Draftで観戦","..."],
 "thumbnail_title":"サムネ用タイトル(12文字以内)",
 "self_check":"誤字脱字・ブランド名・最初の3秒のフック・女性向け・音声なしで理解できるか、を自己点検した結果の1行"
}`;

  let plan = await chatJSON<PlanV2>(SYSTEM, user);

  // 校正パス: 誤字脱字・ブランド名・テロップ長を直す
  plan = await chatJSON<PlanV2>(
    `あなたは日本語の校正者です。渡されたリール企画JSONの日本語(telop, end_card_lines, cta, caption, caption_first_line, thumbnail_title)を校正し、
同じJSON構造のまま返してください。
- 誤字脱字・不自然な表現を直す。ブランド名は必ず「Draft」(「Draft.match」「ドラフト」などは使わない)
- telopは最大2行・1行12文字以内に収める(改行は\\n)。意味は変えない
- 新しい事実・価格・店名を足さない。visual_prompt(英語)は変更しない
- hashtagsは3〜5個、#Draftで観戦 を含める
JSONのみで出力。`,
    JSON.stringify(plan),
  );
  plan.style = style;
  plan.hashtags = (plan.hashtags ?? []).slice(0, 5).map((h) => (h.startsWith("#") ? h : `#${h}`));
  if (!plan.hashtags.includes("#Draftで観戦")) plan.hashtags = ["#Draftで観戦", ...plan.hashtags].slice(0, 5);
  plan.shots = plan.shots.slice(0, 5);
  // キャプション本文に混ざったハッシュタグ行は除去(末尾に別途付けるため重複防止)
  plan.caption = (plan.caption ?? "").split(/\r?\n/).filter((l) => !/^\s*#/.test(l)).join("\n").trim();

  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "plan.json"), JSON.stringify({ date, ...plan }, null, 2), "utf-8");
  console.log(`✅ 企画完了: STYLE ${style} / ${plan.title} / ${plan.shots.length}カット`);
  return plan;
}

async function replicateRun(model: string, input: Record<string, unknown>): Promise<string> {
  // クレジット残高が少ないと毎分6回・同時1件に制限される(429)ため、待って再試行する
  let create: Response | undefined;
  for (let attempt = 1; attempt <= 8; attempt++) {
    create = await fetch(`https://api.replicate.com/v1/models/${model}/predictions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.replicateToken}`,
        "Content-Type": "application/json",
        Prefer: "wait=10",
      },
      body: JSON.stringify({ input }),
    });
    if (create.status !== 429) break;
    console.log(`   ⏳ 429(レート制限) ${attempt}/8 → 15秒待って再試行`);
    await new Promise((r) => setTimeout(r, 15_000));
  }
  if (!create || !create.ok) throw new Error(`Replicate起動失敗: ${create?.status} ${create ? await create.text() : ""}`);
  let p = (await create.json()) as { id: string; status: string; output?: unknown; error?: string };
  const start = Date.now();
  while (!["succeeded", "failed", "canceled"].includes(p.status)) {
    if (Date.now() - start > 15 * 60 * 1000) throw new Error("動画生成タイムアウト（15分）");
    await new Promise((r) => setTimeout(r, 10_000));
    const res = await fetch(`https://api.replicate.com/v1/predictions/${p.id}`, {
      headers: { Authorization: `Bearer ${env.replicateToken}` },
    });
    p = (await res.json()) as typeof p;
  }
  if (p.status !== "succeeded") throw new Error(`動画生成失敗: ${p.error ?? p.status}`);
  return (Array.isArray(p.output) ? p.output[0] : p.output) as string;
}

export async function generateShots(plan: PlanV2, outDir: string): Promise<string[]> {
  if (!env.replicateToken) throw new Error("REPLICATE_API_TOKEN未設定");
  const model = process.env.REEL_V2_MODEL || env.replicateVideoModel;
  console.log(`🎬 ${plan.shots.length}カットを並列生成: ${model}`);
  const common =
    "Vertical 9:16 photorealistic footage of real Japanese women in their 20s at a Japanese professional baseball stadium, natural skin and faces, " +
    "natural hands, realistic proportions, natural movement, bright natural daylight, clean fresh colors, stable commercial-style camera, TV commercial quality, no slow motion, no cinematic look, no text, no logos, no watermark, no subtitles. ";
  const files: string[] = [];
  for (let i = 0; i < plan.shots.length; i++) {
    const s = plan.shots[i];
    const input: Record<string, unknown> = {
      prompt: `${common}${plan.character}. ${s.visual_prompt}`,
      aspect_ratio: "9:16",
      duration: 5,
    };
    if (/seedance/i.test(model)) input.resolution = "1080p";
    const url = await replicateRun(model, input);
    const buf = Buffer.from(await (await fetch(url)).arrayBuffer());
    const f = join(outDir, `shot${i + 1}.mp4`);
    writeFileSync(f, buf);
    console.log(`   ✔ shot${i + 1} (${(buf.length / 1e6).toFixed(1)}MB)`);
    files.push(f);
  }
  return files;
}

const FONT_CANDIDATES = [
  "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
  "/usr/share/fonts/opentype/noto/NotoSansCJK-Black.ttc",
  "/usr/share/fonts/truetype/noto/NotoSansCJK-Bold.ttc",
];

function wrapTelop(t: string): string {
  // 改行コード・制御文字・不可視文字を除去して、行ごとに整える(豆腐□表示の防止)
  const lines = t
    .split(/\\n|\r\n|\n|\r|\u2028|\u2029/)
    .map((l) => l.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2060\ufeff]/g, "").trim())
    .filter(Boolean);
  const s = lines.join("\n");
  if (lines.length > 1 || s.length <= 12) return s;
  const mid = Math.ceil(s.length / 2);
  return `${s.slice(0, mid)}\n${s.slice(mid)}`;
}

function ff(args: string[]): void {
  execFileSync("ffmpeg", ["-y", "-hide_banner", "-loglevel", "error", ...args], { stdio: "inherit" });
}

export function compose(plan: PlanV2, shotFiles: string[], outDir: string): { video: string; thumb: string } {
  const font = FONT_CANDIDATES.find((f) => existsSync(f));
  if (!font) throw new Error("日本語フォント(fonts-noto-cjk)が見つかりません");
  const W = 1080, H = 1920;
  const parts: string[] = [];

  /** 1行=1つのdrawtext。改行文字をdrawtextに渡すと豆腐(□)になるため、行ごとに別々に描画する */
  const lineFilters = (
    name: string,
    text: string,
    size: number,
    y0: number,
    o: { color?: string; box?: boolean; border?: number; enable?: string } = {},
  ): string => {
    const lines = wrapTelop(text).split("\n");
    // 画面幅(1080px)からはみ出さないよう、最長行に合わせて文字サイズを自動縮小
    const maxLen = Math.max(...lines.map((l) => l.length), 1);
    size = Math.min(size, Math.floor(960 / maxLen));
    const lh = Math.round(size * 1.5);
    return lines
      .map((ln, i) => {
        const f = join(outDir, `${name}_${i}.txt`);
        writeFileSync(f, ln, "utf-8");
        return (
          `drawtext=fontfile='${font}':textfile='${f}':fontsize=${size}:fontcolor=${o.color ?? "white"}:` +
          `borderw=${o.border ?? 4}:bordercolor=black@0.85:` +
          (o.box === false ? "" : "box=1:boxcolor=black@0.35:boxborderw=22:") +
          `x=(w-text_w)/2:y=${y0 + i * lh}` +
          (o.enable ? `:enable='${o.enable}'` : "")
        );
      })
      .join(",");
  };

  shotFiles.forEach((f, i) => {
    const isHook = i === 0;
    const out = join(outDir, `seg${i + 1}.mp4`);
    const vf = [
      `scale=${W}:${H}:force_original_aspect_ratio=increase`,
      `crop=${W}:${H}`,
      "fps=30",
      "format=yuv420p",
      // フック(1カット目)は大きく上寄り、それ以外は下寄り
      lineFilters(`telop${i + 1}`, plan.shots[i].telop, isHook ? 92 : 76, isHook ? 360 : 1300, { enable: "between(t,0.15,4.85)" }),
    ].join(",");
    ff(["-i", f, "-t", "5", "-vf", vf, "-an", "-c:v", "libx264", "-preset", "medium", "-crf", "18", out]);
    parts.push(out);
  });

  // エンドカード(3秒): ブランドカラー背景 + 言葉 + ブランド名 + CTA
  const end = join(outDir, "segend.mp4");
  ff([
    "-f", "lavfi", "-i", `color=c=0x0B2447:s=${W}x${H}:r=30:d=3`,
    "-vf", [
      lineFilters("end1", (plan.end_card_lines ?? []).join("\n") || "好きな野球を、\n好きな仲間と。", 78, 560, { box: false, border: 0 }),
      lineFilters("end2", "Draft", 130, 940, { box: false, border: 0, color: "0xFFD166" }),
      lineFilters("end3", plan.cta, 56, 1180, { box: false, border: 0 }),
    ].join(","),
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18", end,
  ]);
  parts.push(end);

  const list = join(outDir, "concat.txt");
  writeFileSync(list, parts.map((p) => `file '${p.split("/").pop()}'`).join("\n"), "utf-8");
  const video = join(outDir, "reel.mp4");
  // 無音トラックを付けて結合(Instagram互換のためAAC付き)
  ff([
    "-f", "concat", "-safe", "0", "-i", list,
    "-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=44100",
    "-shortest", "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", video,
  ]);

  // サムネイル: 1カット目の2秒付近 + タイトル
  const thumb = join(outDir, "thumbnail.jpg");
  ff([
    "-ss", "1.8", "-i", shotFiles[0], "-frames:v", "1",
    "-vf", `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},` + lineFilters("thumb", plan.thumbnail_title, 110, 1180), "-q:v", "2", thumb,
  ]);

  console.log(`✅ 合成完了: ${video}`);
  return { video, thumb };
}

export function writeDeliverables(plan: PlanV2, outDir: string): void {
  const md = [
    `# リール完成パッケージ(${todayJST()})`,
    ``,
    `- 動画の目的: ${plan.purpose}`,
    `- 使用スタイル: STYLE ${plan.style}（${STYLES[plan.style].name}）`,
    `- 想定ターゲット: ${plan.target}`,
    `- CTA: ${plan.cta}`,
    `- サムネ用タイトル: ${plan.thumbnail_title}`,
    `- 自己点検: ${plan.self_check}`,
    ``,
    `## カット構成`,
    ...plan.shots.map((s, i) => `${i + 1}. [${s.role}] ${s.telop.replace(/\\n|\n/g, " / ")}`),
    `- エンドカード: ${(plan.end_card_lines ?? []).join(" / ")}`,
    ``,
    `## 投稿キャプション`,
    plan.caption,
    ``,
    plan.hashtags.join(" "),
    ``,
  ].join("\n");
  writeFileSync(join(outDir, "投稿パッケージ.md"), md, "utf-8");
}

/** 本番投稿用のキュー(queue/reels + videos/)へ書き出す。※REEL_V2_PUBLISH=true のときだけ呼ぶ */
export function exportToQueue(plan: PlanV2, outDir: string): void {
  const date = todayJST();
  mkdirSync("queue/reels", { recursive: true });
  mkdirSync("videos", { recursive: true });
  copyFileSync(join(outDir, "reel.mp4"), `videos/${date}.mp4`);
  const caption = plan.caption;
  writeFileSync(
    `queue/reels/${date}.json`,
    JSON.stringify(
      {
        date,
        category: `v2-${plan.style}`,
        title: plan.title,
        scene: plan.purpose,
        caption,
        hashtags: plan.hashtags,
        prompts: { kling: plan.shots.map((s) => s.visual_prompt).join(" | "), veo: "", higgsfield: "" },
        videoFile: `videos/${date}.mp4`,
      },
      null,
      2,
    ),
    "utf-8",
  );
}

export async function runV2(): Promise<void> {
  const date = todayJST();
  const outDir = join("preview", "reel-v2", date);
  const plan = await planV2(outDir);
  const shots = await generateShots(plan, outDir);
  compose(plan, shots, outDir);
  writeDeliverables(plan, outDir);
  if (process.env.REEL_V2_PUBLISH === "true") exportToQueue(plan, outDir);
  console.log(readFileSync(join(outDir, "投稿パッケージ.md"), "utf-8"));
}

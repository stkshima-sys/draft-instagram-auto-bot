import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { todayJST } from "../config/env.js";
import { chatJSON } from "../lib/openai.js";
import { readRows, POSTS_SHEET } from "../lib/sheets.js";
import { loadVerifiedEvents } from "../research/weekly.js";

export const SERIES_FILE = "prompts/今週の編成.json";

export interface SeriesSlot {
  date: string;
  no: number;
  topic: string;
}

export interface SeriesPlan {
  week_start: string; // その週の月曜日
  theme: string; // 連載シリーズ名
  carousel: SeriesSlot[];
  reel: SeriesSlot[];
}

/** JSTで今週の月曜日(YYYY-MM-DD)を返す */
export function mondayOfWeekJST(): string {
  const now = new Date(Date.now() + 9 * 3600 * 1000);
  const day = now.getUTCDay(); // 0=日
  const diff = day === 0 ? 6 : day - 1;
  now.setUTCDate(now.getUTCDate() - diff);
  return now.toISOString().slice(0, 10);
}

/** 今日の連載割当てを返す（編成が無い・今週分でない・該当日なしならnull） */
export function loadSeriesFor(date: string, kind: "carousel" | "reel"): { theme: string; no: number; topic: string } | null {
  if (!existsSync(SERIES_FILE)) return null;
  try {
    const plan = JSON.parse(readFileSync(SERIES_FILE, "utf-8")) as SeriesPlan;
    if (plan.week_start !== mondayOfWeekJST()) return null; // 先週の編成は使わない
    const slot = plan[kind]?.find((s) => s.date === date);
    return slot ? { theme: plan.theme, no: slot.no, topic: slot.topic } : null;
  } catch {
    return null;
  }
}

/**
 * 編成表の生成（毎週月曜）: リサーチと改善方針をもとに今週の連載テーマを決め、
 * 曜日ごとの具体的なトピック（カルーセル＋リール）を割り当てる。
 * 既に今週分があればスキップ。投稿済みの日は割当てから除外する。
 */
export async function generateSeries(): Promise<void> {
  const monday = mondayOfWeekJST();
  if (existsSync(SERIES_FILE)) {
    try {
      const cur = JSON.parse(readFileSync(SERIES_FILE, "utf-8")) as SeriesPlan;
      if (cur.week_start === monday) {
        console.log(`⏭ 今週の編成は作成済み: ${cur.theme}`);
        return;
      }
    } catch { /* 壊れていれば作り直す */ }
  }

  const today = todayJST();
  // 今週の残り日程（今日を含むが、今日分が既に生成/投稿済みなら除外）
  const dates: string[] = [];
  const base = new Date(`${monday}T00:00:00Z`);
  for (let i = 0; i < 7; i++) {
    const d = new Date(base.getTime() + i * 24 * 3600 * 1000).toISOString().slice(0, 10);
    if (d < today) continue;
    if (d === today && (existsSync(`posted/carousel/${d}.json`) || existsSync(`queue/carousel/${d}.json`))) continue;
    dates.push(d);
  }
  if (dates.length === 0) {
    console.log("⏭ 今週の残り日程がないため編成をスキップ");
    return;
  }

  const research = existsSync("prompts/リサーチ最新.md")
    ? readFileSync("prompts/リサーチ最新.md", "utf-8") : "（調査なし）";
  const policy = existsSync("prompts/改善方針.md")
    ? readFileSync("prompts/改善方針.md", "utf-8") : "（なし）";

  let recentTitles: string[] = [];
  try {
    const rows = await readRows(POSTS_SHEET);
    recentTitles = rows.slice(-40).map((r) => r.values[4]).filter(Boolean);
  } catch { /* シート未接続でも続行 */ }

  const skeleton = {
    theme: "シリーズ名（15文字以内）",
    carousel: dates.map((d, i) => ({ date: d, no: i + 1, topic: "この回のカルーセルの具体的トピック" })),
    reel: dates.map((d, i) => ({ date: d, no: i + 1, topic: "この回のリールの具体的トピック" })),
  };

  const plan = await chatJSON<SeriesPlan>(
    `あなたはInstagram運用会社の編成プランナーです。野球観戦仲間マッチング「Draft」公式アカウント
（ターゲット: 18〜30歳の野球好き女性）の1週間の連載企画を立てます。必ずJSONのみで回答してください。`,
    `今週の連載シリーズを企画してください。

# ルール
- theme: 今週1週間を貫く連載シリーズ名（15文字以内。例:「観戦デビュー完全講座」「球場グルメ巡り」）。
  リサーチのトレンド（季節・時事）を反映し、過去の投稿タイトルと被らない新鮮な切り口にする
- carousel: 各日のカルーセル回のトピック。第1回から順に積み上がる構成（基礎→応用→まとめ/Draft訴求）。
  各トピックは具体的に（「席選び」ではなく「初心者が失敗しない内野席の選び方」のように）
- reel: 各日のリール回のトピック。同じシリーズテーマに沿った、動画映えする内容（Vlog風・あるある・紹介系）
- カルーセルとリールで同日に全く同じトピックは避ける（関連はOK）
- 実在性ルール: 架空の選手名・チーム名・イベントを前提にしない。価格・売店名は使わない

# 公式確認済みイベント（実在確認済み。連載トピックに組み込んでよい。リスト外のイベントは使わない）
${loadVerifiedEvents().map((e) => `- ${e.name}（${e.place} / ${e.period}）: ${e.note}`).join("\n") || "（なし）"}

# 市場リサーチ
${research.slice(0, 3000)}

# 改善方針
${policy.slice(0, 2000)}

# 過去の投稿タイトル（これらと似た切り口のテーマは避ける）
${recentTitles.join(" / ") || "（なし）"}

# 出力形式（dateとnoはこのまま変えず、themeとtopicだけ埋める）
${JSON.stringify(skeleton, null, 2)}`,
  );

  plan.week_start = monday;
  writeFileSync(SERIES_FILE, JSON.stringify(plan, null, 2), "utf-8");

  const md = `# 今週の編成 ${monday}〜

## 連載: ${plan.theme}

| 日付 | カルーセル | リール |
|---|---|---|
${dates.map((d) => {
    const c = plan.carousel.find((s) => s.date === d);
    const r = plan.reel.find((s) => s.date === d);
    return `| ${d} | 第${c?.no}回 ${c?.topic ?? "-"} | 第${r?.no}回 ${r?.topic ?? "-"} |`;
  }).join("\n")}
`;
  writeFileSync("prompts/今週の編成.md", md, "utf-8");
  console.log(`✅ 編成表を作成: 連載「${plan.theme}」（${dates.length}日分）`);
}

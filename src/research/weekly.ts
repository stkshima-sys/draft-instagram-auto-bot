import { mkdirSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { todayJST } from "../config/env.js";
import { factCheckJSON } from "../lib/openai.js";
import { ensureSheet, appendRows } from "../lib/sheets.js";

export const RESEARCH_SHEET = "Research_Weekly";
const RESEARCH_HEADER = ["日付", "区分", "内容"] as const;

interface ResearchReport {
  trends: { topic: string; detail: string }[];
  competitors: { name: string; insight: string }[];
  buzz_formats: { format: string; why: string }[];
  action_ideas: string[];
}

export interface VerifiedEvent {
  name: string; // イベント名（公式名称）
  place: string; // 球団・球場・場所
  period: string; // 開催期間（公式発表どおり）
  source_url: string; // 根拠となる公式URL
  note: string; // 女子ファン向けの見どころ1行
}

export const EVENTS_FILE = "prompts/確認済みイベント.json";

/** 公式確認済みイベントを読み込む（8日より古いリストは使わない） */
export function loadVerifiedEvents(): VerifiedEvent[] {
  if (!existsSync(EVENTS_FILE)) return [];
  try {
    const data = JSON.parse(readFileSync(EVENTS_FILE, "utf-8")) as { updated: string; events: VerifiedEvent[] };
    const age = (Date.now() - new Date(`${data.updated}T00:00:00+09:00`).getTime()) / (24 * 3600 * 1000);
    return age <= 8 && Array.isArray(data.events) ? data.events : [];
  } catch {
    return [];
  }
}

/**
 * 公式発表済みイベントの収集（毎週月曜）: Web検索で球団・球場の公式サイトから
 * 実在確認できたイベントだけをリスト化する。投稿生成はこのリストにあるイベントだけ
 * 名称・期間を書いてよい（リスト外は従来どおり断定禁止）。
 */
export async function collectEvents(): Promise<void> {
  const date = todayJST();
  if (existsSync(EVENTS_FILE)) {
    try {
      const cur = JSON.parse(readFileSync(EVENTS_FILE, "utf-8")) as { updated: string };
      if (cur.updated === date) {
        console.log("⏭ 今日のイベント収集は実行済みのためスキップします");
        return;
      }
    } catch { /* 壊れていれば作り直す */ }
  }

  const res = await factCheckJSON<{ events: VerifiedEvent[] }>(
    `あなたは日本のプロ野球イベント情報のリサーチャーです。Web検索を使い、
現在公式に発表・開催中・開催予定のイベントを調査してください。今日は${date}です。
必ず球団公式サイト・球場公式サイト・イベント公式サイトを根拠とし、
公式情報で確認できたものだけをJSONで報告してください。`,
    `18〜30歳の野球好き女性が興味を持ちそうな、公式発表済みのイベントを5〜10件集めてください。

対象: 球団ファンフェスタ、球場イベント、球場グルメイベント、コラボカフェ、
POP UPストア、展示イベント、春季キャンプの見学情報 など

ルール:
- 公式サイトで確認できたイベントのみ。source_urlは公式ドメインのURLにする
- 既に終了したイベントは含めない（開催中か、今日以降に開催されるものだけ）
- periodは公式発表どおりに書く（不明確なら「公式サイト参照」と書く）
- 価格・チケット代は書かない
- 確認できるイベントが少なければ件数が少なくてもよい。1件も無ければ空配列

JSON形式:
{"events":[{"name":"...","place":"...","period":"...","source_url":"https://...","note":"女子ファン向け見どころ1行"}]}`,
  );

  const events = res?.events?.filter((e) => e.name && e.source_url) ?? [];
  writeFileSync(EVENTS_FILE, JSON.stringify({ updated: date, events }, null, 2), "utf-8");
  console.log(`✅ 公式確認済みイベント: ${events.length}件を保存（${EVENTS_FILE}）`);

  if (events.length > 0) {
    await ensureSheet(RESEARCH_SHEET, RESEARCH_HEADER);
    await appendRows(RESEARCH_SHEET, [[
      date,
      "公式イベント",
      events.map((e) => `• ${e.name}（${e.place} / ${e.period}）${e.note}`).join("\n"),
    ]]);
  }
}

/**
 * リサーチ部: 毎週月曜、Web検索で市場調査を行い
 * 1) research/リサーチ_日付.md に保存（記録用）
 * 2) prompts/リサーチ最新.md を上書き（週次分析・改善方針に自動反映）
 * 3) Research_Weekly シートに追記（ユーザー閲覧用）
 * 検索が失敗した週はスキップして他の処理を止めない。
 */
export async function weeklyResearch(): Promise<void> {
  const date = todayJST();
  if (existsSync(join("research", `リサーチ_${date}.md`))) {
    console.log("⏭ 今日のリサーチは実行済みのためスキップします");
    return;
  }

  const report = await factCheckJSON<ResearchReport>(
    `あなたはInstagram運用会社の「リサーチ部」のアナリストです。Web検索を使って
日本のプロ野球×女性ファン向けInstagram運用のための市場調査を行い、JSONのみで報告してください。
今日の日付は${date}です。今がシーズン中かオフシーズンかを考慮してください。`,
    `以下の3つを調査してください。

1. trends: 直近1〜2週間の日本のプロ野球・野球ファン界隈の話題（SNSで話題のニュース、
   イベント、ストーブリーグ、キャンプ情報など）。野球好き女性(18〜30歳)が反応しそうなものを3〜5件
2. competitors: Instagramの野球系・スポーツ観戦系・女性向けアカウントで最近伸びている
   投稿の傾向を3〜5件（アカウント名が分かれば記載、分からなければ傾向のみ）
3. buzz_formats: ジャンルを問わず、今Instagramで伸びているカルーセル・リールの
   フォーマットや演出を3〜5件（例: ○○系の構成、フックの型）

最後に action_ideas として、野球観戦仲間マッチング「Draft」の公式アカウント
（ターゲット: 18〜30歳の野球好き女性）が来週の投稿に活かせる具体案を5件挙げてください。

確信が持てない情報は書かず、検索で確認できたことだけを書いてください。

JSON形式:
{"trends":[{"topic":"...","detail":"..."}],"competitors":[{"name":"...","insight":"..."}],"buzz_formats":[{"format":"...","why":"..."}],"action_ideas":["..."]}`,
  );

  if (!report || !Array.isArray(report.trends)) {
    console.warn("⚠ リサーチ部: 今週の調査結果を取得できなかったためスキップします");
    return;
  }

  const md = `# 市場リサーチ（リサーチ部） ${date}

## 今週のトレンド
${report.trends.map((t) => `- **${t.topic}**: ${t.detail}`).join("\n")}

## 競合・類似アカウントの動向
${(report.competitors ?? []).map((c) => `- **${c.name}**: ${c.insight}`).join("\n")}

## 今伸びている投稿フォーマット
${(report.buzz_formats ?? []).map((b) => `- **${b.format}**: ${b.why}`).join("\n")}

## 来週への提案
${(report.action_ideas ?? []).map((a) => `- ${a}`).join("\n")}
`;

  mkdirSync("research", { recursive: true });
  writeFileSync(join("research", `リサーチ_${date}.md`), md, "utf-8");
  writeFileSync(join("prompts", "リサーチ最新.md"), md, "utf-8");
  console.log(`✅ リサーチ部: 調査レポート保存（research/リサーチ_${date}.md）`);

  await ensureSheet(RESEARCH_SHEET, RESEARCH_HEADER);
  const section = (lines: string[]) => lines.join("\n");
  await appendRows(RESEARCH_SHEET, [
    [date, "トレンド", section(report.trends.map((t) => `• ${t.topic}: ${t.detail}`))],
    ["", "競合動向", section((report.competitors ?? []).map((c) => `• ${c.name}: ${c.insight}`))],
    ["", "バズ形式", section((report.buzz_formats ?? []).map((b) => `• ${b.format}: ${b.why}`))],
    ["", "来週への提案", section((report.action_ideas ?? []).map((a) => `• ${a}`))],
  ]);
  console.log("✅ リサーチ部: Research_Weeklyシートへ追記しました");
}

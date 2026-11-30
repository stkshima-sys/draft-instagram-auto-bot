import { readFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { todayJST } from "../config/env.js";
import { ensureSheet, appendRows, readRows } from "../lib/sheets.js";

export const OFFICE_SHEET = "Weekly_Office";
const OFFICE_HEADER = ["日付", "項目", "内容"] as const;

interface Ops {
  tokenLastRenewed: string;
  tokenValidDays: number;
  tokenWarnDays: number;
}

function readOps(): Ops {
  return JSON.parse(readFileSync("config/ops.json", "utf-8")) as Ops;
}

/** ファイル先頭からn行だけ抜き出す（シートのセルを長くしすぎないため） */
function head(path: string, n: number): string {
  if (!existsSync(path)) return "（なし）";
  return readFileSync(path, "utf-8").split("\n").slice(0, n).join("\n").trim();
}

/** 既に同じタイトルのオープンIssueがあれば作らない */
async function createIssueOnce(title: string, body: string): Promise<void> {
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  if (!token || !repo) {
    console.log("⏭ GITHUB_TOKEN/GITHUB_REPOSITORYが無いためIssue作成をスキップ（ローカル実行）");
    return;
  }
  const api = `https://api.github.com/repos/${repo}/issues`;
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "Content-Type": "application/json",
  };
  const existing = (await (await fetch(`${api}?state=open&per_page=50`, { headers })).json()) as {
    title: string;
  }[];
  if (Array.isArray(existing) && existing.some((i) => i.title === title)) {
    console.log(`⏭ 同名のオープンIssueが既にあるためスキップ: ${title}`);
    return;
  }
  const res = await fetch(api, { method: "POST", headers, body: JSON.stringify({ title, body }) });
  if (!res.ok) throw new Error(`Issue作成に失敗: ${res.status} ${await res.text()}`);
  console.log(`✅ 秘書: タスクIssueを作成しました: ${title}`);
}

/**
 * 秘書: 毎週月曜、各部署の状況をまとめた「社内報」を作成する。
 * 1) office/社内報_日付.md に保存
 * 2) Weekly_Office シートに追記（ユーザー閲覧用）
 * 3) 対応が必要なタスク（トークン期限・稼働率低下）があればGitHub Issueで通知
 */
export async function secretaryReport(): Promise<void> {
  const date = todayJST();
  if (existsSync(join("office", `社内報_${date}.md`))) {
    console.log("⏭ 今日の社内報は作成済みのためスキップします");
    return;
  }
  const ops = readOps();

  // --- トークン期限チェック ---
  const renewed = new Date(`${ops.tokenLastRenewed}T00:00:00+09:00`);
  const expires = new Date(renewed.getTime() + ops.tokenValidDays * 24 * 3600 * 1000);
  const daysLeft = Math.floor((expires.getTime() - Date.now()) / (24 * 3600 * 1000));
  const expiresStr = expires.toISOString().slice(0, 10);
  const tokenLine = `期限 ${expiresStr}（残り${daysLeft}日）`;

  // --- クリエイティブ部: 投稿稼働（Weekly_Healthの最新行） ---
  let healthLine = "（データなし）";
  let uptimePct = 100;
  try {
    const health = await readRows("Weekly_Health");
    const last = health[health.length - 1]?.values;
    if (last) {
      healthLine = `カルーセル ${last[1]}/7件、リール ${last[2]}/7件（稼働率 ${last[4]}）`;
      uptimePct = Number(String(last[4]).replace("%", "")) || 100;
    }
  } catch { /* シート未作成でも続行 */ }

  // --- 経営数値: フォロワー推移（Account_Dailyの直近8日） ---
  let followerLine = "（データなし）";
  try {
    const acct = await readRows("Account_Daily");
    const recent = acct.slice(-8);
    if (recent.length >= 2) {
      const first = Number(recent[0].values[1]) || 0;
      const last = Number(recent[recent.length - 1].values[1]) || 0;
      const diff = last - first;
      followerLine = `${last}人（1週間で${diff >= 0 ? "+" : ""}${diff}人）`;
    }
  } catch { /* 続行 */ }

  // --- 各部署の報告ハイライト ---
  const research = head("prompts/リサーチ最新.md", 12);
  const policy = head("prompts/改善方針.md", 10);

  // --- タスク洗い出し ---
  const tasks: string[] = [];
  if (daysLeft <= ops.tokenWarnDays) {
    tasks.push(
      `Instagramトークンの更新（${tokenLine}）。手順: Business Suite → システムユーザー draft-bot → トークンを生成 → デスクトップにtoken.txt保存 → チャットで「保存した」と言う`,
    );
  }
  if (uptimePct < 80) {
    tasks.push(`投稿稼働率が${uptimePct}%に低下しています。チャットで「失敗を確認して」と伝えてください`);
  }

  const md = `# 社内報 ${date}（秘書）

## クリエイティブ部（投稿）
${healthLine}

## 経営数値（フォロワー）
${followerLine}

## リサーチ部（今週の調査ハイライト）
${research}

## 今週の戦略（改善方針より）
${policy}

## システム
- Instagramトークン: ${tokenLine}

## 今週のタスク
${tasks.length > 0 ? tasks.map((t) => `- [ ] ${t}`).join("\n") : "- なし（全システム正常）"}
`;

  mkdirSync("office", { recursive: true });
  writeFileSync(join("office", `社内報_${date}.md`), md, "utf-8");
  console.log(`✅ 秘書: 社内報を保存（office/社内報_${date}.md）`);

  await ensureSheet(OFFICE_SHEET, OFFICE_HEADER);
  await appendRows(OFFICE_SHEET, [
    [date, "投稿稼働", healthLine],
    ["", "フォロワー", followerLine],
    ["", "トークン期限", tokenLine],
    ["", "リサーチ", research],
    ["", "今週のタスク", tasks.length > 0 ? tasks.map((t) => `• ${t}`).join("\n") : "なし（全システム正常）"],
  ]);
  console.log("✅ 秘書: Weekly_Officeシートへ追記しました");

  if (tasks.length > 0) {
    await createIssueOnce(
      `【秘書】今週の要対応タスク（${date}）`,
      `@stkshima-sys\n\n秘書からの週次報告です。以下の対応をお願いします。\n\n${tasks.map((t) => `- [ ] ${t}`).join("\n")}\n\n詳細は社内報（office/社内報_${date}.md）とスプレッドシートのWeekly_Officeシートを確認してください。`,
    );
  }
}

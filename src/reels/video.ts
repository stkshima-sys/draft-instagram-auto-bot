import { readFileSync, existsSync, mkdirSync, writeFileSync, renameSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { env, todayJST } from "../config/env.js";
import type { ReelPlan } from "./generate.js";
import { checkVideoFrames } from "./textcheck.js";

const MAX_ATTEMPTS = 3;
const NO_TEXT =
  "Important: the women have empty hands resting on their laps, wearing plain solid-color clothes " +
  "without any print or pattern. Only the women, plain stadium seats, sky and field, softly out of focus. " +
  "No objects, no signs, no writing anywhere. Upright vertical framing.";

/**
 * Replicate API経由でAI動画を生成する（任意機能）。
 * REPLICATE_API_TOKEN 未設定時はスキップし、queue内の英語プロンプトを使って
 * 手動でKling/Veo/Higgsfieldから生成 → videos/YYYY-MM-DD.mp4 に置く運用になる。
 */
export async function generateVideo(): Promise<boolean> {
  const date = todayJST();
  const queuePath = join("queue/reels", `${date}.json`);
  if (!existsSync(queuePath)) {
    console.log("⏭ 今日のリール企画がありません");
    return false;
  }
  const plan = JSON.parse(readFileSync(queuePath, "utf-8")) as ReelPlan;
  const outPath = join("videos", `${date}.mp4`);

  if (existsSync(outPath)) {
    console.log(`⏭ 動画は既に存在: ${outPath}`);
    return true;
  }
  if (!env.replicateToken) {
    console.log("⏭ REPLICATE_API_TOKEN未設定のため動画自動生成をスキップ（手動生成モード）");
    console.log(`   Kling用プロンプト:\n${plan.prompts.kling}`);
    return false;
  }

  // AIは看板などの文字を正しく描けないため、生成後にコマを検品し、不合格なら作り直す
  mkdirSync("videos", { recursive: true });
  const tmpPath = join("videos", `${date}.tmp.mp4`);
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    console.log(`🎬 Replicateで動画生成開始(${attempt}/${MAX_ATTEMPTS}): ${env.replicateVideoModel}`);
    writeFileSync(tmpPath, await requestVideo(`${plan.prompts.kling}\n\n${NO_TEXT}`));
    const check = await checkVideoFrames(tmpPath);
    if (check.ok) {
      renameSync(tmpPath, outPath);
      console.log(`✅ 動画生成完了: ${outPath}`);
      return true;
    }
    console.log(`⚠ 検品で不合格: ${check.reason}`);
    // 試作時だけ、不合格の映像も見比べられるように残す
    if (process.env.KEEP_REJECTED) renameSync(tmpPath, join("videos", `rejected-${attempt}.mp4`));
    else unlinkSync(tmpPath);
  }
  throw new Error(`${MAX_ATTEMPTS}回作り直しても文字の写り込みが消えないため、投稿を見送ります`);
}

async function requestVideo(prompt: string): Promise<Buffer> {
  const input = { prompt, aspect_ratio: "9:16", duration: 10 };
  const create = await fetch(
    `https://api.replicate.com/v1/models/${env.replicateVideoModel}/predictions`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.replicateToken}`,
        "Content-Type": "application/json",
        Prefer: "wait=10",
      },
      body: JSON.stringify({ input }),
    },
  );
  if (!create.ok) throw new Error(`Replicate起動失敗: ${create.status} ${await create.text()}`);
  let prediction = (await create.json()) as { id: string; status: string; output?: unknown; error?: string };

  // ポーリング（最大15分）
  const start = Date.now();
  while (!["succeeded", "failed", "canceled"].includes(prediction.status)) {
    if (Date.now() - start > 15 * 60 * 1000) throw new Error("動画生成タイムアウト（15分）");
    await new Promise((r) => setTimeout(r, 15_000));
    const res = await fetch(`https://api.replicate.com/v1/predictions/${prediction.id}`, {
      headers: { Authorization: `Bearer ${env.replicateToken}` },
    });
    prediction = (await res.json()) as typeof prediction;
    console.log(`   status: ${prediction.status}`);
  }
  if (prediction.status !== "succeeded") {
    throw new Error(`動画生成失敗: ${prediction.error ?? prediction.status}`);
  }

  const url = Array.isArray(prediction.output) ? prediction.output[0] : (prediction.output as string);
  const video = await fetch(url as string);
  return Buffer.from(await video.arrayBuffer());
}

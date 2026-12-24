import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import OpenAI from "openai";
import { env } from "../config/env.js";

const SYSTEM = `あなたはSNS投稿前の動画検品係です。渡される画像は1本の縦型動画から抜き出したコマです。
スマホで何気なく見た人が「文字がおかしい」「向きがおかしい」と気づくかどうかで判定します。
不合格にするのは次の場合だけです。
- 手前や画面の目立つ位置に、大きな文字や文字のような模様がある(看板・横断幕・ポスター・紙・ボード・服・バッグ・カップ・画面など。
  文字1文字の高さが画像の高さの3%以上が目安。意味が通っていても不合格)
- 映像全体や人物が横倒し・上下逆さになっている
次のものは球場の風景として自然なので合格にします。
- 遠くの電光掲示板、スタンドや外野の広告帯、座席番号など、小さくて読もうとしなければ目に入らない文字
JSONのみで回答: {"ok":true|false,"reason":"日本語で1行"}`;

/** 動画から2秒ごとのコマを抜き出し、文字化けの元になる文字や横倒しがないか確認する。 */
export async function checkVideoFrames(videoPath: string): Promise<{ ok: boolean; reason: string }> {
  const dir = mkdtempSync(join(tmpdir(), "reel-check-"));
  try {
    execFileSync("ffmpeg", [
      "-loglevel", "error", "-i", videoPath,
      "-vf", "fps=1/2,scale=720:-2", "-frames:v", "8", join(dir, "%02d.jpg"),
    ]);
    const frames = readdirSync(dir).sort();
    if (frames.length === 0) throw new Error("動画からコマを抜き出せませんでした");

    const client = new OpenAI({ apiKey: env.openaiApiKey });
    const res = await client.chat.completions.create({
      model: process.env.OPENAI_TEXT_MODEL ?? "gpt-4.1",
      response_format: { type: "json_object" },
      temperature: 0,
      messages: [
        { role: "system", content: SYSTEM },
        {
          role: "user",
          content: frames.map((f) => ({
            type: "image_url" as const,
            image_url: { url: `data:image/jpeg;base64,${readFileSync(join(dir, f)).toString("base64")}` },
          })),
        },
      ],
    });
    const out = JSON.parse(res.choices[0]?.message?.content ?? "{}") as { ok?: boolean; reason?: string };
    return { ok: out.ok === true, reason: out.reason ?? "判定できませんでした" };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

import { generateSeries } from "../planner/series.js";

try {
  await generateSeries();
} catch (e) {
  console.error("❌ 編成表の生成失敗:", (e as Error).message);
  process.exit(1);
}

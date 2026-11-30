import { collectEvents } from "../research/weekly.js";

try {
  await collectEvents();
} catch (e) {
  console.error("❌ イベント収集失敗:", (e as Error).message);
  process.exit(1);
}

import { weeklyResearch } from "../research/weekly.js";

try {
  await weeklyResearch();
} catch (e) {
  console.error("❌ リサーチ部の調査失敗:", (e as Error).message);
  process.exit(1);
}

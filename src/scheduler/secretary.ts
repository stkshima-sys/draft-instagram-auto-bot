import { secretaryReport } from "../office/secretary.js";

try {
  await secretaryReport();
} catch (e) {
  console.error("❌ 秘書レポート失敗:", (e as Error).message);
  process.exit(1);
}

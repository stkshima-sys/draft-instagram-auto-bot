import { checkVideoFrames } from "../src/reels/textcheck.js";

for (const f of ["prev/videos/rejected-1.mp4", "prev/videos/rejected-2.mp4", "prev/videos/rejected-3.mp4", "videos/2026-12-18.mp4", "videos/2026-12-19.mp4"]) {
  const r = await checkVideoFrames(f);
  console.log(`CHECK ${f} ${r.ok ? "OK" : "NG"} ${r.reason}`);
}

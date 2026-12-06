import "dotenv/config";

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`環境変数 ${name} が設定されていません`);
  return v;
}

export const env = {
  openaiApiKey: required("OPENAI_API_KEY"),
  igAccessToken: required("INSTAGRAM_ACCESS_TOKEN"),
  igBusinessAccountId: required("INSTAGRAM_BUSINESS_ACCOUNT_ID"),
  facebookPageId: process.env.FACEBOOK_PAGE_ID ?? "",
  sheetsId: required("GOOGLE_SHEETS_ID"),
  serviceAccountJson: required("GOOGLE_SERVICE_ACCOUNT_JSON"),
  mediaBaseUrl: required("MEDIA_BASE_URL").replace(/\/$/, ""),
  replicateToken: process.env.REPLICATE_API_TOKEN ?? "",
  replicateVideoModel: process.env.REPLICATE_VIDEO_MODEL ?? "kwaivgi/kling-v2.1",
  draftUrl: process.env.DRAFT_URL ?? "https://Draft.match",
};

export const GRAPH_API = "https://graph.facebook.com/v23.0";

/** JSTの今日の日付 YYYY-MM-DD */
export function todayJST(): string {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

/** JSTの現在時刻 HH:mm */
export function nowJST(): string {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(11, 16);
}

/** 現在月に合った季節感の説明（画像・動画プロンプトの服装指定用） */
export function seasonJST(): string {
  const m = Number(todayJST().slice(5, 7));
  if (m >= 3 && m <= 5) return `${m}月・春（薄手カーディガン、シャツ、デニム、スニーカーなど春の私服）`;
  if (m >= 6 && m <= 8) return `${m}月・夏（Tシャツ、ワンピース、キャップ、サンダルなど夏の私服）`;
  if (m >= 9 && m <= 11) return `${m}月・秋（ニット、ジャケット、ロングスカートなど秋の私服）`;
  return `${m}月・冬（コート、ニット、マフラーなど冬の私服。屋内ドームのシーンでは上着を脱いだ暖かい室内コーデもOK）`;
}

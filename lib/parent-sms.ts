// How every automated parent text opens and closes. The sending number can't
// receive replies, so the footer points families at Coach David's own line.
export const PARENT_SMS_PREFIX = "⚽ David's Soccer Training";
export const PARENT_SMS_SUFFIX =
  "Questions? Text or call Coach David at 720-612-2979 (replies to this number aren't seen).";
export const GOOGLE_REVIEW_URL = "https://g.page/r/CbrmGhQt_77aEAI/review";

export function wrapParentSms(lines: string[]): string {
  const body = lines.map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean);
  return [PARENT_SMS_PREFIX, ...body, PARENT_SMS_SUFFIX].join("\n");
}

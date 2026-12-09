// Gemini REST 호출 주소를 한곳에서 관리한다. (서버 전용)
// 모델이 단종·교체될 때는 코드 수정 없이 Vercel 환경변수 GEMINI_MODEL만 바꾸면 된다.

const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta";

export const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";

/**
 * "생각 단계를 거의 안 거치고 바로 답하게" 하는 설정. 모델마다 받는 값이 달라서 한 곳에서만 정한다.
 *  · thinkingBudget:0 는 3.5 flash-lite 가 HTTP 400 으로 거부, thinkingLevel:"minimal" 은 3.8 flash 가 거부
 *  · thinkingLevel:"low" 는 2.5·3.5 lite·3.6·3.8 모두 허용 (2026-12 확인)
 */
export const GEMINI_QUICK_THINKING = { thinkingLevel: "low" } as const;

/** generateContent 호출 주소 */
export function geminiGenerateUrl(apiKey: string): string {
  return `${GEMINI_BASE}/models/${GEMINI_MODEL}:generateContent?key=${apiKey}`;
}

/** 사용 가능한 모델 목록 조회 주소 */
export function geminiListModelsUrl(apiKey: string): string {
  return `${GEMINI_BASE}/models?key=${apiKey}`;
}

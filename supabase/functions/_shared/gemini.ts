// Edge Function 공용 Gemini 모델 설정 — 모델명을 여기 한 곳에서만 관리한다.
// 모델이 단종·교체될 때는 코드 수정 없이 Supabase 시크릿 GEMINI_MODEL만 바꾸면 된다.
//   npx supabase secrets set GEMINI_MODEL=<모델명> --project-ref pdnumzklfckhdepdpmwi
// (웹 쪽 src/lib/gemini.ts 와 같은 환경변수 이름·같은 기본값을 쓴다. 바꿀 땐 둘 다 맞출 것)

export const GEMINI_MODEL = Deno.env.get("GEMINI_MODEL") || "gemini-2.5-flash";

/**
 * "생각 단계를 거의 안 거치고 바로 답하게" 하는 설정. 모델마다 받는 값이 달라서 한 곳에서만 정한다.
 *  · thinkingBudget:0 는 3.5 flash-lite 가 HTTP 400 으로 거부, thinkingLevel:"minimal" 은 3.8 flash 가 거부
 *  · thinkingLevel:"low" 는 2.5·3.5 lite·3.6·3.8 모두 허용 (2026-12 확인)
 */
export const GEMINI_QUICK_THINKING = { thinkingLevel: "low" } as const;

/** generateContent 호출 주소 */
export function geminiGenerateUrl(apiKey: string): string {
  return `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${apiKey}`;
}

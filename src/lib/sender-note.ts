import type { SupabaseClient } from "@supabase/supabase-js";

// 인사말 박스 맨 아래에 붙는 발신 안내 문구. 설정 탭에서 운영팀이 바꿀 수 있고, 비워 두면 이 기본 문구를 쓴다.
export const DEFAULT_SENDER_NOTE = "* EZ LETTER는 AXDX팀에서 발송되었습니다.";

/** 저장된 문구(없으면 null). sender_note 컬럼이 아직 없으면(마이그레이션 전) supported:false로 알려 준다. */
export async function loadSenderNote(supabase: SupabaseClient): Promise<{ note: string | null; supported: boolean }> {
  const { data, error } = await supabase.from("newsletter_cron_settings").select("sender_note").limit(1).maybeSingle();
  if (error) return { note: null, supported: !/sender_note/.test(error.message) };
  const note = typeof data?.sender_note === "string" && data.sender_note.trim() ? data.sender_note.trim() : null;
  return { note, supported: true };
}

/** 메일에 실제로 쓸 문구 — 저장된 값이 없으면 기본 문구 */
export async function getSenderNote(supabase: SupabaseClient): Promise<string> {
  return (await loadSenderNote(supabase)).note ?? DEFAULT_SENDER_NOTE;
}

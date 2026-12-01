import type { SupabaseClient } from "@supabase/supabase-js";

// 인사말 박스 맨 아래에 붙는 발신 안내 문구. 설정 탭에서 운영팀이 바꾸거나 끌 수 있고, 비워 두면 이 기본 문구를 쓴다.
export const DEFAULT_SENDER_NOTE = "* EZ LETTER는 AXDX팀에서 발송되었습니다.";

export type SenderNoteSetting = {
  note: string | null;          // 직접 고친 문구 (없으면 null → 기본 문구)
  enabled: boolean;             // 메일에 표시할지 (기본 켜짐)
  supported: boolean;           // 문구 컬럼(sender_note)이 있는지
  toggleSupported: boolean;     // 켜기/끄기 컬럼(sender_note_enabled)이 있는지
};

/** 저장된 설정. 컬럼이 아직 없으면(마이그레이션 전) 있는 만큼만 읽고 나머지는 기본값으로 동작한다. */
export async function loadSenderNote(supabase: SupabaseClient): Promise<SenderNoteSetting> {
  const table = supabase.from("newsletter_cron_settings");
  const full = await table.select("sender_note, sender_note_enabled").limit(1).maybeSingle();
  if (!full.error) {
    const raw = full.data?.sender_note;
    return { note: typeof raw === "string" && raw.trim() ? raw.trim() : null, enabled: full.data?.sender_note_enabled !== false, supported: true, toggleSupported: true };
  }
  const old = await supabase.from("newsletter_cron_settings").select("sender_note").limit(1).maybeSingle();
  if (!old.error) {
    const raw = old.data?.sender_note;
    return { note: typeof raw === "string" && raw.trim() ? raw.trim() : null, enabled: true, supported: true, toggleSupported: false };
  }
  return { note: null, enabled: true, supported: false, toggleSupported: false };
}

/** 메일에 실제로 쓸 문구 — 꺼져 있으면 null(표시 안 함), 저장된 값이 없으면 기본 문구 */
export async function getSenderNote(supabase: SupabaseClient): Promise<string | null> {
  const s = await loadSenderNote(supabase);
  return s.enabled ? (s.note ?? DEFAULT_SENDER_NOTE) : null;
}

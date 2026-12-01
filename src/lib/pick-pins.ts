import type { SupabaseClient } from "@supabase/supabase-js";

// 이번 호 Pick 행사를 운영팀이 직접 고른 목록. 설정 컬럼(pick_pins)이 없으면(마이그레이션 전) 자동 선정으로만 동작한다.
export type PickPins = { ids: string[]; at: string | null; supported: boolean };

export const PICK_PINS_MIGRATION = "20261202090000_add_newsletter_pick_pins.sql";

/** 저장된 지정 목록(효력 여부와 무관하게 그대로) */
export async function loadPickPins(supabase: SupabaseClient): Promise<PickPins> {
  const { data, error } = await supabase.from("newsletter_cron_settings").select("pick_pins").limit(1).maybeSingle();
  if (error) return { ids: [], at: null, supported: false };
  const raw = data?.pick_pins as { ids?: unknown; at?: unknown } | null | undefined;
  const ids = Array.isArray(raw?.ids) ? (raw!.ids as unknown[]).filter((x): x is string => typeof x === "string") : [];
  return { ids, at: typeof raw?.at === "string" ? raw.at : null, supported: true };
}

/** 지금 효력이 있는 지정 목록 — 지정한 뒤 발송된 호가 있으면 이미 쓰인 것이라 비어 있는 것으로 본다 */
export async function activePickPinIds(supabase: SupabaseClient): Promise<string[]> {
  const pins = await loadPickPins(supabase);
  if (!pins.supported || pins.ids.length === 0) return [];
  if (pins.at) {
    const { data } = await supabase.from("newsletter_issues").select("sent_at").in("status", ["sent", "partial"]).order("sent_at", { ascending: false }).limit(1);
    const lastSent = data?.[0]?.sent_at as string | undefined;
    if (lastSent && new Date(lastSent).getTime() > new Date(pins.at).getTime()) return [];
  }
  return pins.ids;
}

/** 지정 목록 저장. ids 가 null 이면 지정을 풀고 자동 선정으로 되돌린다. */
export async function savePickPins(supabase: SupabaseClient, ids: string[] | null): Promise<{ ok: true } | { ok: false; error: string }> {
  const value = ids && ids.length > 0 ? { ids, at: new Date().toISOString() } : null;
  const { data: existing, error: readError } = await supabase.from("newsletter_cron_settings").select("id").limit(1).maybeSingle();
  if (readError) return { ok: false, error: /pick_pins/.test(readError.message) ? `DB 마이그레이션(${PICK_PINS_MIGRATION})을 먼저 실행해 주세요.` : readError.message };
  const { error } = existing
    ? await supabase.from("newsletter_cron_settings").update({ pick_pins: value }).eq("id", existing.id)
    : await supabase.from("newsletter_cron_settings").insert({ pick_pins: value });
  if (error) return { ok: false, error: /pick_pins/.test(error.message) ? `DB 마이그레이션(${PICK_PINS_MIGRATION})을 먼저 실행해 주세요.` : error.message };
  return { ok: true };
}

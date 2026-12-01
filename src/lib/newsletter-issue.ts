import type { SupabaseClient } from "@supabase/supabase-js";

// 이 호가 어떻게 만들어졌는지: 수동 발송 / 자동 발송(크론) / HTML 다운로드 기록. 예약 발송은 예약 테이블이 따로 알려준다.
export type SendMethod = "manual" | "auto" | "download";

/**
 * newsletter_issues에 새 호를 기록한다. send_method 컬럼이 아직 없으면(마이그레이션 전) 그 값만 빼고 다시 시도해서
 * 발송 자체는 절대 막히지 않게 한다.
 */
export async function insertIssue(supabase: SupabaseClient, row: Record<string, unknown>, method: SendMethod) {
  const first = await supabase.from("newsletter_issues").insert({ ...row, send_method: method }).select("id").single();
  if (first.error && /send_method/i.test(first.error.message)) {
    return await supabase.from("newsletter_issues").insert(row).select("id").single();
  }
  return first;
}

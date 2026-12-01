import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { getGmailAccount } from "@/lib/gmail-sender";

// 뉴스레터 발신 Gmail 연동 상태 — 연결된 계정 주소가 들어가므로 관리자만 조회할 수 있다.
export async function GET() {
  const unauth = await requireAdmin();
  if (unauth) return unauth;

  const supabase = createAdminClient();
  const { data } = await supabase
    .from("gmail_tokens")
    .select("refresh_token, updated_at")
    .eq("id", "singleton")
    .single();

  const connected = !!data?.refresh_token;
  // 토큰이 저장돼 있어도 취소·만료됐을 수 있어서 실제로 한 번 확인한다
  const account = connected ? await getGmailAccount() : { email: null, healthy: false };

  return NextResponse.json({
    connected,
    healthy: account.healthy,
    email: account.email,
    updated_at: data?.updated_at ?? null,
  });
}

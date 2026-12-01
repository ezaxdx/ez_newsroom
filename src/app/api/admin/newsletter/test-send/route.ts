import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { sendNewsletterViaGmail } from "@/lib/gmail-sender";
import { SITE_URL, NEWSLETTER_NAME } from "@/lib/config";
import { getSenderEmail } from "@/lib/server-config";

export const maxDuration = 30;

const EMAIL_RE = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;

// 테스트 발송 — 지금 미리보기 그대로 한 명에게만 보낸다. 발송 이력·로그·수신자 명단은 건드리지 않는다.
export async function POST(req: NextRequest) {
  const unauth = await requireAdmin();
  if (unauth) return unauth;

  const body = await req.json().catch(() => null) as { to?: string; html?: string; subject?: string } | null;
  const to = body?.to?.trim() ?? "";
  const subject = body?.subject?.trim() ?? "";
  const html = body?.html ?? "";

  if (!EMAIL_RE.test(to) || to.length > 254) return NextResponse.json({ error: "받는 주소를 확인해주세요." }, { status: 400 });
  if (!html.trim() || html.length > 2_000_000) return NextResponse.json({ error: "미리보기를 먼저 만들어주세요." }, { status: 400 });
  if (!subject || /[\r\n]/.test(subject) || subject.length > 300) return NextResponse.json({ error: "제목을 확인해주세요." }, { status: 400 });

  // 발송과 같은 후처리: localhost → 운영 주소. 수신자별 자리표시자는 테스트용 값으로 채운다.
  const testHtml = html
    .replace(/https?:\/\/localhost:\d+/g, SITE_URL)
    .replaceAll("__EZ_UNSUB_ID__", "test")
    .replaceAll("__EZ_ISSUE_ID__", "test");

  try {
    const result = await sendNewsletterViaGmail({
      fromName: NEWSLETTER_NAME, fromEmail: getSenderEmail(), subject: `[테스트] ${subject}`, html: testHtml, recipients: [to],
    });
    if (result.total_sent !== 1) {
      return NextResponse.json({ error: result.results[0]?.error_message ?? "테스트 발송에 실패했어요." }, { status: 502 });
    }
    return NextResponse.json({ ok: true, to });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "테스트 발송에 실패했어요." }, { status: 500 });
  }
}

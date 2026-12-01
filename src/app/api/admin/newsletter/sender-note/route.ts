import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { DEFAULT_SENDER_NOTE, loadSenderNote } from "@/lib/sender-note";

export const dynamic = "force-dynamic";

// 인사말 박스 아래 안내 문구 (운영팀이 설정 탭에서 수정)
export async function GET() {
  const unauth = await requireAdmin();
  if (unauth) return unauth;
  const { note, supported } = await loadSenderNote(createAdminClient());
  return NextResponse.json({ note, default: DEFAULT_SENDER_NOTE, supported });
}

export async function PUT(req: NextRequest) {
  const unauth = await requireAdmin();
  if (unauth) return unauth;

  const body = await req.json().catch(() => null) as { note?: string | null } | null;
  const note = typeof body?.note === "string" && body.note.trim() ? body.note.trim() : null; // 비우면 기본 문구
  if (note && (note.length > 200 || /[\r\n]/.test(note))) return NextResponse.json({ error: "문구는 한 줄, 200자 이내로 적어 주세요." }, { status: 400 });

  const supabase = createAdminClient();
  const { data: existing, error: readError } = await supabase.from("newsletter_cron_settings").select("id").limit(1).maybeSingle();
  if (readError) return NextResponse.json({ error: "설정을 읽지 못했어요." }, { status: 500 });

  const { error } = existing
    ? await supabase.from("newsletter_cron_settings").update({ sender_note: note }).eq("id", existing.id)
    : await supabase.from("newsletter_cron_settings").insert({ sender_note: note });
  if (error) {
    const needsMigration = /sender_note/.test(error.message);
    return NextResponse.json({ error: needsMigration ? "DB 마이그레이션(20261201100000_add_sender_note.sql)을 먼저 실행해 주세요." : error.message }, { status: 500 });
  }
  return NextResponse.json({ ok: true, note });
}

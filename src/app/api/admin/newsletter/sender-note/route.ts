import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { DEFAULT_SENDER_NOTE, loadSenderNote } from "@/lib/sender-note";

export const dynamic = "force-dynamic";

const MIGRATION = "20261201110000_sender_note_columns.sql";

// 인사말 박스 아래 안내 문구 (운영팀이 설정 탭에서 수정·켜기/끄기)
export async function GET() {
  const unauth = await requireAdmin();
  if (unauth) return unauth;
  const s = await loadSenderNote(createAdminClient());
  return NextResponse.json({ ...s, default: DEFAULT_SENDER_NOTE });
}

export async function PUT(req: NextRequest) {
  const unauth = await requireAdmin();
  if (unauth) return unauth;

  const body = await req.json().catch(() => null) as { note?: string | null; enabled?: boolean } | null;
  const update: Record<string, unknown> = {};
  if (body && "note" in body) {
    const note = typeof body.note === "string" && body.note.trim() ? body.note.trim() : null; // 비우면 기본 문구
    if (note && (note.length > 200 || /[\r\n]/.test(note))) return NextResponse.json({ error: "문구는 한 줄, 200자 이내로 적어 주세요." }, { status: 400 });
    update.sender_note = note;
  }
  if (body && typeof body.enabled === "boolean") update.sender_note_enabled = body.enabled;
  if (Object.keys(update).length === 0) return NextResponse.json({ error: "바꿀 내용이 없어요." }, { status: 400 });

  const supabase = createAdminClient();
  const { data: existing, error: readError } = await supabase.from("newsletter_cron_settings").select("id").limit(1).maybeSingle();
  if (readError) return NextResponse.json({ error: "설정을 읽지 못했어요." }, { status: 500 });

  const { error } = existing
    ? await supabase.from("newsletter_cron_settings").update(update).eq("id", existing.id)
    : await supabase.from("newsletter_cron_settings").insert(update);
  if (error) {
    const needsMigration = /sender_note/.test(error.message);
    return NextResponse.json({ error: needsMigration ? `DB 마이그레이션(${MIGRATION})을 먼저 실행해 주세요.` : error.message }, { status: 500 });
  }
  return NextResponse.json({ ok: true, ...update });
}

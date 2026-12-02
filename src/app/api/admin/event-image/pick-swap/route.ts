import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadScoringContext } from "@/lib/event-score-context";
import { selectEvents } from "@/lib/newsletter-content";
import { loadPickPins, savePickPins } from "@/lib/pick-pins";
import { PICK_SWAP_ENABLED } from "@/lib/feature-flags";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

// 이번 호 Pick 한 칸을 다른 행사로 바꾼다. 나머지 칸은 지금 보이는 그대로 고정해서, 바꾼 뒤에 자동 선정이 흔들리지 않게 한다.
export async function POST(req: NextRequest) {
  const unauth = await requireAdmin();
  if (unauth) return unauth;
  if (!PICK_SWAP_ENABLED) return NextResponse.json({ error: "Pick 행사 교체 기능은 현재 꺼져 있어요." }, { status: 403 });

  const body = await req.json().catch(() => null) as { replace_id?: string; with_id?: string } | null;
  if (!body?.replace_id || !body?.with_id) return NextResponse.json({ error: "바꿀 행사와 새 행사를 골라 주세요." }, { status: 400 });

  const supabase = createAdminClient();
  const pins = await loadPickPins(supabase);
  if (!pins.supported) return NextResponse.json({ error: "DB 마이그레이션(20261202090000_add_newsletter_pick_pins.sql)을 먼저 실행해 주세요." }, { status: 409 });

  const { data: target } = await supabase.from("convention_events").select("id, is_published").eq("id", body.with_id).maybeSingle();
  if (!target || !target.is_published) return NextResponse.json({ error: "공개 중인 행사만 고를 수 있어요." }, { status: 400 });

  const scoring = await loadScoringContext(supabase);
  const { featuredRaw } = await selectEvents(supabase, { today: new Date(), scoring });
  const ids = featuredRaw.map((e) => e.id);
  if (!ids.includes(body.replace_id)) return NextResponse.json({ error: "지금 Pick 에 없는 행사예요. 화면을 새로고침해 주세요." }, { status: 400 });
  if (ids.includes(body.with_id)) return NextResponse.json({ error: "이미 Pick 에 들어 있는 행사예요." }, { status: 400 });

  const next = ids.map((id) => (id === body.replace_id ? body.with_id! : id));
  const saved = await savePickPins(supabase, next);
  if (!saved.ok) return NextResponse.json({ error: saved.error }, { status: 500 });
  return NextResponse.json({ ok: true, ids: next });
}

// 직접 지정을 풀고 자동 선정으로 되돌린다.
export async function DELETE() {
  const unauth = await requireAdmin();
  if (unauth) return unauth;
  const saved = await savePickPins(createAdminClient(), null);
  if (!saved.ok) return NextResponse.json({ error: saved.error }, { status: 500 });
  return NextResponse.json({ ok: true });
}

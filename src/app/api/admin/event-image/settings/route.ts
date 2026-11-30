import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { DEFAULT_CROP_CRITERIA, loadCropCriteria } from "@/lib/event-image";

export const dynamic = "force-dynamic";

// 이미지 자르기 기준 문장(AI에게 주는 기준). 바꿀 수 있는 것은 문장뿐이고 응답 형식은 코드에 고정돼 있다.
export async function GET() {
  const unauth = await requireAdmin();
  if (unauth) return unauth;
  const { prompt, supported } = await loadCropCriteria(createAdminClient());
  return NextResponse.json({ prompt, default: DEFAULT_CROP_CRITERIA, supported });
}

export async function PUT(req: NextRequest) {
  const unauth = await requireAdmin();
  if (unauth) return unauth;

  const body = await req.json().catch(() => null) as { prompt?: string | null } | null;
  const prompt = typeof body?.prompt === "string" && body.prompt.trim() ? body.prompt.trim() : null;
  if (prompt && prompt.length > 2000) return NextResponse.json({ error: "기준 문장은 2000자 이내로 적어 주세요." }, { status: 400 });

  const supabase = createAdminClient();
  const { data: existing, error: readError } = await supabase.from("newsletter_cron_settings").select("id").limit(1).maybeSingle();
  if (readError) return NextResponse.json({ error: "설정을 읽지 못했어요." }, { status: 500 });

  const { error } = existing
    ? await supabase.from("newsletter_cron_settings").update({ image_crop_prompt: prompt }).eq("id", existing.id)
    : await supabase.from("newsletter_cron_settings").insert({ image_crop_prompt: prompt });
  if (error) {
    const needsMigration = /image_crop_prompt/.test(error.message);
    return NextResponse.json({ error: needsMigration ? "DB 마이그레이션(20261130090000_add_event_image_crop.sql)을 먼저 실행해 주세요." : error.message }, { status: 500 });
  }
  return NextResponse.json({ ok: true, prompt });
}

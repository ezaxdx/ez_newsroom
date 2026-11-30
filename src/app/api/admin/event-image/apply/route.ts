import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { createAdminClient } from "@/lib/supabase/admin";
import type { ImageMeta } from "@/lib/event-image-shared";

// 행사의 이미지를 저장한다: image_url(필수) + 자르는 위치(image_crop) + 검사 결과(image_meta).
// 마이그레이션 전이라 새 컬럼이 없으면 image_url만 저장하고 saved_crop=false로 알린다.
export async function POST(req: NextRequest) {
  const unauth = await requireAdmin();
  if (unauth) return unauth;

  const b = await req.json().catch(() => null) as {
    event_id?: string; image_url?: string; crop?: number | null; crop_changed?: boolean; auto_offset?: number | null;
    reason?: string | null; meta?: ImageMeta; width?: number; height?: number;
  } | null;
  if (!b?.event_id) return NextResponse.json({ error: "event_id가 필요해요." }, { status: 400 });
  if (!b.image_url || !/^https?:\/\//i.test(b.image_url)) return NextResponse.json({ error: "이미지 주소를 확인해 주세요." }, { status: 400 });
  const crop = typeof b.crop === "number" && Number.isFinite(b.crop) ? Math.min(100, Math.max(0, Math.round(b.crop))) : null;

  const supabase = createAdminClient();
  const meta: ImageMeta = {
    ...(b.meta ?? {}),
    url: b.image_url,
    crop_for: crop != null ? b.image_url : null,
    crop_reason: crop != null ? (b.reason ?? null) : null,
  };

  let savedCrop = true;
  let { error } = await supabase.from("convention_events").update({ image_url: b.image_url, image_crop: crop, image_meta: meta }).eq("id", b.event_id);
  if (error && /image_crop|image_meta/.test(error.message)) {
    savedCrop = false;
    ({ error } = await supabase.from("convention_events").update({ image_url: b.image_url }).eq("id", b.event_id));
  }
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // 사용자가 AI 제안 위치를 직접 옮겼으면 사례로 남긴다(다음 AI 제안에 참고). 테이블이 없으면 조용히 건너뜀.
  if (savedCrop && b.crop_changed && crop != null && typeof b.auto_offset === "number" && Math.abs(crop - b.auto_offset) >= 3) {
    await supabase.from("image_crop_cases").insert({
      event_id: b.event_id, image_url: b.image_url, width: b.width ?? meta.w ?? null, height: b.height ?? meta.h ?? null,
      auto_offset: b.auto_offset, final_offset: crop, reason: b.reason ?? null,
    });
  }
  return NextResponse.json({ ok: true, saved_crop: savedCrop });
}

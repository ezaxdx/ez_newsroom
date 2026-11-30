import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { inspectImage } from "@/lib/event-image";
import type { ImageMeta, ImageSource } from "@/lib/event-image-shared";

export const maxDuration = 60;

// 이미지 한 장을 검사한다: 규격 판정 + AI가 자르는 위치·이미지 속 연도를 확인.
// persist=true이고 그 이미지가 행사의 현재 image_url이면 검사 결과(image_meta)를 저장해 다음부터 다시 묻지 않는다.
export async function POST(req: NextRequest) {
  const unauth = await requireAdmin();
  if (unauth) return unauth;

  const body = await req.json().catch(() => null) as { event_id?: string; url?: string; event_name?: string; start_date?: string; persist?: boolean; source?: ImageSource } | null;
  if (!body?.url || !/^https?:\/\//i.test(body.url)) return NextResponse.json({ error: "이미지 주소를 확인해 주세요." }, { status: 400 });

  const supabase = createAdminClient();
  const result = await inspectImage(supabase, { url: body.url, eventName: body.event_name, startDate: body.start_date, source: body.source });
  if (!result.ok) return NextResponse.json(result, { status: 200 });

  if (body.persist && body.event_id && result.meta) {
    const { data: cur, error } = await supabase.from("convention_events").select("image_url, image_meta").eq("id", body.event_id).maybeSingle();
    if (!error && cur && cur.image_url === body.url) {
      const prev = (cur.image_meta ?? {}) as ImageMeta;
      // 수동 위치 정보(crop_for 등)는 그대로 두고 검사 결과만 갱신
      await supabase.from("convention_events").update({ image_meta: { ...prev, ...result.meta, crop_for: prev.crop_for ?? null, crop_reason: prev.crop_reason ?? null } }).eq("id", body.event_id);
    }
  }
  return NextResponse.json(result);
}

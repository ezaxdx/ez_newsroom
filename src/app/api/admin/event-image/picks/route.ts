import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadScoringContext } from "@/lib/event-score-context";
import { selectEvents } from "@/lib/newsletter-content";
import { activePickPinIds, loadPickPins } from "@/lib/pick-pins";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

// 이번 호에 나갈 Pick 행사(미리보기·발송과 같은 선정 로직)와 각 행사의 이미지 설정을 돌려준다.
export async function GET() {
  const unauth = await requireAdmin();
  if (unauth) return unauth;

  const supabase = createAdminClient();
  const scoring = await loadScoringContext(supabase);
  const { featuredRaw } = await selectEvents(supabase, { today: new Date(), scoring });
  const ids = featuredRaw.map((e) => e.id);

  // 자르는 위치·검사 결과 컬럼은 마이그레이션 후에만 있다 — 없으면 supported=false로 알린다
  let supported = true;
  const extra = new Map<string, { image_crop: number | null; image_meta: unknown }>();
  if (ids.length > 0) {
    const { data, error } = await supabase.from("convention_events").select("id, image_crop, image_meta").in("id", ids);
    if (error) supported = false;
    else for (const r of data ?? []) extra.set(r.id as string, { image_crop: (r.image_crop as number | null) ?? null, image_meta: r.image_meta ?? null });
  }

  const picks = featuredRaw.map((e) => ({
    id: e.id, event_name: e.event_name, start_date: e.start_date, end_date: e.end_date, venue: e.venue, website: e.website,
    image_url: e.image_url,
    image_crop: extra.get(e.id)?.image_crop ?? null,
    image_meta: extra.get(e.id)?.image_meta ?? null,
  }));
  // 운영팀이 직접 고른 행사 id — 화면에서 "직접 지정" 표시와 "자동으로 되돌리기"에 쓴다
  const pinned = await activePickPinIds(supabase);
  const pinSupported = (await loadPickPins(supabase)).supported;
  return NextResponse.json({ picks, supported, pinned, pinSupported });
}

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { normalizeFooterBanners, type FooterBannerItem } from "@/lib/footer-banners";

// 뉴스레터 하단 상시 배너 — 발송마다 고르는 게 아니라, 켜 둔 배너가 다음 발송부터 계속 노출된다.
// 여러 개를 등록해 두되 한 번에 하나만 켤 수 있다(PUT 에서 강제).
// GET: 목록 / PUT: { banners: [...] } 전체 목록을 통째로 저장
export async function GET() {
  const unauth = await requireAdmin();
  if (unauth) return unauth;

  const supabase = createAdminClient();
  const { data: settings } = await supabase
    .from("curation_settings").select("newsletter_footer_banner").limit(1).single();

  return NextResponse.json({ data: normalizeFooterBanners(settings?.newsletter_footer_banner) });
}

export async function PUT(req: NextRequest) {
  const unauth = await requireAdmin();
  if (unauth) return unauth;

  let body: { banners?: unknown };
  try { body = await req.json(); }
  catch { return NextResponse.json({ error: "Invalid JSON" }, { status: 400 }); }
  if (!Array.isArray(body.banners)) return NextResponse.json({ error: "banners 배열이 필요합니다." }, { status: 400 });

  // 한 번에 하나만 노출 — 켜진 배너가 여러 개 들어오면 맨 앞 하나만 남기고 끈다
  let seenOn = false;
  const banners: FooterBannerItem[] = normalizeFooterBanners({ banners: body.banners }).map((b) => {
    if (!b.enabled) return b;
    if (seenOn) return { ...b, enabled: false };
    seenOn = true;
    return b;
  });

  const supabase = createAdminClient();
  const { data: existing } = await supabase
    .from("curation_settings").select("id").limit(1).single();
  if (!existing?.id) return NextResponse.json({ error: "curation_settings를 찾을 수 없습니다." }, { status: 500 });

  const { error } = await supabase
    .from("curation_settings").update({ newsletter_footer_banner: { banners } }).eq("id", existing.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ data: banners });
}

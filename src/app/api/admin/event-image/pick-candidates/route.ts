import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadScoringContext } from "@/lib/event-score-context";
import { scoreEvent } from "@/lib/event-score";
import { selectEvents } from "@/lib/newsletter-content";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

// Pick 행사를 바꿀 때 고를 수 있는 후보 — 공개 중인 앞으로의 대표 행사(동시개최 부속 제외)를 점수 순으로. 지금 Pick 에 들어 있는 행사는 뺀다.
export async function GET(req: NextRequest) {
  const unauth = await requireAdmin();
  if (unauth) return unauth;

  const q = (new URL(req.url).searchParams.get("q") ?? "").trim().toLowerCase();
  const supabase = createAdminClient();
  const today = new Date();
  const todayStr = today.toISOString().split("T")[0];
  const until = new Date(today.getTime() + 120 * 24 * 60 * 60 * 1000).toISOString().split("T")[0];

  const scoring = await loadScoringContext(supabase);
  const { featuredRaw } = await selectEvents(supabase, { today, scoring });
  const current = new Set(featuredRaw.map((e) => e.id));

  const { data } = await supabase.from("convention_events")
    .select("id, event_name, event_name_en, start_date, end_date, venue, organizer, category, industry, image_url, is_ezpmp_pick")
    .eq("is_published", true).neq("is_concurrent", true)
    .gte("start_date", todayStr).lte("start_date", until)
    .order("start_date", { ascending: true }).limit(400);

  const rows = (data ?? [])
    .filter((e) => !current.has(e.id as string))
    .filter((e) => !q || `${e.event_name ?? ""} ${e.venue ?? ""} ${e.organizer ?? ""}`.toLowerCase().includes(q))
    .map((e) => ({
      id: e.id as string,
      event_name: (e.event_name as string) ?? "",
      start_date: e.start_date as string,
      end_date: (e.end_date as string | null) ?? null,
      venue: (e.venue as string | null) ?? null,
      organizer: (e.organizer as string | null) ?? null,
      has_image: !!e.image_url,
      is_pick: !!e.is_ezpmp_pick,
      score: scoreEvent({
        event_name: (e.event_name as string) ?? "", event_name_en: (e.event_name_en as string | null) ?? null, category: (e.category as string | null) ?? null,
        industry: (e.industry as string | null) ?? null, organizer: (e.organizer as string | null) ?? null, venue: (e.venue as string) ?? "", start_date: (e.start_date as string) ?? todayStr,
      }, today, scoring),
    }))
    .sort((a, b) => b.score - a.score || a.start_date.localeCompare(b.start_date))
    .slice(0, 40);

  return NextResponse.json({ candidates: rows });
}

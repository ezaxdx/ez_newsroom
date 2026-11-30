import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { searchEventImages } from "@/lib/event-image";

export const maxDuration = 60;

// 행사 웹사이트 og:image와 네이버 이미지 검색에서 규격(가로형, 폭 510px 이상)에 맞는 후보 최대 3개를 찾는다.
export async function POST(req: NextRequest) {
  const unauth = await requireAdmin();
  if (unauth) return unauth;

  const body = await req.json().catch(() => null) as { name?: string; website?: string | null; start_date?: string | null; exclude?: string[] } | null;
  if (!body?.name?.trim()) return NextResponse.json({ error: "행사명이 필요해요." }, { status: 400 });

  const { candidates, note } = await searchEventImages({
    name: body.name.trim(), website: body.website ?? null, startDate: body.start_date ?? null, exclude: body.exclude ?? [],
  });
  return NextResponse.json({ candidates, note: note ?? null });
}

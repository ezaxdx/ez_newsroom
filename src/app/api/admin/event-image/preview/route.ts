import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { fetchRemoteImage } from "@/lib/fetch-remote-image";

export const maxDuration = 30;

// 관리자 화면에서 자르는 위치를 끌어서 조정할 때 쓰는 원본 비율의 미리보기(최대 1000px).
// 원본 사이트가 브라우저에서 직접 보여 주는 것을 막아도(핫링크 차단) 서버가 대신 받아 준다.
export async function GET(req: NextRequest) {
  const unauth = await requireAdmin();
  if (unauth) return unauth;

  const url = req.nextUrl.searchParams.get("url");
  if (!url || !/^https?:\/\//i.test(url)) return new NextResponse("url이 필요해요.", { status: 400 });
  const buf = await fetchRemoteImage(url, 12000, undefined, "preview");
  if (!buf) return new NextResponse(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  return new NextResponse(new Uint8Array(buf), {
    status: 200,
    headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=3600" },
  });
}

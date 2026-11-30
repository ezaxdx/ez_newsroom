// 행사 Pick 이미지: 검사(규격 판정 + AI가 자르는 위치·연도 확인), 후보 검색, 저장된 위치 읽기 — 서버 전용.
import sharp from "sharp";
import type { SupabaseClient } from "@supabase/supabase-js";
import { downloadRemoteImage } from "@/lib/fetch-remote-image";
import { geminiGenerateUrl } from "@/lib/gemini";
import {
  judgeImage, effectiveCrop, type ImageMeta, type ImageSource, type Axis,
} from "@/lib/event-image-shared";

// ── 자르기 기준 ───────────────────────────────────────────

/** 설정 탭에서 바꿀 수 있는 "기준 문장"의 기본값. 응답 형식은 아래 buildPrompt가 고정으로 붙인다. */
export const DEFAULT_CROP_CRITERIA = `1) 행사명·제목 글자가 있으면 제목 전체가 창 안에 들어오게 한다.
2) 제목이 없으면 가장 중요한 피사체(건물·제품·사람)가 들어오게 한다.
3) 글자가 반쯤 잘리는 위치는 피한다.`;

/** 저장된 기준 문장. 컬럼이 아직 없으면(마이그레이션 전) supported=false */
export async function loadCropCriteria(supabase: SupabaseClient): Promise<{ prompt: string | null; supported: boolean }> {
  const { data, error } = await supabase.from("newsletter_cron_settings").select("image_crop_prompt").limit(1).maybeSingle();
  if (error) return { prompt: null, supported: false };
  const p = (data?.image_crop_prompt as string | null | undefined)?.trim();
  return { prompt: p ? p : null, supported: true };
}

/** 사용자가 AI 제안 위치를 옮긴 사례를 한 줄씩 요약(최근 것 우선, 이유가 있거나 많이 옮긴 것만). 테이블이 없으면 빈 문자열 */
async function loadCaseSummary(supabase: SupabaseClient): Promise<string> {
  const { data, error } = await supabase.from("image_crop_cases")
    .select("width, height, auto_offset, final_offset, reason").order("created_at", { ascending: false }).limit(40);
  if (error || !data) return "";
  const lines: string[] = [];
  for (const c of data) {
    if (typeof c.auto_offset !== "number" || typeof c.final_offset !== "number" || !c.width || !c.height) continue;
    if (Math.abs(c.final_offset - c.auto_offset) < 5 && !c.reason) continue;
    const kind = c.width / c.height < 0.9 ? "세로 포스터" : c.width / c.height > 2.47 ? "가로로 아주 긴 이미지" : "정사각형에 가까운 이미지";
    lines.push(`- ${kind}(${(c.width / c.height).toFixed(2)}:1): AI 제안 ${Math.round(c.auto_offset)}% → 사용자 ${Math.round(c.final_offset)}%${c.reason ? ` (이유: ${c.reason})` : ""}`);
    if (lines.length >= 12) break;
  }
  return lines.join("\n");
}

// ── AI 검사 ───────────────────────────────────────────────

export type AiInspect = { offset: number | null; reason: string | null; years: number[]; title: string | null; error?: string };

function buildPrompt(opts: { axis: Axis; eventName: string; eventYear: number | null; criteria: string; cases: string }): string {
  const { axis, eventName, eventYear, criteria, cases } = opts;
  const where = axis === "y"
    ? "2:1 모양의 창을 이미지 위에서 아래로 움직일 때, 창의 위쪽 가장자리가 놓일 위치를 0~100(%)로 정하세요. (0 = 맨 위에 붙임, 100 = 맨 아래에 붙임)"
    : axis === "x"
      ? "2:1 모양의 창을 이미지 왼쪽에서 오른쪽으로 움직일 때, 창의 왼쪽 가장자리가 놓일 위치를 0~100(%)로 정하세요. (0 = 맨 왼쪽에 붙임, 100 = 맨 오른쪽에 붙임)"
      : "이미지가 거의 2:1이라 잘라낼 부분이 없으므로 offset_pct는 50으로 답하세요.";
  return `이 이미지는 행사(${eventName}${eventYear ? `, ${eventYear}년` : ""})의 포스터 또는 홍보 이미지입니다.
뉴스레터 카드(가로:세로 = 2:1)에 폭을 꽉 채워 넣으려고 잘라야 합니다.
${where}

[자르는 기준]
${criteria}
${cases ? `\n[이전에 사용자가 직접 조정한 사례 — 참고만 하세요]\n${cases}\n` : ""}
추가로 이미지 안에 보이는 연도(예: 2026)를 모두 찾아 years_seen에 숫자 배열로, 이미지 안에서 읽은 행사 제목을 title에 적으세요. 연도가 없으면 빈 배열, 제목이 없으면 빈 문자열.
JSON만 답하세요: {"offset_pct": 숫자, "years_seen": [숫자], "title": "문자열", "reason": "한 문장"}`;
}

export async function aiInspectImage(buf: Buffer, ctx: { axis: Axis; eventName: string; eventYear: number | null; criteria: string; cases: string }): Promise<AiInspect> {
  const key = process.env.GOOGLE_AI_API_KEY;
  if (!key) return { offset: null, reason: null, years: [], title: null, error: "GOOGLE_AI_API_KEY가 없어요" };
  try {
    const small = await sharp(buf, { limitInputPixels: 80_000_000 }).rotate()
      .resize({ width: 640, height: 960, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
    const res = await fetch(geminiGenerateUrl(key), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: buildPrompt(ctx) }, { inlineData: { mimeType: "image/jpeg", data: small.toString("base64") } }] }],
        generationConfig: { temperature: 0.2, responseMimeType: "application/json" },
      }),
      signal: AbortSignal.timeout(45000),
    });
    if (!res.ok) return { offset: null, reason: null, years: [], title: null, error: `AI 응답 오류(HTTP ${res.status})` };
    const json = await res.json();
    const text: string = json?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("") ?? "";
    const o = JSON.parse(text);
    const offsetRaw = Number(o.offset_pct);
    const years = (Array.isArray(o.years_seen) ? o.years_seen : []).map(Number).filter((y: number) => Number.isInteger(y) && y >= 2000 && y <= 2100);
    return {
      offset: ctx.axis && Number.isFinite(offsetRaw) ? Math.min(100, Math.max(0, offsetRaw)) : null,
      reason: o.reason ? String(o.reason).slice(0, 120) : null,
      years: [...new Set<number>(years)],
      title: o.title ? String(o.title).slice(0, 120) : null,
    };
  } catch (e) {
    return { offset: null, reason: null, years: [], title: null, error: e instanceof Error ? e.message.slice(0, 80) : "AI 확인 실패" };
  }
}

export const eventYearOf = (startDate: string | null | undefined): number | null => {
  const y = Number(String(startDate ?? "").slice(0, 4));
  return Number.isInteger(y) && y > 2000 ? y : null;
};

export type InspectResult = {
  ok: boolean; error?: string;
  w?: number; h?: number; judgement?: "ok" | "crop" | "low"; reason?: string; axis?: Axis; ratio?: number;
  ai?: AiInspect; meta?: ImageMeta;
};

/** 이미지를 내려받아 규격을 판정하고, AI에게 자르는 위치와 이미지 속 연도를 묻는다. */
export async function inspectImage(supabase: SupabaseClient, p: { url: string; eventName?: string | null; startDate?: string | null; source?: ImageSource; withAi?: boolean }): Promise<InspectResult> {
  const dl = await downloadRemoteImage(p.url, 12000);
  if (!dl) return { ok: false, error: "이미지를 불러오지 못했어요(접근이 막혔거나 지원하지 않는 형식)" };
  const j = judgeImage(dl.width, dl.height);
  const base = { ok: true, w: dl.width, h: dl.height, judgement: j.judgement, reason: j.reason, axis: j.axis, ratio: j.ratio };
  if (p.withAi === false) return { ...base, meta: { url: p.url, w: dl.width, h: dl.height, source: p.source, assessed_at: new Date().toISOString() } };

  const [{ prompt }, cases] = await Promise.all([loadCropCriteria(supabase), loadCaseSummary(supabase)]);
  const ai = await aiInspectImage(dl.buffer, {
    axis: j.axis, eventName: p.eventName ?? "", eventYear: eventYearOf(p.startDate),
    criteria: prompt ?? DEFAULT_CROP_CRITERIA, cases,
  });
  return {
    ...base, ai,
    meta: {
      url: p.url, w: dl.width, h: dl.height,
      ai_offset: ai.offset, ai_reason: ai.reason, years_seen: ai.years, title: ai.title,
      source: p.source, assessed_at: new Date().toISOString(),
    },
  };
}

// ── 후보 검색 ─────────────────────────────────────────────

export type Candidate = { url: string; source: ImageSource; host: string; w: number; h: number; ratio: number };

const BAD_URL = /(favicon|sprite|sns|kakao|facebook|icon|blank|noimage|no_img|pixel)/i;
const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

function sourceOfHost(host: string): ImageSource {
  return /(^|\.)imgnews\.naver\.net$|news|newsis|yna\.co\.kr|joins\.com|chosun/i.test(host) ? "news" : "web";
}

async function ogImageOfSite(site: string): Promise<string | null> {
  try {
    const res = await fetch(site, { headers: { "User-Agent": BROWSER_UA, "Accept": "text/html", "Accept-Language": "ko-KR,ko;q=0.9" }, signal: AbortSignal.timeout(8000), redirect: "follow" });
    if (!res.ok) return null;
    const html = await res.text();
    const m = html.match(/property=["']og:image["'][^>]*content=["']([^"']+)["']/i) || html.match(/content=["']([^"']+)["'][^>]*property=["']og:image["']/i)
      || html.match(/name=["']twitter:image["'][^>]*content=["']([^"']+)["']/i) || html.match(/content=["']([^"']+)["'][^>]*name=["']twitter:image["']/i);
    if (!m) return null;
    return new URL(m[1].replace(/&amp;/g, "&"), site).href;
  } catch { return null; }
}

type RawHit = { url: string; source: ImageSource };

async function naverHits(query: string, eventYear: number | null): Promise<RawHit[]> {
  const id = process.env.NAVER_CLIENT_ID, secret = process.env.NAVER_CLIENT_SECRET;
  if (!id || !secret) return [];
  try {
    const res = await fetch(`https://openapi.naver.com/v1/search/image.json?query=${encodeURIComponent(query)}&display=30&sort=sim&filter=all`, {
      headers: { "X-Naver-Client-Id": id, "X-Naver-Client-Secret": secret }, signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return [];
    const json = await res.json();
    const hits: RawHit[] = [];
    for (const it of (json.items ?? []) as { link: string; title?: string; sizewidth?: string; sizeheight?: string }[]) {
      const w = Number(it.sizewidth), h = Number(it.sizeheight);
      if (!it.link || BAD_URL.test(it.link) || !w || !h) continue;
      if (judgeImage(w, h).judgement !== "ok") continue;            // API가 알려 주는 크기로 먼저 거른다(내려받기 전)
      const title = (it.title ?? "").replace(/<[^>]+>/g, "");
      let path = ""; let host = "";
      try { const u = new URL(it.link); path = u.pathname; host = u.hostname; } catch { continue; }
      if (eventYear) {                                                 // 지난 해 이미지 제외: 제목·주소에 옛 연도만 있는 후보
        const old = new RegExp(`20(1\\d|2\\d)`, "g");
        const years = [...(title + " " + path).matchAll(old)].map((m) => Number(m[0])).filter((y) => y >= 2010 && y <= 2100);
        if (years.length > 0 && !years.includes(eventYear)) continue;
      }
      hits.push({ url: it.link, source: sourceOfHost(host) });
    }
    return hits;
  } catch { return []; }
}

/** 행사 웹사이트 og:image → 네이버 이미지 검색(여러 개) 순으로 후보를 모아, 규격(가로형·폭 510 이상)에 맞는 것 최대 3개를 검증해 돌려준다. */
export async function searchEventImages(p: { name: string; website?: string | null; startDate?: string | null; exclude?: string[] }): Promise<{ candidates: Candidate[]; note?: string }> {
  const year = eventYearOf(p.startDate);
  const query = year && !p.name.includes(String(year)) ? `${p.name} ${year}` : p.name;
  const hits: RawHit[] = [];
  const seen = new Set<string>(p.exclude ?? []);
  const push = (h: RawHit) => { if (!seen.has(h.url)) { seen.add(h.url); hits.push(h); } };

  const [og, naver] = await Promise.all([
    p.website && !/search\.naver\.com|google\.com/.test(p.website) ? ogImageOfSite(p.website) : Promise.resolve(null),
    naverHits(query, year),
  ]);
  if (og) push({ url: og, source: "official" });
  naver.forEach(push);
  if (hits.length === 0) return { candidates: [], note: process.env.NAVER_CLIENT_ID ? "찾은 이미지가 없어요" : "네이버 검색 키가 없어 행사 웹사이트 이미지만 확인했어요" };

  const found: Candidate[] = [];
  let next = 0, tried = 0;
  const deadline = Date.now() + 25000;
  async function worker() {
    while (found.length < 3 && next < hits.length && next < 16 && Date.now() < deadline) {
      const h = hits[next++];
      tried++;
      const dl = await downloadRemoteImage(h.url, 8000, h.source === "official" ? p.website ?? undefined : undefined);
      if (!dl) continue;
      const j = judgeImage(dl.width, dl.height);
      if (j.judgement !== "ok" || found.length >= 3) continue;
      let host = ""; try { host = new URL(h.url).hostname; } catch { /* 무시 */ }
      found.push({ url: h.url, source: h.source, host, w: dl.width, h: dl.height, ratio: Math.round(j.ratio * 100) / 100 });
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  const order: Record<string, number> = { official: 0, web: 1, news: 2 };
  found.sort((a, b) => (order[a.source] ?? 3) - (order[b.source] ?? 3) || b.w - a.w);
  return { candidates: found.slice(0, 3), note: found.length === 0 ? `규격에 맞는 후보를 찾지 못했어요(${tried}개 확인)` : undefined };
}

// ── 저장된 위치 읽기(메일 생성용) ─────────────────────────

/** 행사 id → 메일에 쓸 자르는 위치. 컬럼이 아직 없으면(마이그레이션 전) 빈 맵을 돌려줘 기존 동작(attention)을 유지한다. */
export async function loadEventImageCrops(supabase: SupabaseClient, ids: string[]): Promise<Map<string, number | null>> {
  const map = new Map<string, number | null>();
  if (ids.length === 0) return map;
  const { data, error } = await supabase.from("convention_events").select("id, image_url, image_crop, image_meta").in("id", ids);
  if (error || !data) return map;
  for (const r of data) {
    map.set(r.id as string, effectiveCrop(r.image_url as string | null, r.image_crop as number | null, r.image_meta as ImageMeta | null).pos);
  }
  return map;
}

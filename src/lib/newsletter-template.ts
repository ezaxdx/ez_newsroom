import { createHash } from "node:crypto";
import { DEFAULT_SENDER_NOTE } from "@/lib/sender-note";
import { createClient } from "@supabase/supabase-js";
import { fetchRemoteImage, type CropSpec } from "@/lib/fetch-remote-image";
import { newsletterSubject } from "@/lib/config";
import { normalizeFooterBanners } from "@/lib/footer-banners";

export type NewsCard = {
  id: string;
  title: string;
  summary: string;
  image_url: string | null;
  url: string;
};

export type EventCard = {
  name: string;
  start_date: string;
  end_date?: string | null;
  venue: string | null;
  image_url?: string | null;
  website: string | null;
  description?: string | null;
  image_crop?: number | null; // 카드로 자를 때 위치(0~100). null이면 attention
};

// 발송 시점에 수신자 id로 치환되는 자리표시자 (gmail-sender.ts 참고)
export const UNSUBSCRIBE_ID_PLACEHOLDER = "__EZ_UNSUB_ID__";
// 발송 시점에 해당 호(issue) id로 치환되는 자리표시자 — 오픈 트래킹 픽셀용
export const ISSUE_ID_PLACEHOLDER = "__EZ_ISSUE_ID__";

export type NewsletterData = {
  vol_number: number;
  send_date: string;
  editorial_text: string;
  mice_news: NewsCard[];
  tourism_news: NewsCard[];
  ai_news: NewsCard[];
  ezpmp_news: NewsCard[];
  featured_events: EventCard[]; // 최대 4개
  upcoming_events: EventCard[];  // 이번 주 행사만
  site_url: string;
  is_email?: boolean;
  header_image_url?: string; // 헤더 배경 이미지 — 절대 URL 또는 "/images/.."처럼 site_url 기준 상대경로. 없으면 기본 헤더 사용
  editorial_flap_url?: string; // 인사말 박스 위 봉투 뚜껑 장식(이벤트용) — 없으면 장식 없이 기본 박스만
  editorial_box_color?: string; // 이벤트 지붕 장식과 짝을 이루는 테두리 박스 색상 — 있으면 흰 박스를 감싸는 색상 프레임으로 렌더링
  sender_note?: string | null; // 인사말 박스 아래 발신 안내 문구 — 설정 탭에서 수정. 비우면 기본 문구, null이면 문구를 표시하지 않음
  footer_banner?: unknown; // 하단 상시 배너 — curation_settings.newsletter_footer_banner 값 그대로(새 형식 {banners:[…]} 또는 옛 단일 형식). normalizeFooterBanners 가 읽는다
};

// ── 팔레트 ─────────────────────────────────────────────────
const C = {
  white:   "#FFFFFF",
  bg:      "#F5F0E8",
  green:   "#54713B",
  dark:    "#423C25",
  beige:   "#F5EDE3",
  muted:   "#7A6E5F",
  gray:    "#D9D9D9",
  border:  "#000000",
  cream:   "#F3EBE0",
};

// ── 폰트 ───────────────────────────────────────────────────
// Noto Sans SC: wght 300(Light) / 500(Medium) / 700(Bold)
// Playfair Display: 섹션 타이틀 (Google Fonts, editorial 세리프)
// Pretendard: 푸터 저작권 (Thin)
const FONT_NOTO   = "'Pretendard', 'Apple SD Gothic Neo', 'Malgun Gothic', Arial, sans-serif";
const FONT_TOKKI  = "'Playfair Display', Georgia, serif";
const FONT_PRET   = "'Pretendard', 'Apple SD Gothic Neo', Arial, sans-serif";

function withUTM(url: string, vol: number): string {
  if (!url || url === "#") return url;
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}utm_source=newsletter&utm_medium=email&utm_campaign=ez-letter-vol-${String(vol).padStart(2, "0")}`;
}

// ── 섹션 구분선 (선 + 큰 타이틀 + 선) ────────────────────
function sectionDivider(title: string): string {
  return `
<tr>
  <td style="background:${C.white};padding:28px 32px 20px;">
    <table width="100%" cellpadding="0" cellspacing="0" border="0">
      <tr>
        <td style="vertical-align:middle;padding:0;">
          <span style="display:block;border-top:1px solid ${C.border};font-size:0;line-height:0;overflow:hidden;">&nbsp;</span>
        </td>
        <td style="text-align:center;white-space:nowrap;padding:0 12px;width:1%;">
          <span style="font-size:26px;font-weight:700;color:${C.dark};font-family:${FONT_NOTO};letter-spacing:0.02em;">${title}</span>
        </td>
        <td style="vertical-align:middle;padding:0;">
          <span style="display:block;border-top:1px solid ${C.border};font-size:0;line-height:0;overflow:hidden;">&nbsp;</span>
        </td>
      </tr>
    </table>
  </td>
</tr>`;
}

// 기존 헤더 업로드용 공개 버킷을 재사용. 원본 주소가 바뀌면 새 파일이 되어 지난호를 덮어쓰지 않는다.
const IMAGE_BUCKET = "newsletter-images";
export type ResolvedImage = { src: string | null; reachable: boolean };

async function storedImageExists(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, { method: "HEAD", cache: "no-store", signal: AbortSignal.timeout(2000) });
    return response.ok && response.headers.get("content-type")?.startsWith("image/") === true;
  } catch { return false; }
}

// crop: "attention"이면 카드 비율로 자를 때 눈에 띄는 영역을 남긴다(행사 Pick용). 저장 경로를 분리해 기사 카드의 가운데 자르기 저장본과 섞이지 않게 한다.
export async function resolveNewsImage(image_url: string | null, site_url: string, articleUrl?: string, crop: CropSpec = "centre"): Promise<ResolvedImage> {
  if (!image_url) return { src: null, reachable: false };
  const cropKey: CropSpec = typeof crop === "number" ? Math.round(crop) : crop;
  let source: URL;
  try { source = new URL(image_url.trim(), site_url); } catch { return { src: null, reachable: false }; }
  if (!/^https?:$/.test(source.protocol)) return { src: null, reachable: false };
  if (source.origin === new URL(site_url).origin && !source.pathname.startsWith("/api/")) {
    return { src: source.href, reachable: true };
  }

  const storageUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const storageKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const hash = createHash("sha256").update(source.href).digest("hex");
  const path = typeof cropKey === "number" ? `articles/v2-crop/${hash}-${cropKey}.jpg`
    : cropKey === "attention" ? `articles/v2-attn/${hash}.jpg`
    : `articles/v2/${hash}.jpg`;
  const publicUrl = storageUrl ? `${storageUrl.replace(/\/$/, "")}/storage/v1/object/public/${IMAGE_BUCKET}/${path}` : null;
  if (publicUrl && await storedImageExists(publicUrl)) return { src: publicUrl, reachable: true };

  const buffer = await fetchRemoteImage(source.href, 12000, articleUrl, "newsletter", cropKey);
  if (buffer && storageUrl && storageKey && publicUrl) {
    try {
      const storage = createClient(storageUrl, storageKey, {
        auth: { persistSession: false, autoRefreshToken: false },
        global: { fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(4000) }) },
      }).storage.from(IMAGE_BUCKET);
      const { error } = await storage.upload(path, buffer, {
        contentType: "image/jpeg", cacheControl: "31536000", upsert: false,
      });
      // 다른 요청이 같은 파일을 먼저 저장한 경우에도 기존 저장본을 재사용한다.
      if (!error || ((error as { statusCode?: string }).statusCode === "409" && await storedImageExists(publicUrl))) {
        return { src: publicUrl, reachable: true };
      }
      console.warn("[newsletter-image] storage failed", error?.message);
    } catch (err) {
      console.warn("[newsletter-image] storage failed", err instanceof Error ? err.message : "unknown error");
    }
  }
  // 확보·저장에 실패해도 열람 시 프록시에서 다시 시도할 수 있도록 주소를 남긴다.
  const params = new URLSearchParams({ url: source.href, v: "4" });
  if (articleUrl) params.set("ref", articleUrl);
  if (cropKey !== "centre") params.set("crop", String(cropKey));
  return { src: `${site_url}/api/image-proxy?${params}`, reachable: false };
}

// 인사말에 적은 링크를 이메일에서 클릭 가능하게 변환.
//   [원하는 문구](https://...) → 문구에 링크
//   https://... 만 적으면      → 주소 그대로 노출되며 링크
function linkifyEditorial(text: string): string {
  // 에디터(contentEditable)는 엔터·끝 줄에 눈에 안 보이는 <br>/공백을 남기므로, 앞뒤에 붙은 빈 줄은 제거
  text = text.replace(/^(?:\s|&nbsp;|<br\s*\/?>)+|(?:\s|&nbsp;|<br\s*\/?>)+$/gi, "");
  // 제미나이·노션 등에서 복사해 온 <p>는 클라이언트마다 기본 여백(1em)이 달라 미리보기와 수신 메일의 줄 간격이 어긋남 —
  // 여백을 0으로 고정(문단 사이를 띄우려면 엔터 두 번)하고, 복사 때 딸려온 data-* 속성은 제거
  text = text.replace(/\sdata-[\w-]+="[^"]*"/gi, "").replace(/<p\b[^>]*>/gi, '<p style="margin:0;">');
  // 에디터 HTML은 줄바꿈을 <br>로 표현하고 소스의 \n은 브라우저가 공백으로 무시(에디터엔 안 보임) —
  // 그대로 두면 아래 호출부의 \n→<br> 변환이 보이지 않던 \n까지 줄바꿈으로 만들어 문단 사이가 한 줄씩 더 벌어짐
  if (/<(?:br|b|i|span|a|div)\b/i.test(text)) text = text.replace(/\s*\n\s*/g, " ");
  const anchors: string[] = [];
  const anchor = (label: string, url: string) =>
    `<a href="${url}" target="_blank" style="color:${C.green};text-decoration:underline;font-family:${FONT_NOTO};">${label}</a>`;

  // 0) 에디터 '링크' 버튼으로 이미 만든 <a>는 그대로 보존 (href 안의 주소가 2)에서 다시 변환되지 않도록)
  let out = text.replace(/<a\s[^>]*href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, url, label) => {
    anchors.push(anchor(label, url));
    return `\u0000${anchors.length - 1}\u0000`;
  });
  // 1) [문구](url) 먼저 처리하고 자리표시자로 빼둠 — 2)에서 중복 변환되지 않도록
  out = out.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, label, url) => {
    anchors.push(anchor(label, url));
    return `\u0000${anchors.length - 1}\u0000`;
  });
  // 2) 남은 맨 URL 처리 (문장 끝 마침표·괄호는 링크에서 제외)
  out = out.replace(/https?:\/\/[^\s<]+/g, (url) => {
    const trailing = url.match(/[.,)\]]+$/)?.[0] ?? "";
    const clean = trailing ? url.slice(0, -trailing.length) : url;
    return anchor(clean, clean) + trailing;
  });
  return out.replace(/\u0000(\d+)\u0000/g, (_m, i) => anchors[Number(i)]);
}

// 뉴스 카드 → 뉴스룸 해당 기사 모달 딥링크 (?news=id) — 아카이브된 기사도 열리도록 홈에서 별도 조회.
function newsDeepLink(id: string, site_url: string): string {
  return `${site_url}/?news=${id}`;
}

// 카드 썸네일 폭 255px는 데스크톱·이메일 클라이언트 기준 기본값 — 실제로는 부모 td(50%)를 100% 채워
// max-width:255px로 그 이상 커지지만 않게 캡을 씌우므로, 좁은 화면에서는 부모와 함께 비례로 줄어든다
// ── 뉴스 카드 (이메일용 테이블 기반) ─────────────────────
async function newsCard(item: NewsCard, vol: number, site_url: string): Promise<string> {
  const { src: proxied, reachable } = await resolveNewsImage(item.image_url, site_url, item.url);
  // 서버에서 카드 비율로 잘라낸 이미지를 표시하므로 Outlook에서도 여백 없이 채워진다.
  const img = proxied
    ? `${reachable ? "" : `<!--IMG_FALLBACK:${item.id}-->`}<table cellpadding="0" cellspacing="0" width="100%" style="width:100%;">
         <tr><td height="129" style="width:100%;height:129px;overflow:hidden;line-height:0;font-size:0;">
           <img src="${proxied}" alt="" width="100%" height="129"
                style="display:block;width:100%;height:129px;border:0;">
         </td></tr>
       </table>`
    : `<!--IMG_FALLBACK:${item.id}--><table cellpadding="0" cellspacing="0" width="100%" style="width:100%;">
         <tr><td height="129" style="height:129px;background:#EEEBE5;text-align:center;vertical-align:middle;">
           <img src="${site_url}/images/ez-letter-logo.png" width="72" alt="EZ Letter"
                style="display:inline-block;max-width:72px;height:auto;opacity:0.5;">
         </td></tr>
       </table>`;
  const summary = item.summary;
  return `
<td width="50%" valign="top" style="width:50%;max-width:255px;">
  <a href="${withUTM(newsDeepLink(item.id, site_url), vol)}" style="text-decoration:none;color:inherit;display:block;">
    <table cellpadding="0" cellspacing="0" width="100%">
      <tr><td style="line-height:0;font-size:0;">${img}</td></tr>
      <tr><td style="padding:3px 4px 0;">
        <p style="margin:0 0 6px;font-size:16px;font-weight:700;color:#000000;line-height:1.3;text-align:center;font-family:${FONT_NOTO};">${item.title}</p>
        <p style="margin:0;font-size:13px;font-weight:300;color:#000000;line-height:1.5;text-align:center;font-family:${FONT_NOTO};">${summary}</p>
      </td></tr>
    </table>
  </a>
</td>`;
}

// ── Pick 행사 카드 ────────────────────────────────────────
async function pickCard(ev: EventCard, vol: number, site_url: string): Promise<string> {
  const { src: proxied, reachable } = await resolveNewsImage(ev.image_url ?? null, site_url, ev.website ?? undefined, ev.image_crop ?? "attention");
  // 뉴스 카드와 동일하게 서버에서 잘라낸 이미지를 카드 전체에 표시한다.
  const img = proxied
    ? `${reachable ? "" : `<!--IMG_FALLBACK:${ev.name}-->`}<table cellpadding="0" cellspacing="0" width="100%" style="width:100%;">
         <tr><td height="129" style="width:100%;height:129px;overflow:hidden;line-height:0;font-size:0;">
           <img src="${proxied}" width="100%" height="129" alt=""
                style="display:block;width:100%;height:129px;border:0;">
         </td></tr>
       </table>`
    : `<!--IMG_FALLBACK:${ev.name}--><table cellpadding="0" cellspacing="0" width="100%" style="width:100%;">
         <tr><td height="129" style="height:129px;background:#EEEBE5;text-align:center;vertical-align:middle;">
           <img src="${site_url}/images/ez-letter-logo.png" width="72" alt="EZ Letter"
                style="display:inline-block;max-width:72px;height:auto;opacity:0.5;">
         </td></tr>
       </table>`;
  const link = ev.website
    ? withUTM(ev.website, vol)
    : `https://search.naver.com/search.naver?query=${encodeURIComponent(ev.name)}`;
  const dateRange = ev.end_date && ev.end_date !== ev.start_date
    ? `${ev.start_date} ~ ${ev.end_date}`
    : ev.start_date;
  const dateVenue = ev.venue ? `${dateRange} · ${ev.venue}` : dateRange;
  // industry를 최대 40자로 잘라서 소개 문구로 사용
  const desc = ev.description
    ? (ev.description.length > 40 ? ev.description.slice(0, 40) + "…" : ev.description)
    : null;
  return `
<td width="50%" valign="top" style="width:50%;max-width:255px;">
  <a href="${link}" style="text-decoration:none;color:inherit;display:block;">
    <table cellpadding="0" cellspacing="0" width="100%">
      <tr><td style="line-height:0;font-size:0;">${img}</td></tr>
      <tr><td style="padding:8px 4px 0;">
        <p style="margin:0 0 6px;font-size:16px;font-weight:500;color:#000000;line-height:1.3;text-align:center;font-family:${FONT_NOTO};">${ev.name}</p>
        <p style="margin:0 0 4px;font-size:13px;font-weight:300;color:#000000;line-height:1.5;text-align:center;font-family:${FONT_NOTO};">${dateVenue}</p>
        ${desc ? `<p style="margin:0;font-size:11px;font-weight:300;color:#7A6E5F;line-height:1.5;text-align:center;font-family:${FONT_NOTO};">${desc}</p>` : ""}
      </td></tr>
    </table>
  </a>
</td>`;
}

// ── 행사 리스트 행 (시작일~종료일 + 행사명 링크) ──────
function eventRow(ev: EventCard, vol: number, site_url: string, isLast: boolean): string {
  const link = ev.website
    ? withUTM(ev.website, vol)
    : `https://search.naver.com/search.naver?query=${encodeURIComponent(ev.name)}`;
  const border = isLast ? "" : `border-bottom:1px solid #E8E0D0;`;
  // 날짜 사이 공백을 일반 스페이스로 둬서(&nbsp; 아님) 좁은 화면에선 "~"에서 줄바꿈될 수 있게 함
  // — 고정 폭 열이 줄바꿈 없는 긴 문자열 때문에 화면 밖으로 밀려나지 않도록
  const dateRange = ev.end_date && ev.end_date !== ev.start_date
    ? `${ev.start_date} ~ ${ev.end_date}`
    : ev.start_date;
  return `
<tr>
  <td style="padding:9px 0;${border}width:33%;max-width:160px;font-size:12px;font-weight:700;color:${C.green};vertical-align:middle;font-family:${FONT_NOTO};">${dateRange}</td>
  <td style="padding:9px 8px;${border}font-size:13px;font-weight:500;color:${C.dark};vertical-align:middle;font-family:${FONT_NOTO};">
    <a href="${link}" style="color:${C.dark};text-decoration:underline;font-family:${FONT_NOTO};">${ev.name}</a>
  </td>
</tr>`;
}

// ── 뉴스 카테고리 블록 ────────────────────────────────────
async function newsSection(label: string, items: NewsCard[], vol: number, site_url: string): Promise<string> {
  if (items.length === 0) return "";
  const trimmed = items.slice(0, 2);
  // 1건뿐이면 2칸 자리를 억지로 안 채움 — 카드 크기는 그대로 두고 자리만 하나만 채움.
  // 단, 그 한 칸만 두면 table-layout:fixed가 열이 하나뿐이라 width:50%/max-width를
  // 무시하고 남는 폭을 전부 그 칸에 몰아줘서(실측 확인됨) 카드가 크게 늘어나 보임 —
  // 빈 스페이서 칸을 하나 더 둬서 원래 폭 비율이 유지되게 함
  const cards = trimmed.length === 1
    ? (await newsCard(trimmed[0], vol, site_url)) + `<td width="50%" style="width:50%;max-width:255px;"></td>`
    : (await Promise.all(trimmed.map(n => newsCard(n, vol, site_url))))
        .join(`<td width="4%" style="width:4%;max-width:22px;"></td>`);
  return `
<tr>
  <td style="background:${C.white};padding:0 32px 24px;">
    <p style="margin:0 0 14px;font-size:16px;font-weight:500;color:#000000;font-family:${FONT_NOTO};">- ${label}</p>
    <table cellpadding="0" cellspacing="0" width="100%" style="table-layout:fixed;">
      <tr>${cards}</tr>
    </table>
  </td>
</tr>`;
}

// ── 메인 HTML ──────────────────────────────────────────────
export async function generateNewsletterHTML(data: NewsletterData): Promise<string> {
  const { vol_number: vol, send_date, editorial_text,
          mice_news, tourism_news, ai_news, ezpmp_news,
          featured_events, upcoming_events, site_url, header_image_url, editorial_flap_url, editorial_box_color, footer_banner, sender_note } = data;
  const senderNote = sender_note === null ? "" : (sender_note?.trim() || DEFAULT_SENDER_NOTE).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  // 안내 문구 한 줄 — 꺼져 있으면(빈 문자열) 문구는 빼고, 박스 위·아래 여백을 문구가 맡던 자리에는 같은 높이의 빈칸을 둔다
  const noteLine = (style: string, spacerPx: number) => senderNote
    ? `<p style="${style}">${senderNote}</p>`
    : spacerPx ? `<div style="height:${spacerPx}px;line-height:${spacerPx}px;font-size:0;">&nbsp;</div>` : "";

  const headerImageSrc = header_image_url
    ? (header_image_url.startsWith("http") ? header_image_url : `${site_url}${header_image_url}`)
    : `${site_url}/images/ez-letter-header.png`;
  const editorialFlapSrc = editorial_flap_url
    ? (editorial_flap_url.startsWith("http") ? editorial_flap_url : `${site_url}${editorial_flap_url}`)
    : null;
  // 색상 hex 입력 시 "#" 누락돼도 안전하게 처리 (관리자가 "B1D482"처럼 # 없이 입력하는 경우 대응)
  const editorialBoxColor = editorial_box_color
    ? (editorial_box_color.startsWith("#") ? editorial_box_color : `#${editorial_box_color}`)
    : undefined;
  // 켜진 배너만, 등록 순서대로 위에서 아래로
  const footerBanners = normalizeFooterBanners(footer_banner)
    .filter((b) => b.enabled)
    .map((b) => ({ src: b.image_url.startsWith("http") ? b.image_url : `${site_url}${b.image_url}`, link: b.link_url }));

  // Pick 4개 → 2행
  const picks = featured_events.slice(0, 4);
  const pickCardsPromise = Promise.all(picks.map(e => pickCard(e, vol, site_url)));

  // 행사 리스트
  const listRows = upcoming_events.map((ev, i) =>
    eventRow(ev, vol, site_url, i === upcoming_events.length - 1)
  ).join("");

  // 뉴스 카테고리 4개 섹션 — 템플릿 리터럴 안에서 직접 호출하면 async를 못 기다리므로 미리 계산
  const [pickCardsHtml, miceSectionHtml, tourismSectionHtml, ezpmpSectionHtml, aiSectionHtml] = await Promise.all([
    pickCardsPromise,
    newsSection("MICE", mice_news, vol, site_url),
    newsSection("Tourism", tourism_news, vol, site_url),
    newsSection("EZPMP", ezpmp_news, vol, site_url),
    newsSection("AI", ai_news, vol, site_url),
  ]);
  const pickRow1 = pickCardsHtml.slice(0, 2).join(`<td width="4%" style="width:4%;max-width:22px;"></td>`);
  const pickRow2 = pickCardsHtml.slice(2, 4).join(`<td width="4%" style="width:4%;max-width:22px;"></td>`);

  return `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1.0">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<title>${newsletterSubject(vol, send_date)}</title>
<style>
@import url('https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@0,400;0,700;1,400&display=swap');
@import url('https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.min.css');
</style>
</head>
<body style="margin:0;padding:0;background:${C.bg};font-family:${FONT_NOTO};">
<table width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.bg};">
<tr><td align="center" style="padding:28px 0 40px;">

  <table width="600" cellpadding="0" cellspacing="0" border="0"
         style="max-width:600px;width:100%;background:${C.white};">

    <!-- ── Vol./Date 표시줄 (이미지 위에 겹치지 않고 그 위에 별도 줄로) ── -->
    <!-- background-image+background-size(다우오피스 미지원), position:absolute(Gmail이 이메일에서 제거),
         음수 margin-top(Gmail이 이것도 제거 — 실제 발송 메일에서 확인됨)까지 다 실패해서,
         이미지 위에 겹치는 걸 포기하고 그 위에 별도의 평범한 텍스트 줄로 뺌.
         겹침 트릭이 전혀 없는 순수 문서 흐름이라 어떤 클라이언트에서도 항상 같은 자리에 나온다. -->
    <tr>
      <td style="padding:16px 0 8px;text-align:center;background:${C.white};">
        <p style="margin:0;font-size:14px;font-weight:600;color:${C.dark};font-family:${FONT_NOTO};">
          Vol.${String(vol).padStart(2,"0")} &nbsp;·&nbsp; ${send_date}
        </p>
      </td>
    </tr>

    <!-- ── HEADER 이미지 ── -->
    <tr>
      <td style="padding:0;line-height:0;font-size:0;" height="440" align="center" valign="top">
        <img src="${headerImageSrc}" width="100%" height="440" alt=""
             style="display:block;width:100%;height:440px;">
      </td>
    </tr>

    <!-- ── EDITORIAL (베이지 박스, 이벤트 시 박스 안쪽 상단에 봉투 뚜껑 장식 + 색상 프레임) ── -->
    <tr>
      <td style="background:${C.white};padding:24px 20px;">
        <table cellpadding="0" cellspacing="0" width="100%">
          <tr>
            <td style="background:${editorialBoxColor ?? "#F5EDE3"};border-radius:${editorial_box_color ? "0" : "15px"};padding:0;">
              <table cellpadding="0" cellspacing="0" width="100%">
                ${editorialFlapSrc ? `
                <tr>
                  <td style="padding:0;line-height:0;font-size:0;">
                    <img src="${editorialFlapSrc}" width="100%" alt="" style="display:block;width:100%;max-width:560px;height:auto;margin-bottom:${editorial_box_color ? "-12px" : "0"};border-radius:${editorial_box_color ? "0" : "15px 15px 0 0"};">
                  </td>
                </tr>` : ""}
                <tr>
                  <td style="padding:${editorial_box_color ? "0 40px 20px" : "0"};">
                    ${editorial_box_color ? `
                    <table cellpadding="0" cellspacing="0" width="100%">
                      <tr>
                        <td style="background:#FFFFFF;border-radius:10px;padding:24px 28px;">
                          ${editorialFlapSrc ? `
                          <div style="margin:0;font-size:14px;font-weight:500;color:#000000;line-height:1.6;text-align:center;font-family:${FONT_NOTO};">${linkifyEditorial(editorial_text || "이번 호 인사말이 없습니다.").replace(/\n/g, "<br>")}</div>
                          ${noteLine(`margin:10px 0 0;font-size:13px;font-weight:600;color:#888888;line-height:1.6;text-align:center;font-family:${FONT_NOTO};`, 0)}
                          ` : `
                          ${noteLine(`margin:0 0 10px;font-size:13px;font-weight:600;color:#888888;line-height:1.6;text-align:center;font-family:${FONT_NOTO};`, 0)}
                          <div style="margin:0;font-size:14px;font-weight:500;color:#000000;line-height:1.6;text-align:center;font-family:${FONT_NOTO};">${linkifyEditorial(editorial_text || "이번 호 인사말이 없습니다.").replace(/\n/g, "<br>")}</div>
                          `}
                        </td>
                      </tr>
                    </table>
                    ` : `
                    ${editorialFlapSrc ? `
                    <div style="margin:0;font-size:14px;font-weight:500;color:#000000;line-height:1.6;text-align:center;font-family:${FONT_NOTO};padding:24px 28px 0;">${linkifyEditorial(editorial_text || "이번 호 인사말이 없습니다.").replace(/\n/g, "<br>")}</div>
                    ${noteLine(`margin:10px 0 0;font-size:13px;font-weight:600;color:#888888;line-height:1.6;text-align:center;font-family:${FONT_NOTO};padding:0 28px 24px;`, 24)}
                    ` : `
                    ${noteLine(`margin:0 0 10px;font-size:13px;font-weight:600;color:#888888;line-height:1.6;text-align:center;font-family:${FONT_NOTO};padding:24px 28px 0;`, 24)}
                    <div style="margin:0;font-size:14px;font-weight:500;color:#000000;line-height:1.6;text-align:center;font-family:${FONT_NOTO};padding:0 28px 24px;">${linkifyEditorial(editorial_text || "이번 호 인사말이 없습니다.").replace(/\n/g, "<br>")}</div>
                    `}
                    `}
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </td>
    </tr>

    <!-- ── NEWS 섹션 구분선 ── -->
    ${sectionDivider("News")}

    <!-- MICE / Tourism / EZPMP / AI 뉴스 (없으면 섹션 자동 제거) -->
    ${miceSectionHtml}
    ${tourismSectionHtml}
    ${ezpmpSectionHtml}
    ${aiSectionHtml}

    <!-- ── EZ LETTER PICK 섹션 구분선 ── -->
    ${sectionDivider("ez letter Pick !")}

    <!-- ── PICK 행사 4개 (2×2) ── -->
    <tr>
      <td style="background:${C.white};padding:0 32px 24px;">
        <table cellpadding="0" cellspacing="0" width="100%" style="table-layout:fixed;">
          ${pickRow1 ? `<tr>${pickRow1}</tr>` : ""}
          ${pickRow2 ? `
            <tr><td colspan="3" height="20" style="font-size:0;line-height:0;">&nbsp;</td></tr>
            <tr>${pickRow2}</tr>
          ` : ""}
          ${!pickRow1 ? `<tr><td style="font-size:13px;font-weight:300;color:${C.muted};padding:8px 0;text-align:center;font-family:${FONT_NOTO};">이번 주 추천 행사가 없습니다.</td></tr>` : ""}
        </table>
      </td>
    </tr>

    <!-- ── WEEKLY EVENT LIST 섹션 구분선 ── -->
    ${sectionDivider("Weekly Event List")}

    <!-- ── 행사 리스트 ── -->
    <tr>
      <td style="background:${C.white};padding:0 32px 32px;">
        <table cellpadding="0" cellspacing="0" width="100%">
          ${listRows || `<tr><td style="font-size:13px;font-weight:300;color:${C.muted};padding:12px 0;text-align:center;font-family:${FONT_NOTO};">예정된 행사가 없습니다.</td></tr>`}
        </table>
      </td>
    </tr>

    ${footerBanners.map((b, i) => `
    <!-- ── 하단 상시 배너 ${i + 1} (켜진 배너마다 한 줄) ── -->
    <tr>
      <td style="background:${C.white};padding:0 32px ${i === footerBanners.length - 1 ? 24 : 12}px;text-align:center;">
        ${b.link
          ? `<a href="${withUTM(b.link, vol)}" style="display:block;text-decoration:none;"><img src="${b.src}" width="100%" alt="" style="display:block;width:100%;max-width:536px;height:auto;margin:0 auto;border-radius:8px;"></a>`
          : `<img src="${b.src}" width="100%" alt="" style="display:block;width:100%;max-width:536px;height:auto;margin:0 auto;border-radius:8px;">`}
      </td>
    </tr>`).join("")}

    <!-- ── FOOTER ── -->
    <tr>
      <td style="background:${C.white};border-top:1px solid ${C.border};padding:28px 32px 40px;text-align:center;">
        <img src="${site_url}/images/ez-letter-logo.png" width="80" alt="EZ Letter"
             style="display:inline-block;max-width:80px;height:auto;margin-bottom:4px;">
        <p style="margin:0 0 10px;font-size:16px;font-weight:500;color:${C.dark};font-family:${FONT_NOTO};">
          <a href="${withUTM(site_url, vol)}" style="color:${C.dark};text-decoration:underline;font-family:${FONT_NOTO};">EZ 뉴스룸 바로가기</a>
          &nbsp;·&nbsp;
          <a href="${withUTM(`${site_url}/newsletter/archive`, vol)}" style="color:${C.dark};text-decoration:underline;font-family:${FONT_NOTO};">지난호 보기</a>
        </p>
        <p style="margin:0 0 10px;font-size:11px;font-weight:300;color:${C.muted};font-family:${FONT_PRET};">
          <a href="${site_url}/api/newsletter/unsubscribe?id=${UNSUBSCRIBE_ID_PLACEHOLDER}" style="color:${C.muted};text-decoration:underline;font-family:${FONT_PRET};">수신거부</a>
        </p>
        <p style="margin:0;font-size:11px;font-weight:300;color:#000000;font-family:${FONT_PRET};">Copyright © AXDX All Rights Reserved.</p>
        <img src="${site_url}/api/newsletter/track-open?issue=${ISSUE_ID_PLACEHOLDER}&sub=${UNSUBSCRIBE_ID_PLACEHOLDER}" width="1" height="1" alt="" style="display:none;width:1px;height:1px;">
      </td>
    </tr>

  </table>

</td></tr>
</table>
</body>
</html>`;
}

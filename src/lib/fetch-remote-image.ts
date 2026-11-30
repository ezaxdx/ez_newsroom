import sharp from "sharp";
import { unwrapNextImageUrl } from "@/lib/unwrap-image-url";
import { CARD_W, CARD_H, cropRect } from "@/lib/event-image-shared";

const MAX_BYTES = 5 * 1024 * 1024;
// 큰 포스터(예: 4961×7016 ≈ 35M픽셀)가 한도에 걸려 로고로 대체되던 문제 — JPEG는 축소하며 읽어 메모리 부담이 작다.
const MAX_INPUT_PIXELS = 80_000_000;
const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

/** 카드로 자를 때 남길 부분: "centre" 가운데 / "attention" 눈에 띄는 영역 / 숫자(0~100) 직접 지정한 위치 */
export type CropSpec = "centre" | "attention" | number;
/** newsletter: 카드(510×258) / newsroom: 뉴스룸용 큰 사진 / preview: 관리자 화면 편집용(비율 유지, 최대 1000px) */
export type ImageLayout = "newsletter" | "newsroom" | "preview";

type SharpMetadata = Awaited<ReturnType<ReturnType<typeof sharp>["metadata"]>>;

/** EXIF 회전(5~8)이면 가로·세로가 바뀌어 보인다 */
function orientedSize(m: SharpMetadata): { w: number; h: number } {
  const w = m.width ?? 0, h = m.height ?? 0;
  return (m.orientation ?? 1) >= 5 ? { w: h, h: w } : { w, h };
}

/**
 * 본문 수신까지 제한 시간에 포함하고, 실제로 해독한 사진만 JPG로 반환한다.
 * crop은 카드(newsletter) 레이아웃에서만 쓴다. 행사 Pick 이미지는 attention 또는 저장된 위치, 기사 카드는 기존대로 centre.
 */
export async function fetchRemoteImage(url: string, timeoutMs = 12000, articleUrl?: string, layout: ImageLayout = "newsletter", crop: CropSpec = "centre"): Promise<Buffer | null> {
  let parsed: URL;
  try { parsed = new URL(url.trim()); } catch { return null; }
  if (!/^https?:$/.test(parsed.protocol)) return null;

  let articleReferer: string | undefined;
  try {
    const article = new URL(articleUrl ?? "");
    if (/^https?:$/.test(article.protocol)) articleReferer = article.href;
  } catch { /* 원문 주소가 없으면 이미지 도메인을 사용 */ }

  const original = parsed.href;
  const unwrapped = unwrapNextImageUrl(original);
  const candidates = unwrapped ? [unwrapped, original] : [original];
  const deadline = Date.now() + timeoutMs;

  // 원본·리사이저 및 재시도가 하나의 시간 예산을 공유한다.
  for (let attempt = 0; attempt < 2; attempt++) {
    for (const candidate of candidates) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) return null;
      try {
        const response = await fetch(candidate, {
          redirect: layout === "newsroom" ? "error" : "follow",
          headers: {
            "User-Agent": BROWSER_UA,
            "Accept": "image/jpeg,image/png,image/webp,image/*;q=0.8,*/*;q=0.5",
            "Accept-Language": "ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7",
            "Referer": attempt === 0 && articleReferer ? articleReferer : `${new URL(candidate).origin}/`,
          },
          cache: "no-store",
          signal: AbortSignal.timeout(Math.min(4000, remaining)),
        });
        const contentType = response.headers.get("content-type") ?? "";
        if (!response.ok || !/^(image\/|application\/octet-stream)/i.test(contentType) ||
            Number(response.headers.get("content-length")) > MAX_BYTES) {
          void response.body?.cancel().catch(() => {});
          console.warn("[newsletter-image] rejected response", new URL(candidate).hostname, response.status, contentType);
          continue;
        }
        const reader = response.body?.getReader();
        if (!reader) continue;
        const chunks: Uint8Array[] = [];
        let size = 0;
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > MAX_BYTES) throw new Error("image exceeds 5MB");
            chunks.push(value);
          }
        } finally {
          await reader.cancel().catch(() => {});
          reader.releaseLock();
        }
        if (Date.now() >= deadline) return null;
        const image = sharp(Buffer.concat(chunks), { limitInputPixels: MAX_INPUT_PIXELS, failOn: "warning" });
        const metadata = await image.metadata();
        if (!metadata.format || !["jpeg", "png", "webp", "gif", "heif", "avif"].includes(metadata.format) ||
            (metadata.width ?? 0) < 5 || (metadata.height ?? 0) < 5) continue;

        let pipeline = image.rotate();
        if (layout === "newsroom") {
          pipeline = pipeline.resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true });
        } else if (layout === "preview") {
          pipeline = pipeline.resize({ width: 1000, height: 1000, fit: "inside", withoutEnlargement: true });
        } else if (typeof crop === "number") {
          // 사용자가(또는 AI가) 정한 위치로 2:1 창을 잘라낸다. 자를 부분이 없으면 평소처럼 채운다.
          const { w, h } = orientedSize(metadata);
          const rect = cropRect(w, h, crop);
          pipeline = rect
            ? pipeline.extract(rect).resize(CARD_W, CARD_H, { fit: "fill" })
            : pipeline.resize({ width: CARD_W, height: CARD_H, fit: "cover", position: "centre" });
        } else {
          // 비율을 유지한 채 카드 전체를 채운다. 이메일의 object-fit 지원에 의존하지 않는다.
          pipeline = pipeline.resize({ width: CARD_W, height: CARD_H, fit: "cover", position: crop === "attention" ? sharp.strategy.attention : "centre" });
        }
        return await pipeline.flatten({ background: "#EEEBE5" }).jpeg({ quality: 85 }).timeout({ seconds: 2 }).toBuffer();
      } catch (err) {
        console.warn("[newsletter-image] fetch/decode failed", new URL(candidate).hostname,
          err instanceof Error ? err.message : "unknown error");
      }
    }
  }
  return null;
}

/** 원본 이미지를 내려받아 크기만 확인한다(검사·후보 검증용). 회전을 반영한 가로·세로를 돌려준다. */
export async function downloadRemoteImage(url: string, timeoutMs = 10000, referer?: string): Promise<{ buffer: Buffer; width: number; height: number; format: string } | null> {
  let parsed: URL;
  try { parsed = new URL(url.trim()); } catch { return null; }
  if (!/^https?:$/.test(parsed.protocol)) return null;
  const unwrapped = unwrapNextImageUrl(parsed.href);
  const candidates = unwrapped ? [unwrapped, parsed.href] : [parsed.href];
  const deadline = Date.now() + timeoutMs;

  for (const candidate of candidates) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return null;
    try {
      const response = await fetch(candidate, {
        redirect: "follow",
        headers: {
          "User-Agent": BROWSER_UA,
          "Accept": "image/jpeg,image/png,image/webp,image/*;q=0.8,*/*;q=0.5",
          "Accept-Language": "ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7",
          "Referer": referer ?? `${new URL(candidate).origin}/`,
        },
        cache: "no-store",
        signal: AbortSignal.timeout(Math.min(8000, remaining)),
      });
      const contentType = response.headers.get("content-type") ?? "";
      if (!response.ok || !/^(image\/|application\/octet-stream)/i.test(contentType) ||
          Number(response.headers.get("content-length")) > MAX_BYTES) {
        void response.body?.cancel().catch(() => {});
        continue;
      }
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.length > MAX_BYTES) continue;
      const metadata = await sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();
      if (!metadata.format || !["jpeg", "png", "webp", "gif", "heif", "avif"].includes(metadata.format)) continue;
      const { w, h } = orientedSize(metadata);
      if (w < 5 || h < 5) continue;
      return { buffer, width: w, height: h, format: metadata.format };
    } catch { /* 다음 후보 */ }
  }
  return null;
}

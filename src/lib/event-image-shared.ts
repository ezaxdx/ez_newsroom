// 행사 Pick 이미지 규칙 — 서버·브라우저 공용(서버 전용 import 금지).
// 메일 카드는 가로 2:1(510×258)이고 이미지를 꽉 채워 자른다. 자른 뒤에도 80% 이상 남는 이미지를 "적합"으로 본다.

export const CARD_W = 510;
export const CARD_H = 258;
export const CARD_RATIO = CARD_W / CARD_H; // ≈ 1.977

export type ImageJudgement = "ok" | "crop" | "low";
export type Axis = "x" | "y" | null;

/** 자른 뒤 남는 비율 (이미지 비율과 카드 비율 중 작은 값 ÷ 큰 값) */
export function visibleFraction(w: number, h: number): number {
  const r = w / h;
  return Math.min(r, CARD_RATIO) / Math.max(r, CARD_RATIO);
}

export function axisOf(w: number, h: number): Axis {
  const r = w / h;
  if (Math.abs(r - CARD_RATIO) < 0.03) return null; // 거의 2:1 — 자를 부분이 없다
  return r < CARD_RATIO ? "y" : "x";
}

export function judgeImage(w: number, h: number): { judgement: ImageJudgement; ratio: number; visible: number; axis: Axis; reason: string } {
  const ratio = w / h;
  const visible = visibleFraction(w, h);
  const axis = axisOf(w, h);
  if (w < CARD_W) return { judgement: "low", ratio, visible, axis, reason: `폭이 ${w}px로 좁아 흐리게 보일 수 있어요` };
  if (visible < 0.8) {
    const reason = ratio < 0.9 ? "세로 포스터를 잘라 쓰고 있어요"
      : ratio < 1.58 ? "정사각형에 가까워 일부만 보여요"
      : "가로로 아주 길어 양옆이 잘려요";
    return { judgement: "crop", ratio, visible, axis, reason };
  }
  return { judgement: "ok", ratio, visible, axis, reason: "" };
}

export type ImageSource = "official" | "news" | "web" | "manual" | "collected";

/** convention_events.image_meta 형식 */
export type ImageMeta = {
  url?: string;                 // 이 검사 결과가 가리키는 image_url
  w?: number;
  h?: number;
  ai_offset?: number | null;    // AI가 제안한 자르는 위치(0~100)
  ai_reason?: string | null;
  years_seen?: number[];        // 이미지 안에 적힌 연도
  title?: string | null;        // 이미지 안에서 읽은 행사 제목
  crop_for?: string | null;     // 수동 위치(image_crop)가 어느 image_url에 대한 것인지
  crop_reason?: string | null;
  source?: ImageSource;
  assessed_at?: string;
};

/**
 * 메일에 쓸 자르는 위치. 수동 > AI 제안 > 자동(attention).
 * 수동·AI 값은 현재 image_url과 같은 이미지에 대해 저장된 것일 때만 유효하다(수집이 이미지를 바꾸면 자동으로 무효).
 */
export function effectiveCrop(
  imageUrl: string | null | undefined,
  imageCrop: number | null | undefined,
  meta: ImageMeta | null | undefined,
): { pos: number | null; from: "manual" | "ai" | "auto" } {
  if (imageUrl && typeof imageCrop === "number" && meta?.crop_for === imageUrl) return { pos: imageCrop, from: "manual" };
  if (imageUrl && meta?.url === imageUrl && typeof meta.ai_offset === "number") return { pos: meta.ai_offset, from: "ai" };
  return { pos: null, from: "auto" };
}

/** 이미지 안 연도와 행사 연도가 다르면 경고 문구, 아니면 null */
export function yearWarning(yearsSeen: number[] | undefined | null, eventYear: number | null): string | null {
  if (!eventYear || !yearsSeen || yearsSeen.length === 0) return null;
  if (yearsSeen.includes(eventYear)) return null;
  const list = [...new Set(yearsSeen)].sort().join(", ");
  const older = Math.max(...yearsSeen) < eventYear;
  return `이미지에 ${list}년이 적혀 있어요. 행사는 ${eventYear}년이라 ${older ? "지난 행사" : "다른 해"} 이미지일 수 있어요.`;
}

/** 방향 축을 따라 pos(0~100)만큼 움직인 2:1 창의 위치 (회전을 반영한 이미지 크기 기준). 자를 부분이 없으면 null */
export function cropRect(w: number, h: number, pos: number): { left: number; top: number; width: number; height: number } | null {
  const axis = axisOf(w, h);
  if (!axis) return null;
  const p = Math.min(100, Math.max(0, pos)) / 100;
  if (axis === "y") {
    const height = Math.min(h, Math.round(w / CARD_RATIO));
    return { left: 0, top: Math.round((h - height) * p), width: w, height };
  }
  const width = Math.min(w, Math.round(h * CARD_RATIO));
  return { left: Math.round((w - width) * p), top: 0, width, height: h };
}

// 뉴스레터 하단 상시 배너 — 여러 개를 등록해 각각 켜고 끌 수 있다.
// 저장 위치: curation_settings.newsletter_footer_banner (jsonb).
//   새 형식  { banners: [{ id, name?, image_url, link_url, enabled }] }  (name 은 관리 화면에서만 쓰는 이름)
//   옛 형식  { image_url, link_url, enabled }  ← 배너 1개짜리. 읽을 때 자동으로 목록 1개로 바꿔 준다(마이그레이션 불필요).

export type FooterBannerItem = { id: string; name?: string; image_url: string; link_url?: string; enabled: boolean };

export function normalizeFooterBanners(raw: unknown): FooterBannerItem[] {
  if (!raw || typeof raw !== "object") return [];
  const obj = raw as Record<string, unknown>;
  if (Array.isArray(obj.banners)) {
    return obj.banners.flatMap((b, i) => {
      if (!b || typeof b !== "object") return [];
      const x = b as Record<string, unknown>;
      const image_url = typeof x.image_url === "string" ? x.image_url.trim() : "";
      if (!image_url) return [];
      const link_url = typeof x.link_url === "string" && x.link_url.trim() ? x.link_url.trim() : undefined;
      const name = typeof x.name === "string" && x.name.trim() ? x.name.trim().slice(0, 60) : undefined;
      const id = typeof x.id === "string" && x.id ? x.id : `b${i}`;
      return [{ id, name, image_url, link_url, enabled: x.enabled === true }];
    });
  }
  if (typeof obj.image_url === "string" && obj.image_url.trim()) {
    const link_url = typeof obj.link_url === "string" && obj.link_url.trim() ? obj.link_url.trim() : undefined;
    return [{ id: "legacy", image_url: obj.image_url.trim(), link_url, enabled: obj.enabled === true }];
  }
  return [];
}

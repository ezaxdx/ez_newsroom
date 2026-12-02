"use client";

// 설정 탭 — 뉴스레터 하단 상시 배너. 여러 개를 등록해 각각 켜고 끌 수 있다.
// 한 번에 하나만 켤 수 있다(켜면 다른 배너는 자동으로 꺼짐). 여러 개를 동시에 노출하는 기능은 필요해질 때 추가. (저장 형식·메일 반영은 src/lib/footer-banners.ts)
import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button, Switch } from "@/components/admin/ui";
import SettingsCard from "@/components/admin/SettingsCard";
import { type FooterBannerItem } from "@/lib/footer-banners";

type Draft = FooterBannerItem & { file?: File | null };

function newId() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `b${Date.now()}${Math.random().toString(16).slice(2, 6)}`;
}

async function uploadImage(file: File): Promise<string> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch("/api/admin/newsletter/upload-image", { method: "POST", body: form });
  const json = await res.json();
  if (!res.ok || !json.url) throw new Error(json.error ?? "업로드 실패");
  return json.url as string;
}

export default function FooterBannersCard({ onSaved }: { onSaved?: () => void }) {
  const [banners, setBanners] = useState<Draft[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch("/api/admin/newsletter/footer-banner");
        const json = await res.json();
        if (alive && Array.isArray(json.data)) setBanners(json.data);
      } catch { /* 빈 목록 유지 */ }
      finally { if (alive) setLoading(false); }
    })();
    return () => { alive = false; };
  }, []);

  // 목록 전체를 저장 — 새로 고른 이미지는 먼저 올린 뒤 주소를 받아 함께 저장
  async function persist(list: Draft[]) {
    setBusy(true); setError(null); setSaved(false);
    try {
      const out: FooterBannerItem[] = [];
      for (const b of list) {
        const image_url = b.file ? await uploadImage(b.file) : b.image_url;
        if (!image_url) continue;   // 이미지가 없는 새 칸은 저장하지 않음
        out.push({ id: b.id, image_url, link_url: b.link_url?.trim() || undefined, enabled: b.enabled });
      }
      const res = await fetch("/api/admin/newsletter/footer-banner", {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ banners: out }),
      });
      const json = await res.json();
      if (!Array.isArray(json.data)) throw new Error(json.error ?? "저장 실패");
      // 아직 이미지가 없는 새 칸은 화면에 그대로 남긴다
      setBanners([...json.data, ...list.filter((b) => !b.file && !b.image_url)]);
      setSaved(true); onSaved?.();
      setTimeout(() => setSaved(false), 2000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "저장 실패");
    } finally {
      setBusy(false);
    }
  }

  const patch = (id: string, p: Partial<Draft>) => setBanners((bs) => bs.map((b) => (b.id === id ? { ...b, ...p } : b)));
  const toggle = (b: Draft, next: boolean) => {
    // 한 번에 하나만 노출 — 하나를 켜면 켜져 있던 다른 배너는 자동으로 꺼진다
    const list = banners.map((x) => (x.id === b.id ? { ...x, enabled: next } : next ? { ...x, enabled: false } : x));
    setBanners(list);
    if (b.image_url || b.file) void persist(list);   // 이미지가 있는 배너는 누르는 즉시 저장
  };
  const remove = (b: Draft) => {
    if ((b.image_url || b.file) && !window.confirm("이 배너를 삭제할까요? 다음 발송부터 메일에서 빠집니다.")) return;
    const list = banners.filter((x) => x.id !== b.id);
    setBanners(list);
    if (b.image_url) void persist(list);
  };

  const onCount = banners.filter((b) => b.enabled && (b.image_url || b.file)).length;
  const summary = loading ? "불러오는 중…" : onCount > 0 ? `${onCount}개 노출 중` : "꺼짐";

  return (
    <SettingsCard title="하단 상시 배너" summary={summary}>
      <div style={{ display: "flex", flexDirection: "column", gap: 12, maxWidth: 460 }}>
        <p style={{ margin: 0, fontSize: "var(--adm-fs-sm)", color: "var(--on-surface-variant)", lineHeight: 1.6 }}>
          배너를 여러 개 등록해 두고, 노출할 배너 하나만 켤 수 있습니다. 다른 배너를 켜면 켜져 있던 배너는 자동으로 꺼지고, 켜 둔 배너는 다음 발송부터 계속 노출됩니다. 권장 사이즈: 가로 560px, 세로는 자유(보통 120~160px), PNG/JPG
        </p>

        {!loading && banners.length === 0 && (
          <p style={{ margin: 0, fontSize: "var(--adm-fs-sm)", color: "var(--on-surface-variant)" }}>등록된 배너가 없어요. 아래 [배너 추가]로 만들어 주세요.</p>
        )}

        {banners.map((b, i) => (
          <div key={b.id} style={{ display: "flex", flexDirection: "column", gap: 8, padding: 12, borderRadius: 10, border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-lowest)" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Switch checked={b.enabled} label={`배너 ${i + 1} 노출`} disabled={busy} onChange={(next) => toggle(b, next)} />
              <span style={{ fontSize: "var(--adm-fs-base)", fontWeight: 600, flex: 1 }}>배너 {i + 1} · {b.enabled ? "노출 중" : "꺼짐"}</span>
              <Button variant="ghost" icon aria-label={`배너 ${i + 1} 삭제`} disabled={busy} onClick={() => remove(b)}><Trash2 size={16} /></Button>
            </div>

            {b.image_url && !b.file && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={b.image_url} alt="" style={{ width: "100%", maxWidth: 300, borderRadius: 6, border: "1px solid var(--surface-container-highest)" }} />
            )}

            <label style={{
              display: "block", padding: "8px 12px", borderRadius: 6, cursor: "pointer",
              border: `1px dashed ${b.file ? "var(--primary)" : "var(--surface-container-highest)"}`,
              background: "var(--surface-container-lowest)",
            }}>
              <span style={{ fontSize: "var(--adm-fs-sm)", fontWeight: 600 }}>
                {b.file ? `선택됨: ${b.file.name}` : b.image_url ? "이미지 교체하기" : "이미지 선택"}
              </span>
              <input type="file" accept="image/png,image/jpeg,image/webp" style={{ display: "none" }}
                onChange={(e) => patch(b.id, { file: e.target.files?.[0] ?? null })} />
            </label>

            <input type="text" placeholder="클릭 시 이동할 링크 (선택사항)" value={b.link_url ?? ""}
              onChange={(e) => patch(b.id, { link_url: e.target.value })} className="adm-input" />
          </div>
        ))}

        {error && <p style={{ margin: 0, fontSize: "var(--adm-fs-sm)", color: "var(--color-danger)" }}>{error}</p>}

        <div style={{ display: "flex", gap: 8 }}>
          <Button disabled={busy} onClick={() => setBanners((bs) => [...bs, { id: newId(), image_url: "", enabled: !bs.some((x) => x.enabled) }])}>
            <Plus size={14} />배너 추가
          </Button>
          <Button variant="primary" disabled={busy || banners.length === 0} onClick={() => void persist(banners)}>
            {busy ? "저장 중…" : saved ? "저장됨 ✓" : "저장"}
          </Button>
        </div>
      </div>
    </SettingsCard>
  );
}

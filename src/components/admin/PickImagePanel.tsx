"use client";

// 뉴스레터 "이번 호 Pick 4칸" 이미지 관리 — 카드 모양 미리보기, 판정, 끌어서 자르기, 후보 고르기, 연도 경고.
// 카드를 누르면 그 줄 아래에 편집 패널이 열린다(한 번에 하나).
import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import {
  CARD_W, CARD_H, CARD_RATIO, judgeImage, effectiveCrop, yearWarning, axisOf,
  type ImageMeta, type ImageSource, type ImageJudgement,
} from "@/lib/event-image-shared";
import { Button, Chip, Badge, Banner } from "@/components/admin/ui";
import { PICK_SWAP_ENABLED } from "@/lib/feature-flags";

type Pick = {
  id: string; event_name: string; start_date: string; end_date: string | null; venue: string | null; website: string | null;
  image_url: string | null; image_crop: number | null; image_meta: ImageMeta | null;
};
type Assess = {
  pending: boolean; failed?: boolean; w?: number; h?: number; judgement?: ImageJudgement; reason?: string;
  years: number[]; aiOffset: number | null; aiReason: string | null; title: string | null; aiError?: string;
};
type SwapCand = { id: string; event_name: string; start_date: string; end_date: string | null; venue: string | null; organizer: string | null; has_image: boolean; is_pick: boolean; score: number };
type Candidate = { url: string; source: ImageSource; host: string; w: number; h: number; ratio: number };
type Draft = { url: string; pos: number; changed: boolean; keepManual: boolean; reason: string | null; source?: ImageSource; a: Assess; loading: boolean; error: string };

const REASONS = ["제목이 잘려서", "사람·핵심 장면을 넣으려고", "로고를 넣으려고", "기타"];
const SOURCE_LABEL: Record<string, string> = { official: "공식 사이트", news: "뉴스 사진", web: "웹 이미지", manual: "직접 지정", collected: "수집 이미지" };

const enc = encodeURIComponent;
const thumbUrl = (url: string, pos: number | null) => `/api/image-proxy?url=${enc(url)}&crop=${pos == null ? "attention" : Math.round(pos)}`;
const fullUrl = (url: string) => `/api/admin/event-image/preview?url=${enc(url)}`;
const clamp = (n: number) => Math.min(100, Math.max(0, n));
const yearOf = (d: string) => { const y = Number(d.slice(0, 4)); return Number.isInteger(y) && y > 2000 ? y : null; };

function assessFromMeta(m: ImageMeta): Assess {
  const j = m.w && m.h ? judgeImage(m.w, m.h) : null;
  return { pending: false, w: m.w, h: m.h, judgement: j?.judgement, reason: j?.reason, years: m.years_seen ?? [], aiOffset: typeof m.ai_offset === "number" ? m.ai_offset : null, aiReason: m.ai_reason ?? null, title: m.title ?? null };
}

async function inspectApi(body: Record<string, unknown>): Promise<Assess> {
  try {
    const r = await fetch("/api/admin/event-image/inspect", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json();
    if (!r.ok || !j.ok) return { pending: false, failed: true, years: [], aiOffset: null, aiReason: null, title: null, reason: j.error ?? "이미지를 불러오지 못했어요" };
    return {
      pending: false, w: j.w, h: j.h, judgement: j.judgement, reason: j.reason,
      years: j.ai?.years ?? [], aiOffset: typeof j.ai?.offset === "number" ? j.ai.offset : null, aiReason: j.ai?.reason ?? null, title: j.ai?.title ?? null, aiError: j.ai?.error,
    };
  } catch {
    return { pending: false, failed: true, years: [], aiOffset: null, aiReason: null, title: null, reason: "검사 중 오류가 났어요" };
  }
}

// ── 끌어서 자르는 위치를 정하는 미리보기 ─────────────────────────────
function CropBox({ src, w, h, pos, onChange }: { src: string; w: number; h: number; pos: number; onChange: (p: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; pos: number } | null>(null);
  const axis = axisOf(w, h);
  const ratio = w / h;
  const objectPosition = axis === "y" ? `50% ${pos}%` : axis === "x" ? `${pos}% 50%` : "50% 50%";

  function freeRange(): number {
    const el = ref.current; if (!el || !axis) return 0;
    const r = el.getBoundingClientRect();
    return axis === "y" ? r.width / ratio - r.height : r.height * ratio - r.width;
  }
  function onMove(e: React.PointerEvent) {
    const d = drag.current; if (!d || !axis) return;
    const free = freeRange(); if (free <= 1) return;
    const delta = axis === "y" ? e.clientY - d.y : e.clientX - d.x;
    onChange(clamp(d.pos - (delta / free) * 100));
  }
  return (
    <div
      ref={ref}
      tabIndex={axis ? 0 : -1}
      role={axis ? "slider" : undefined}
      aria-label="자르는 위치 (끌거나 방향키로 조절)"
      aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pos)}
      onPointerDown={(e) => { if (!axis) return; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, pos }; }}
      onPointerMove={onMove}
      onPointerUp={() => { drag.current = null; }}
      onPointerCancel={() => { drag.current = null; }}
      onKeyDown={(e) => {
        if (!axis) return;
        const step = e.shiftKey ? 10 : 2;
        if (e.key === "ArrowUp" || e.key === "ArrowLeft") { e.preventDefault(); onChange(clamp(pos - step)); }
        if (e.key === "ArrowDown" || e.key === "ArrowRight") { e.preventDefault(); onChange(clamp(pos + step)); }
      }}
      style={{
        position: "relative", aspectRatio: `${CARD_W} / ${CARD_H}`, overflow: "hidden", borderRadius: 6,
        border: "1px solid var(--surface-container-highest)", background: "var(--surface-container)",
        cursor: axis ? "grab" : "default", touchAction: "none", userSelect: "none",
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt="" draggable={false} style={{ width: "100%", height: "100%", objectFit: "cover", objectPosition, display: "block", pointerEvents: "none" }} />
      {axis && (
        <span style={{ position: "absolute", right: 6, bottom: 6, fontSize: "var(--adm-fs-xs)", padding: "2px 8px", borderRadius: 4, background: "var(--surface-container-lowest)", color: "var(--on-surface-variant)", border: "1px solid var(--surface-container-highest)" }}>
          {axis === "y" ? "↕ 끌어서 이동" : "↔ 끌어서 이동"}
        </span>
      )}
    </div>
  );
}


export type PickStatus = { loading: boolean; needsCheck: number; yearWarnings: number };

/** onStatus: 확인할 것·연도 경고 개수를 부모(발송 전 확인 목록)에 알린다. onChanged: 이미지를 저장했을 때(미리보기를 다시 만들 때) 호출 */
export default function PickImagePanel({ onStatus, onChanged }: { onStatus?: (s: PickStatus) => void; onChanged?: () => void }) {
  const [picks, setPicks] = useState<Pick[]>([]);
  const [loading, setLoading] = useState(true);
  const [supported, setSupported] = useState(true);
  const [error, setError] = useState("");
  const [assess, setAssess] = useState<Record<string, Assess>>({});
  const [openId, setOpenId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [cands, setCands] = useState<{ loading: boolean; items: Candidate[]; note: string | null } | null>(null);
  const [urlInput, setUrlInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState("");
  // 직접 지정(행사 교체)
  const [pinned, setPinned] = useState<string[]>([]);
  const [pinSupported, setPinSupported] = useState(true);
  const [swapFor, setSwapFor] = useState<Pick | null>(null);
  const [swapQ, setSwapQ] = useState("");
  const [swapList, setSwapList] = useState<{ loading: boolean; items: SwapCand[]; error: string }>({ loading: false, items: [], error: "" });
  const [swapBusy, setSwapBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const r = await fetch("/api/admin/event-image/picks");
      const j = await r.json();
      if (!r.ok) { setError(j.error ?? "불러오지 못했어요"); setLoading(false); return; }
      const list: Pick[] = j.picks ?? [];
      setPicks(list); setSupported(j.supported !== false);
      setPinned(Array.isArray(j.pinned) ? j.pinned : []); setPinSupported(j.pinSupported !== false);
      const next: Record<string, Assess> = {}; const todo: Pick[] = [];
      for (const p of list) {
        if (!p.image_url) continue;
        const m = p.image_meta;
        if (m && m.url === p.image_url && m.w && m.h) next[p.id] = assessFromMeta(m);
        else { next[p.id] = { pending: true, years: [], aiOffset: null, aiReason: null, title: null }; todo.push(p); }
      }
      setAssess(next); setLoading(false);
      for (const p of todo) {
        const res = await inspectApi({ event_id: p.id, url: p.image_url, event_name: p.event_name, start_date: p.start_date, persist: true });
        setAssess((prev) => ({ ...prev, [p.id]: res }));
      }
    } catch { setError("불러오는 중 오류가 났어요"); setLoading(false); }
  }, []);
  // 처음 한 번 서버에서 불러온다(외부 데이터와 동기화). 비동기라 렌더 직후 상태 변경이 연쇄로 일어나지 않는다.
  useEffect(() => {
    const t = setTimeout(() => { void load(); }, 0);
    return () => clearTimeout(t);
  }, [load]);

  const stateOf = (p: Pick): "none" | "pending" | "failed" | ImageJudgement => {
    if (!p.image_url) return "none";
    const a = assess[p.id];
    if (!a || a.pending) return "pending";
    if (a.failed) return "failed";
    return a.judgement ?? "pending";
  };
  const needsCheck = picks.filter((p) => ["none", "crop", "low", "failed"].includes(stateOf(p))).length;
  const yearWarnings = picks.filter((p) => { const a = assess[p.id]; return !!a && !a.pending && !!yearWarning(a.years, yearOf(p.start_date)); }).length;
  useEffect(() => { onStatus?.({ loading, needsCheck, yearWarnings }); }, [loading, needsCheck, yearWarnings, onStatus]);

  async function searchSwap(q: string) {
    setSwapList((l) => ({ ...l, loading: true, error: "" }));
    try {
      const r = await fetch(`/api/admin/event-image/pick-candidates?q=${enc(q)}`);
      const j = await r.json();
      if (!r.ok) { setSwapList({ loading: false, items: [], error: j.error ?? "후보를 불러오지 못했어요" }); return; }
      setSwapList({ loading: false, items: j.candidates ?? [], error: "" });
    } catch { setSwapList({ loading: false, items: [], error: "후보를 불러오는 중 오류가 났어요" }); }
  }
  function openSwap(p: Pick) {
    setOpenId(null); setDraft(null); setCands(null); setToast("");
    setSwapFor(p); setSwapQ(""); setSwapList({ loading: true, items: [], error: "" });
    void searchSwap("");
  }
  async function doSwap(withId: string) {
    if (!swapFor) return;
    setSwapBusy(withId); setToast("");
    try {
      const r = await fetch("/api/admin/event-image/pick-swap", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ replace_id: swapFor.id, with_id: withId }) });
      const j = await r.json();
      if (!r.ok) { setSwapList((l) => ({ ...l, error: j.error ?? "바꾸지 못했어요" })); setSwapBusy(null); return; }
      setSwapFor(null);
      setToast("Pick 행사를 바꿨어요. 미리보기에도 바로 반영돼요");
      await load();
      onChanged?.();
    } catch { setSwapList((l) => ({ ...l, error: "바꾸는 중 오류가 났어요" })); }
    setSwapBusy(null);
  }
  async function resetPins() {
    if (!window.confirm("직접 지정한 Pick 을 풀고 자동 선정으로 되돌릴까요?")) return;
    setToast("");
    try {
      const r = await fetch("/api/admin/event-image/pick-swap", { method: "DELETE" });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setToast(j.error ?? "되돌리지 못했어요"); return; }
      setSwapFor(null); setToast("자동 선정으로 되돌렸어요");
      await load();
      onChanged?.();
    } catch { setToast("되돌리는 중 오류가 났어요"); }
  }

  function openCard(p: Pick) {
    if (openId === p.id) { setOpenId(null); setDraft(null); setCands(null); return; }
    setSwapFor(null);
    const a: Assess = assess[p.id] ?? { pending: false, years: [], aiOffset: null, aiReason: null, title: null };
    const eff = effectiveCrop(p.image_url, p.image_crop, p.image_meta);
    setOpenId(p.id); setCands(null); setUrlInput(""); setToast("");
    setDraft({ url: p.image_url ?? "", pos: eff.pos ?? a.aiOffset ?? 50, changed: false, keepManual: eff.from === "manual", reason: null, source: p.image_meta?.source, a, loading: false, error: "" });
  }

  // 새 이미지(후보·주소·파일)를 불러와 검사하고 편집 상태로 바꾼다
  async function loadImage(p: Pick, url: string, source: ImageSource) {
    setDraft((d) => (d ? { ...d, loading: true, error: "" } : d));
    const a = await inspectApi({ url, event_name: p.event_name, start_date: p.start_date, source });
    if (a.failed) { setDraft((d) => (d ? { ...d, loading: false, error: a.reason ?? "이미지를 불러오지 못했어요" } : d)); return; }
    setDraft({ url, pos: a.aiOffset ?? 50, changed: false, keepManual: false, reason: null, source, a, loading: false, error: "" });
  }

  async function findCandidates(p: Pick) {
    setCands({ loading: true, items: [], note: null });
    try {
      const r = await fetch("/api/admin/event-image/search", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: p.event_name, website: p.website, start_date: p.start_date, exclude: [p.image_url ?? ""] }) });
      const j = await r.json();
      setCands({ loading: false, items: j.candidates ?? [], note: r.ok ? j.note : (j.error ?? "검색에 실패했어요") });
    } catch { setCands({ loading: false, items: [], note: "검색 중 오류가 났어요" }); }
  }

  async function uploadFile(p: Pick, file: File) {
    setDraft((d) => (d ? { ...d, loading: true, error: "" } : d));
    const fd = new FormData(); fd.append("file", file);
    try {
      const r = await fetch("/api/admin/newsletter/upload-image", { method: "POST", body: fd });
      const j = await r.json();
      if (!r.ok || !j.url) { setDraft((d) => (d ? { ...d, loading: false, error: j.error ?? "업로드에 실패했어요" } : d)); return; }
      await loadImage(p, j.url, "manual");
    } catch { setDraft((d) => (d ? { ...d, loading: false, error: "업로드 중 오류가 났어요" } : d)); }
  }

  async function apply(p: Pick) {
    if (!draft || !draft.url) return;
    setSaving(true); setToast("");
    const urlChanged = draft.url !== p.image_url;
    const crop = draft.changed ? Math.round(draft.pos) : (!urlChanged && draft.keepManual ? p.image_crop : null);
    const a = draft.a;
    const meta: ImageMeta = { url: draft.url, w: a.w, h: a.h, ai_offset: a.aiOffset, ai_reason: a.aiReason, years_seen: a.years, title: a.title, source: draft.source ?? "manual", assessed_at: new Date().toISOString() };
    try {
      const r = await fetch("/api/admin/event-image/apply", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ event_id: p.id, image_url: draft.url, crop, crop_changed: draft.changed, auto_offset: a.aiOffset, reason: draft.reason, meta, width: a.w, height: a.h }),
      });
      const j = await r.json();
      if (!r.ok) { setToast(j.error ?? "저장에 실패했어요"); setSaving(false); return; }
      setToast(j.saved_crop === false ? "이미지는 저장했지만 자르는 위치는 저장하지 못했어요 (DB 마이그레이션 필요)" : "저장했어요");
      setOpenId(null); setDraft(null); setCands(null);
      await load();
      onChanged?.();
    } catch { setToast("저장 중 오류가 났어요"); }
    setSaving(false);
  }

  // ── 렌더 ────────────────────────────────────────────────
  const badge = (p: Pick) => {
    const s = stateOf(p);
    if (s === "none") return <Badge tone="danger">이미지 없음</Badge>;
    if (s === "pending") return <Badge>확인 중…</Badge>;
    if (s === "failed") return <Badge tone="danger">불러오기 실패 — 확인</Badge>;
    if (s === "ok") return <Badge tone="success">적합</Badge>;
    return <Badge tone="warning">{s === "low" ? "저해상도" : "포스터를 잘라 썼어요"} — 확인</Badge>;
  };

  const renderCard = (p: Pick) => {
    const s = stateOf(p); const a = assess[p.id];
    const eff = effectiveCrop(p.image_url, p.image_crop, p.image_meta);
    const warnText = a && !a.pending ? yearWarning(a.years, yearOf(p.start_date)) : null;
    const problem = s === "none" || s === "crop" || s === "low" || s === "failed";
    return (
      <div key={p.id} style={{ minWidth: 0 }}>
        <div
          onClick={() => openCard(p)}
          role="button" tabIndex={0}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openCard(p); } }}
          style={{
            cursor: "pointer", borderRadius: 8, padding: 6, background: "var(--surface-container-lowest)",
            border: openId === p.id ? "2px solid var(--primary)" : problem ? "2px dashed var(--on-surface-variant)" : "1px solid var(--surface-container-highest)",
          }}
        >
          <div style={{ position: "relative", aspectRatio: `${CARD_W} / ${CARD_H}`, borderRadius: 4, overflow: "hidden", background: "var(--surface-container)" }}>
            {p.image_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={thumbUrl(p.image_url, eff.pos)} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
            ) : (
              <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "var(--adm-fs-sm)", color: "var(--on-surface-variant)" }}>이미지 없음</div>
            )}
            {warnText && (
              <span className="fast-tooltip" style={{ position: "absolute", top: 6, right: 6, width: 20, height: 20, borderRadius: "50%", background: "var(--surface-container-lowest)", border: "1.5px solid var(--on-surface)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "var(--adm-fs-sm)", fontWeight: 700, cursor: "help" }}>
                !
                <span className="fast-tooltip-text" style={{ whiteSpace: "normal", width: 210, left: "auto", right: 0, transform: "none", textAlign: "left", lineHeight: 1.5 }}>{warnText}</span>
              </span>
            )}
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, marginTop: 6 }}>
            <span style={{ fontSize: "var(--adm-fs-sm)", fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}>{p.event_name}</span>
            <span style={{ display: "inline-flex", gap: 4, flexShrink: 0 }}>
              {pinned.includes(p.id) && <Badge tone="info">직접 지정</Badge>}
              {badge(p)}
            </span>
          </div>
        </div>
      </div>
    );
  };

  const renderEditor = (p: Pick) => {
    if (!draft) return null;
    const a = draft.a;
    const axis = a.w && a.h ? axisOf(a.w, a.h) : null;
    const warnText = yearWarning(a.years, yearOf(p.start_date));
    const autoPos = a.aiOffset;
    const dirtyAuto = autoPos != null && Math.round(draft.pos) !== Math.round(autoPos);
    return (
      <div className="adm-card" style={{ gridColumn: "1 / -1", border: "2px solid var(--primary)", padding: 12 }}>
        {PICK_SWAP_ENABLED && (
          <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 4 }}>
            <Button size="sm" onClick={() => openSwap(p)}>다른 행사로 교체</Button>
          </div>
        )}
        <p style={{ margin: "0 0 8px", fontSize: "var(--adm-fs-base)", fontWeight: 700 }}>
          {p.event_name}
          <span style={{ marginLeft: 8, fontSize: "var(--adm-fs-xs)", fontWeight: 400, color: "var(--on-surface-variant)" }}>
            {a.w && a.h ? `${a.w}×${a.h} · ${(a.w / a.h).toFixed(2)}:1` : ""}{draft.source ? ` · ${SOURCE_LABEL[draft.source] ?? ""}` : ""}
          </span>
        </p>

        {draft.loading && (
          <p style={{ margin: "0 0 8px", fontSize: "var(--adm-fs-sm)", color: "var(--on-surface-variant)", display: "flex", alignItems: "center", gap: 6 }}>
            <Loader2 size={13} style={{ animation: "spin 1s linear infinite" }} />이미지를 확인하는 중이에요…
          </p>
        )}
        {draft.error && <p className="adm-error">{draft.error}</p>}

        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.2fr) minmax(0, 1fr)", gap: 14, alignItems: "start" }}>
          <div style={{ minWidth: 0 }}>
            {draft.url && a.w && a.h ? (
              <>
                <p style={{ margin: "0 0 4px", fontSize: "var(--adm-fs-xs)", color: "var(--on-surface-variant)" }}>
                  {axis ? `메일에 나가는 모양 — 이미지를 마우스로 잡고 ${axis === "y" ? "위아래" : "좌우"}로 끌어서 위치를 정하세요` : "메일에 나가는 모양 — 거의 2:1이라 자를 부분이 없어요"}
                </p>
                <CropBox src={fullUrl(draft.url)} w={a.w} h={a.h} pos={draft.pos} onChange={(pos) => setDraft((d) => (d ? { ...d, pos, changed: true } : d))} />
                {dirtyAuto && (
                  <button type="button" className="adm-textlink" style={{ marginTop: 6, fontSize: "var(--adm-fs-sm)" }} onClick={() => setDraft((d) => (d ? { ...d, pos: autoPos ?? 50, changed: false, reason: null } : d))}>
                    자동 위치로 되돌리기
                  </button>
                )}
                {a.aiError && <p style={{ margin: "6px 0 0", fontSize: "var(--adm-fs-xs)", color: "var(--on-surface-variant)" }}>AI 제안을 받지 못해 자동(눈에 띄는 영역)으로 잘려요 — {a.aiError}</p>}
                {a.aiReason && !a.aiError && <p style={{ margin: "6px 0 0", fontSize: "var(--adm-fs-xs)", color: "var(--on-surface-variant)" }}>AI 제안: {a.aiReason}</p>}
              </>
            ) : (
              !draft.loading && <p style={{ margin: 0, fontSize: "var(--adm-fs-sm)", color: "var(--on-surface-variant)" }}>이미지가 없어요. 오른쪽에서 후보를 찾거나 주소·파일로 넣어 주세요.</p>
            )}
            {warnText && <p style={{ margin: "8px 0 0", fontSize: "var(--adm-fs-sm)", color: "var(--color-warning-fg)" }}>! {warnText}</p>}
            {a.reason && a.judgement !== "ok" && <p style={{ margin: "6px 0 0", fontSize: "var(--adm-fs-sm)", color: "var(--color-warning-fg)" }}>{a.reason}</p>}
          </div>

          <div style={{ minWidth: 0 }}>
            <p style={{ margin: "0 0 6px", fontSize: "var(--adm-fs-sm)", fontWeight: 600 }}>다른 이미지로 바꾸기</p>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
              <Button size="sm" onClick={() => findCandidates(p)} disabled={cands?.loading}>{cands?.loading ? "찾는 중…" : "후보 찾기"}</Button>
              <label className="adm-btn adm-btn--sm">
                파일 올리기
                <input type="file" accept="image/png,image/jpeg,image/webp" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadFile(p, f); e.target.value = ""; }} />
              </label>
            </div>
            <div style={{ display: "flex", gap: 4, marginBottom: 8 }}>
              <input type="text" value={urlInput} onChange={(e) => setUrlInput(e.target.value)} placeholder="이미지 주소(.jpg/.png)"
                onKeyDown={(e) => { if (e.key === "Enter" && urlInput.trim()) void loadImage(p, urlInput.trim(), "manual"); }} className="adm-input" style={{ flex: 1, minWidth: 0 }}
              />
              <Button disabled={!urlInput.trim()} onClick={() => void loadImage(p, urlInput.trim(), "manual")}>불러오기</Button>
            </div>

            {cands && (
              <div>
                {cands.loading && <p style={{ margin: 0, fontSize: "var(--adm-fs-sm)", color: "var(--on-surface-variant)", display: "flex", alignItems: "center", gap: 6 }}><Loader2 size={13} style={{ animation: "spin 1s linear infinite" }} />공식 사이트와 검색 결과를 확인하고 있어요 (최대 30초)</p>}
                {!cands.loading && cands.items.length === 0 && <p style={{ margin: 0, fontSize: "var(--adm-fs-sm)", color: "var(--on-surface-variant)" }}>{cands.note ?? "후보를 찾지 못했어요"}</p>}
                {cands.items.length > 0 && (
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 6 }}>
                    {cands.items.map((c) => (
                      <Button key={c.url} onClick={() => void loadImage(p, c.url, c.source)} style={{ textAlign: "left" }}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={thumbUrl(c.url, null)} alt="" style={{ width: "100%", aspectRatio: `${CARD_W} / ${CARD_H}`, objectFit: "cover", borderRadius: 3, display: "block", background: "var(--surface-container)" }} />
                        <span style={{ display: "block", marginTop: 3, fontSize: "var(--adm-fs-xs)", color: "var(--on-surface-variant)", lineHeight: 1.4 }}>
                          {SOURCE_LABEL[c.source]} · {c.w}px
                          {c.source === "news" && <span style={{ color: "var(--color-warning-fg)" }}> · 출처 확인</span>}
                        </span>
                      </Button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {draft.changed && (
          <div style={{ marginTop: 12, border: "1px dashed var(--outline-variant)", borderRadius: 6, padding: "8px 10px" }}>
            <p style={{ margin: "0 0 6px", fontSize: "var(--adm-fs-sm)", fontWeight: 600 }}>
              위치를 바꾸셨네요. 이유를 알려 주세요 <span style={{ fontWeight: 400, color: "var(--on-surface-variant)" }}>(선택 · 다음 자동 자르기에 참고해요)</span>
            </p>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {REASONS.map((r) => (
                <Chip key={r} className="adm-chip--sm" active={draft.reason === r} onClick={() => setDraft((d) => (d ? { ...d, reason: d.reason === r ? null : r } : d))}>{r}</Chip>
              ))}
            </div>
          </div>
        )}

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 6, marginTop: 12 }}>
          <Button onClick={() => { setOpenId(null); setDraft(null); setCands(null); }}>취소</Button>
          <Button variant="primary" disabled={saving || draft.loading || !draft.url} onClick={() => void apply(p)}>{saving ? "저장 중…" : "적용"}</Button>
        </div>
      </div>
    );
  };

  const renderSwap = (p: Pick) => (
    <div className="adm-card" style={{ gridColumn: "1 / -1", border: "2px solid var(--primary)", padding: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 8 }}>
        <p style={{ margin: 0, fontSize: "var(--adm-fs-base)", fontWeight: 700 }}>
          &ldquo;{p.event_name}&rdquo; 대신 넣을 행사
          <span style={{ marginLeft: 8, fontSize: "var(--adm-fs-xs)", fontWeight: 400, color: "var(--on-surface-variant)" }}>공개 중인 앞으로의 행사를 점수 순으로 보여줘요</span>
        </p>
        <Button size="sm" onClick={() => setSwapFor(null)}>닫기</Button>
      </div>
      {!pinSupported && (
        <Banner tone="warning" className="mb-2.5">
          <span>DB 마이그레이션 전이라 아직 바꿀 수 없어요. <code className="adm-code">supabase/migrations/20261202090000_add_newsletter_pick_pins.sql</code>을 먼저 실행해 주세요.</span>
        </Banner>
      )}
      <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
        <input className="adm-input" placeholder="행사명·장소·주최로 찾기" value={swapQ} onChange={(e) => setSwapQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") void searchSwap(swapQ); }} />
        <Button onClick={() => void searchSwap(swapQ)} disabled={swapList.loading}>검색</Button>
      </div>
      {swapList.error && <p className="adm-error">{swapList.error}</p>}
      {swapList.loading ? (
        <p className="adm-hint" style={{ display: "flex", alignItems: "center", gap: 6 }}><Loader2 size={13} style={{ animation: "spin 1s linear infinite" }} />후보를 불러오는 중…</p>
      ) : swapList.items.length === 0 ? (
        <p className="adm-hint">조건에 맞는 행사가 없어요.</p>
      ) : (
        <div className="adm-rows" style={{ maxHeight: 320, overflowY: "auto" }}>
          {swapList.items.map((c) => (
            <div key={c.id} className="adm-row">
              <div className="adm-row__main">
                <div className="adm-row__name">
                  <span>{c.event_name}</span>
                  {c.is_pick && <Badge tone="warning">이즈픽</Badge>}
                  {!c.has_image && <Badge>이미지 없음</Badge>}
                </div>
                <div className="adm-row__meta">
                  {c.start_date.slice(5).replace("-", ".")}{c.end_date && c.end_date !== c.start_date ? ` ~ ${c.end_date.slice(5).replace("-", ".")}` : ""}
                  {c.venue ? ` · ${c.venue}` : ""}{c.organizer ? ` · ${c.organizer}` : ""} · 점수 {c.score}
                </div>
              </div>
              <div className="adm-row__actions">
                <Button size="sm" variant="primary" disabled={!pinSupported || swapBusy !== null} onClick={() => void doSwap(c.id)}>{swapBusy === c.id ? "바꾸는 중…" : "이 행사로 교체"}</Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );

  const rows: Pick[][] = [];
  for (let i = 0; i < picks.length; i += 2) rows.push(picks.slice(i, i + 2));

  return (
    <div style={{ borderRadius: 8 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 6 }}>
        <p style={{ margin: 0, fontSize: "var(--adm-fs-base)", fontWeight: 700, color: "var(--on-surface)" }}>
          EZ Letter Pick 이미지 <span style={{ fontWeight: 400, color: "var(--on-surface-variant)" }}>— 이번 호에 나갈 {picks.length || 4}칸</span>
        </p>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 10, fontSize: "var(--adm-fs-sm)", color: needsCheck > 0 ? "var(--color-warning-fg)" : "var(--on-surface-variant)" }}>
          {pinned.length > 0 && (
            <button type="button" className="adm-textlink" style={{ fontSize: "var(--adm-fs-sm)" }} onClick={() => void resetPins()} title="직접 지정한 Pick 을 풀고 점수 순 자동 선정으로 돌아갑니다">자동 선정으로 되돌리기</button>
          )}
          {loading ? "" : needsCheck > 0 ? `확인할 것 ${needsCheck}` : "모두 적합"}
        </span>
      </div>
      {!supported && (
        <Banner tone="warning" className="mb-2.5">
          <span>DB 마이그레이션 전이라 자르는 위치와 이미지 검사 결과가 저장되지 않아요.
          <code className="adm-code" style={{ margin: "0 4px" }}>supabase/migrations/20261130090000_add_event_image_crop.sql</code>을 먼저 실행해 주세요.</span>
        </Banner>
      )}
      {error && <p className="adm-error">{error}</p>}
      {toast && <p role="status" className="adm-hint">{toast}</p>}

      {loading ? (
        <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: "var(--adm-fs-base)", color: "var(--on-surface-variant)" }}>
          <Loader2 size={14} style={{ animation: "spin 1s linear infinite" }} />이번 호 Pick 행사를 불러오는 중…
        </div>
      ) : picks.length === 0 ? (
        <p style={{ fontSize: "var(--adm-fs-base)", color: "var(--on-surface-variant)" }}>이번 호에 나갈 추천 행사가 없어요.</p>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 10 }}>
          {rows.map((row) => (
            <div key={row.map((p) => p.id).join("-")} style={{ display: "contents" }}>
              {row.map(renderCard)}
              {row.some((p) => p.id === openId) && renderEditor(row.find((p) => p.id === openId)!)}
              {swapFor && row.some((p) => p.id === swapFor.id) && renderSwap(swapFor)}
            </div>
          ))}
        </div>
      )}
      <p style={{ margin: "8px 0 0", fontSize: "var(--adm-fs-xs)", color: "var(--on-surface-variant)" }}>
        기준: 가로 {CARD_W}×{CARD_H}({CARD_RATIO.toFixed(2)}:1) 카드에 꽉 채워 보여요.
      </p>
    </div>
  );
}

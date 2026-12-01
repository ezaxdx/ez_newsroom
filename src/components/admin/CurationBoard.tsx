"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import type React from "react";
import { useRouter } from "next/navigation";
import {
  GripVertical, Eye, EyeOff, ArrowUp, ArrowDown, Trash2,
  Sparkles, Loader2, RefreshCw, TrendingUp, Pencil, ChevronDown, MoreHorizontal, Search,
} from "lucide-react";
import { NewsItem } from "@/lib/types";
import ArticleImg from "@/components/newsroom/ArticleImg";
import { calcLastScheduledRun } from "@/lib/schedule";
import { HelpTriggerConnected } from "@/components/admin/HelpPanel";
import SettingsCard from "@/components/admin/SettingsCard";
import CategoryEditor, { CategoryChangeDialog, CATEGORY_OPTIONS } from "@/components/admin/CategoryEditor";
import { useTabParam } from "@/lib/useTabParam";
import { storeCurationDraft,readCurationDraft,clearCurationDraft,assertDraftRestorable,sendCurationSave,type CurationSavePayload,type SaveItem } from '@/lib/curation-save';

type Tab = "live" | "staging" | "archive";

const DAY_KO: Record<number, string> = { 0: "일", 1: "월", 2: "화", 3: "수", 4: "목", 5: "금", 6: "토" };

function formatScheduleDays(days: number[]): string {
  if (!days || days.length === 0) return "";
  return [...days].sort((a, b) => a - b).map((d) => DAY_KO[d] ?? "").join("·");
}

/** KST 날짜+시간을 서버/클라이언트 동일하게 포맷 (locale 의존 없음) */
function formatKSTDateTime(ms: number): string {
  // UTC+9 offset 적용
  const d = new Date(ms + 9 * 60 * 60 * 1000);
  const month = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const hours = d.getUTCHours();
  const minutes = d.getUTCMinutes();
  const ampm = hours < 12 ? "오전" : "오후";
  const h = hours % 12 || 12;
  const mm = String(minutes).padStart(2, "0");
  return `${month}월 ${day}일 ${ampm} ${h}:${mm}`;
}

type Props = {
  initialNews: NewsItem[];
  temporaryArchiveEnabled?: boolean;
  qualityThresholds?: { auto_publish: number; staging: number };
  displayWindowDays?: number;
  scheduleDays?: number[];
  scheduleHour?: number;
  scheduleEnabled?: boolean;
  navCategories?: string[];
  lastRunISO?: string;      // "메인 표시 중"과 "아카이브"를 가르는 기준 시각 (서버가 정해서 내려줌)
  archiveTotal?: number;    // 아카이브 전체 건수 — 목록은 "더 보기"로 나눠 읽으므로 건수는 따로 받음
  lastRun?: { run_at: string; published: number; staged: number; failed: number } | null;   // 마지막 큐레이션 실행 요약 (헤더에 표시)
};

const ARCHIVE_PAGE = 30;
type ArchiveList = { ids: string[]; fetched: number; total: number; loading: boolean; error: string | null; loaded: boolean };
type OrderHistory = { id: string; created_at: string; category: string; reason: string | null; note: string | null;
  automatic_order: {title:string}[]; before_order: {title:string}[]; after_order: {title:string}[] };
const ORDER_REASONS: Record<string,string> = {business:"회사 사업 관련성",timing:"시의성·이번 시점의 중요도",readers:"임직원에게 읽힐 가치",balance:"주제·행사 균형",personal:"이번만 개인 취향"};


function isLive(item: NewsItem, lastRunMs: number) {
  return item.is_published && new Date(item.published_at).getTime() >= lastRunMs;
}
function isArchive(item: NewsItem, lastRunMs: number) {
  return item.is_published && new Date(item.published_at).getTime() < lastRunMs;
}

export default function CurationBoard({
  initialNews,
  temporaryArchiveEnabled = false,
  qualityThresholds = { auto_publish: 8, staging: 5 },
  displayWindowDays = 4,
  scheduleDays = [],
  scheduleHour = 9,
  scheduleEnabled = false,
  navCategories,
  lastRunISO,
  archiveTotal,
  lastRun,
}: Props) {
  const router = useRouter();
  const [items, setItems] = useState<NewsItem[]>(initialNews);
  const [saving, setSaving] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [running, setRunning] = useState(false);
  const [runResult, setRunResult] = useState<string | null>(null);
  const [tab, setTab] = useTabParam<Tab>("tab", "live");
  const [deletedIds, setDeletedIds] = useState<string[]>([]);
  const [republishIds, setRepublishIds] = useState<string[]>([]);
  const [orderReason, setOrderReason] = useState("");
  const [orderNote, setOrderNote] = useState("");
  const [orderNotice, setOrderNotice] = useState("");
  const [orderHistory, setOrderHistory] = useState<OrderHistory[]>([]);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [toolsOpen, setToolsOpen] = useState(false);
  const [toolPanel, setToolPanel] = useState<"history" | "restore" | "archive" | null>(null);
  const [query, setQuery] = useState("");
  const [observedAt] = useState(() => Date.now());
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const saveAttemptRef = useRef<{fingerprint:string;requestId:string}|null>(null);
  // 대기열 일괄 처리용 선택 상태
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // 저장할 때 "바뀐 것만" 보내려고 처음 읽은 값을 기억 — 아카이브에서 나중에 읽어 온 기사도 여기에 추가됨
  const baselineRef = useRef<Map<string, NewsItem>>(new Map(initialNews.map((n) => [n.id, n])));
  // 아카이브 탭은 카테고리별로 "더 보기"를 따로 이어 읽음 (키: 카테고리, 전체는 ALL)
  const [archiveLists, setArchiveLists] = useState<Record<string, ArchiveList>>({});

  useEffect(() => {
    setItems(initialNews);
    baselineRef.current = new Map(initialNews.map((n) => [n.id, n]));
    setArchiveLists({});
    setDeletedIds([]);
    setRepublishIds([]);
    setSelectedIds(new Set());
  }, [initialNews]);


  // 탭별 기사 분류
  // 스케줄이 활성화된 경우: 마지막 예약 실행 이후 발행분 = LIVE
  // 스케줄 없는 경우: 최근 displayWindowDays일 이내 발행분 = LIVE
  const lastRunMs = lastRunISO
    ? Date.parse(lastRunISO)
    : scheduleEnabled && scheduleDays.length > 0
      ? calcLastScheduledRun(scheduleDays, scheduleHour).getTime()
      : Date.now() - displayWindowDays * 24 * 60 * 60 * 1000;
  const live = items.filter((i) => isLive(i, lastRunMs));
  // 대기열은 품질점수 높은 순(동점이면 적합성 fit 높은 순)으로 정렬 — 발행할 만한 것부터 검토
  const staging = items
    .filter((i) => !i.is_published)
    .sort((a, b) =>
      (b.quality_score ?? 0) - (a.quality_score ?? 0) ||
      (b.quality_criteria?.fit ?? 0) - (a.quality_criteria?.fit ?? 0)
    );
  // 아카이브는 지금까지 "더 보기"로 읽어 온 것만 (선택한 카테고리 기준). 재발행·삭제한 기사는 자동으로 빠짐
  const itemsById = new Map(items.map((i) => [i.id, i]));

  // Top News 계산 (카테고리별 display_order 가장 낮은 live 기사)
  const categories = navCategories ?? [...new Set(live.map((i) => i.category))];
  const topNewsMap = new Map<string, NewsItem>();
  const sortedLive = [...live].sort((a, b) => a.display_order - b.display_order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const cat of categories) {
    const found = sortedLive.find((i) => i.category === cat);
    if (found) topNewsMap.set(cat, found);
  }
  const topNewsIds = new Set(Array.from(topNewsMap.values()).map((i) => i.id));

  // live 탭: 카테고리 순서(navCategories) → 카테고리 내 display_order
  const liveSortedByCat = [...live].sort((a, b) => {
    const ai = categories.indexOf(a.category);
    const bi = categories.indexOf(b.category);
    if (ai !== bi) return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
    return a.display_order - b.display_order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  });

  // 아카이브 건수: 서버가 센 전체 건수에서, 이 화면에서 재발행·삭제해 아카이브를 벗어난 기사를 뺌
  const archiveLeft = [...baselineRef.current.values()].filter((b) => isArchive(b, lastRunMs) && (() => { const cur = itemsById.get(b.id); return !cur || !isArchive(cur, lastRunMs); })()).length;
  const archiveCount = Math.max(0, (archiveTotal ?? 0) - archiveLeft);

  const tabMeta: { key: Tab; label: string; count: number }[] = [
    { key: "live",    label: "메인 표시 중", count: live.length },
    { key: "staging", label: "대기열",       count: staging.length },
    { key: "archive", label: "아카이브",     count: archiveCount },
  ];

  // ── 드래그 (메인 표시 중만) ──
  // 브라우저 기본 드래그앤드롭(HTML5)은 브라우저·확장 프로그램마다 동작이 달라서, 마우스 이동을 직접 읽는 방식으로 구현했다.
  // 손잡이(⋮⋮)를 잡고 끌면 되고, 같은 카테고리 안에서만 놓을 수 있다 (카테고리 묶음 순서는 고정이라 다른 묶음으로 끌면 화면이 안 바뀌고 '변경됨'만 남기 때문).
  const reorderItems = (fromId: string, toId: string, visible: NewsItem[]) => {
    // 화면에 보이는 목록(visible) 기준으로 계산 — 카테고리 필터가 걸려 있으면 전체 라이브 목록과 위치가 어긋나기 때문
    const from = visible.findIndex((i) => i.id === fromId);
    const to = visible.findIndex((i) => i.id === toId);
    if (from < 0 || to < 0 || from === to) return;
    const reordered = visible.map((i) => i.id);
    const [moved] = reordered.splice(from, 1);
    reordered.splice(to, 0, moved);
    setItems((prev) => {
      // 화면에 보이는 기사들에게만 새 순번(0,1,2...)을 매김 — 가려진 기사·아카이브·대기열의 display_order는 건드리지 않음.
      // 같은 값을 가진 기사끼리는 맞바꿔도 순서가 안 바뀌므로 매번 새 값을 매겨 확실히 갈라놓음
      const orderMap = new Map(reordered.map((id, i) => [id, i]));
      return prev.map((item) => orderMap.has(item.id) ? { ...item, display_order: orderMap.get(item.id)! } : item);
    });
  };

  const startDrag = (id: string, e: React.PointerEvent) => {
    if (saving || reorderDisabled || e.button !== 0) return;
    const src = itemsById.get(id);
    if (!src) return;
    e.preventDefault();
    const visible = filtered;          // 드래그하는 동안 목록은 바뀌지 않으므로 시작 시점 값을 그대로 쓴다
    const byId = itemsById;
    let over: string | null = null;
    let lastX = e.clientX, lastY = e.clientY;
    const prevSelect = document.body.style.userSelect;
    const prevCursor = document.body.style.cursor;
    document.body.style.userSelect = "none";
    document.body.style.cursor = "grabbing";
    setDraggingId(id); setOverId(null);

    const pick = () => {
      const el = document.elementFromPoint(lastX, lastY)?.closest("[data-card-id]") as HTMLElement | null;
      const cid = el?.dataset.cardId ?? null;
      over = cid && cid !== id && byId.get(cid)?.category === src.category ? cid : null;
      setOverId(over);
    };
    const onMove = (ev: PointerEvent) => { lastX = ev.clientX; lastY = ev.clientY; pick(); };
    // 화면 위·아래 끝에 가까우면 스크롤 — 긴 목록에서도 끌어서 옮길 수 있게
    const scroller = window.setInterval(() => {
      if (lastY < 90) { window.scrollBy(0, -14); pick(); }
      else if (lastY > window.innerHeight - 90) { window.scrollBy(0, 14); pick(); }
    }, 16);
    const end = (commit: boolean) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKey);
      window.clearInterval(scroller);
      document.body.style.userSelect = prevSelect;
      document.body.style.cursor = prevCursor;
      setDraggingId(null); setOverId(null);
      if (commit && over) reorderItems(id, over, visible);
    };
    const onUp = () => end(true);
    const onCancel = () => end(false);
    const onKey = (ev: KeyboardEvent) => { if (ev.key === "Escape") end(false); };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey);
  };

  // ── actions ──
  const togglePublish = (id: string) => {
    if(saving)return;
    setItems((prev) =>
      prev.map((item) => item.id === id ? { ...item, is_published: !item.is_published } : item)
    );
  };

  const moveItem = (id: string, dir: -1 | 1) => {
    if(saving)return;
    setItems((prev) => {
      // 화면에 보이는 목록 기준으로만 이동 — 필터가 걸린 상태에서 화면에 없는 기사와
      // 순서가 바뀌어 엉뚱한 기사의 display_order가 저장되는 것을 방지
      const visible = filtered;
      const idx = visible.findIndex((i) => i.id === id);
      if (idx < 0) return prev;
      const next = idx + dir;
      if (next < 0 || next >= visible.length) return prev;

      const swapped = visible.map((i) => i.id);
      [swapped[idx], swapped[next]] = [swapped[next], swapped[idx]];
      // 화면에 보이는 기사들에게만 새 순번(0,1,2...)을 매김 — 원래 값을 그대로 주고받으면
      // 같은 값을 가진 기사끼리는(흔함) 맞바꿔도 순서가 안 바뀌므로 매번 새로 매겨 확실히 갈라놓음
      const orderMap = new Map(swapped.map((sid, i) => [sid, i]));
      return prev.map((item) => orderMap.has(item.id) ? { ...item, display_order: orderMap.get(item.id)! } : item);
    });
  };

  // 카테고리 변경·다시 쓰기처럼 서버에 이미 저장된 변경을 화면 목록에 반영
  const patchItem = (id: string, patch: Partial<NewsItem>) => {
    const before = baselineRef.current.get(id);
    if (before) baselineRef.current.set(id, { ...before, ...patch });
    setItems((prev) => prev.map((i) => (i.id === id ? { ...i, ...patch } : i)));
  };

  const remove = (id: string) => {
    if(saving)return;
    if (!confirm("이 기사를 삭제할까요?")) return;
    setItems((prev) => prev.filter((i) => i.id !== id));
    setDeletedIds((prev) => [...prev, id]);
  };

  // ── 적합성 학습 표시 — 좋은 기사(적합 예시로 쌓기) / 부적합(사유와 함께 예시로 쌓고 재수집 차단 후 삭제) ──
  // 일반 삭제와 달리 다음 큐레이션의 적합성 판정에 반영됨. 서버에 바로 저장(“변경사항 저장” 불필요)
  const [likedIds, setLikedIds] = useState<Set<string>>(new Set());
  const [rejectItem, setRejectItem] = useState<NewsItem | null>(null);
  const [fitBusy, setFitBusy] = useState(false);
  const [fitError, setFitError] = useState("");
  const sendFitFeedback = async (id: string, verdict: "good" | "bad", reason?: string) => {
    setFitBusy(true); setFitError("");
    try {
      const res = await fetch("/api/admin/news/fit-feedback", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, verdict, reason }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? "저장 실패");
      if (verdict === "good") setLikedIds((prev) => new Set(prev).add(id));
      else { setItems((prev) => prev.filter((i) => i.id !== id)); setRejectItem(null); }
      return true;
    } catch (e) {
      const msg = e instanceof Error ? e.message : "저장 실패";
      if (verdict === "good") alert(msg); else setFitError(msg);
      return false;
    } finally {
      setFitBusy(false);
    }
  };
  const markGood = (item: NewsItem) => { if (!likedIds.has(item.id)) void sendFitFeedback(item.id, "good"); };

  // ── 기사 편집 (제목/요약/시사점/이미지 + 카테고리·레벨) — 편집 진입점을 이 창 하나로 모음 ──
  const [editingItem, setEditingItem] = useState<NewsItem | null>(null);
  const [editFocus, setEditFocus] = useState<"category" | "level" | undefined>(undefined);   // 카드의 배지에서 열었을 때 해당 항목으로 이동
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState("");
  const [rewriteFor, setRewriteFor] = useState<{ id: string; target: string } | null>(null);   // "다시 쓰기"를 고른 카테고리 변경

  const [editorWide, setEditorWide] = useState(true);
  const [editorRevision, setEditorRevision] = useState(0);
  const [editorIds, setEditorIds] = useState<string[]>([]);
  const [editNotice, setEditNotice] = useState("");
  const editDirty = useRef(false);
  const rewriteState = useRef({ busy: false, dirty: false });
  const rewritePreviousWide = useRef(false);
  const handleRewriteState = useCallback((state: { busy: boolean; dirty: boolean; comparing: boolean }) => {
    rewriteState.current = { busy: state.busy, dirty: state.dirty };
    if (state.comparing) setEditorWide(true);
  }, []);
  const boardPosition = useRef(0);
  const editorRoot = useRef<HTMLDialogElement>(null);
  const editorOpen = editingItem !== null;
  useEffect(() => {
    if (!editorOpen) return;
    const dialog = editorRoot.current;
    const previousOverflow = document.body.style.overflow;
    dialog?.showModal();
    document.body.style.overflow = "hidden";
    return () => { dialog?.close(); document.body.style.overflow = previousOverflow; };
  }, [editorOpen]);
  useEffect(() => {
    if (!editorOpen) return;
    const guard = (event: BeforeUnloadEvent) => {
      if (editDirty.current || rewriteState.current.dirty || rewriteState.current.busy || editSaving) { event.preventDefault(); event.returnValue = ""; }
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [editorOpen, editSaving]);
  const canLeaveEditor = () => {
    if (editSaving || rewriteState.current.busy) return false;
    return !(editDirty.current || rewriteState.current.dirty) || window.confirm("저장하지 않은 수정 내용 또는 적용하지 않은 새 글이 있습니다. 버리고 이동할까요?");
  };
  const openEdit = (item: NewsItem, focus?: "category" | "level") => {
    if (editingItem && !canLeaveEditor()) return;
    if (!editingItem) { boardPosition.current = window.scrollY; setEditorIds(filtered.map(row => row.id)); }
    editDirty.current = false; rewriteState.current = { busy: false, dirty: false };
    setRewriteFor(null); setEditError(""); setEditNotice(""); setEditFocus(focus); setEditingItem(item);
  };
  const closeEditor = () => {
    if (!canLeaveEditor()) return;
    editDirty.current = false; rewriteState.current = { busy: false, dirty: false };
    setEditingItem(null); setRewriteFor(null); setEditorWide(true); setEditError("");
    requestAnimationFrame(() => window.scrollTo({ top: boardPosition.current }));
  };

  type EditFields = { title: string; content_long?: string; summary_short: string; implications: string; image_url: string; level: string; category: string; categoryMode: "only" | "rewrite" };
  const saveEdit = async (fields: EditFields) => {
    if (!editingItem) return;
    setEditSaving(true);
    setEditError("");
    try {
      const res = await fetch("/api/admin/news/edit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: editingItem.id, title: fields.title, content_long: fields.content_long, summary_short: fields.summary_short, implications: fields.implications, image_url: fields.image_url, level: fields.level }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "저장 실패");
      const patch: Partial<NewsItem> = { ...(fields.content_long !== undefined && { content_long: fields.content_long }), title: fields.title, summary_short: fields.summary_short, implications: fields.implications, image_url: fields.image_url || null, level: fields.level as NewsItem["level"] };
      // 카테고리를 바꿨고 "카테고리만 변경"이면 이어서 저장, "다시 쓰기"면 저장 후 비교 창을 띄움
      if (fields.category !== editingItem.category && fields.categoryMode === "only") {
        const r2 = await fetch("/api/admin/news/category", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: editingItem.id, category: fields.category }) });
        const j2 = await r2.json();
        if (!r2.ok) throw new Error(j2.error ?? "카테고리 저장 실패 (제목·요약·레벨은 저장됨)");
        Object.assign(patch, { category: j2.category, category_edited: true, category_reason: null });
      }
      const id = editingItem.id;
      patchItem(id, patch);
      setEditingItem({ ...editingItem, ...patch });
      editDirty.current = false;
      setEditorRevision(value => value + 1);
      setEditNotice("저장했습니다.");
      if (fields.categoryMode === "rewrite") { rewritePreviousWide.current = editorWide; setRewriteFor({ id, target: fields.category }); }
    } catch (e) {
      setEditError(e instanceof Error ? e.message : "저장 실패");
    } finally {
      setEditSaving(false);
    }
  };
  // ── 대기열 일괄 처리 ──
  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };
  const toggleSelectAll = (ids: string[]) => {
    setSelectedIds((prev) => {
      const allSelected = ids.length > 0 && ids.every((id) => prev.has(id));
      return allSelected ? new Set() : new Set(ids);
    });
  };
  const bulkPublish = () => {
    if(saving)return;
    const ids = selectedIds;
    if (ids.size === 0) return;
    setItems((prev) => prev.map((i) => ids.has(i.id) ? { ...i, is_published: true, published_at: new Date().toISOString() } : i));
    setSelectedIds(new Set());
  };
  const bulkDelete = () => {
    if(saving)return;
    const ids = [...selectedIds];
    if (ids.length === 0) return;
    if (!confirm(`선택한 ${ids.length}건을 삭제할까요?`)) return;
    setItems((prev) => prev.filter((i) => !selectedIds.has(i.id)));
    setDeletedIds((prev) => [...prev, ...ids]);
    setSelectedIds(new Set());
  };

  // 아카이브 → 메인 재발행
  const republish = (id: string) => {
    if(saving)return;
    setItems((prev) =>
      prev.map((item) =>
        item.id === id
          ? { ...item, published_at: new Date().toISOString() }
          : item
      )
    );
    setRepublishIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
  };

  const handleSave = async () => {
    setSaving(true);
    let backedUp=false;
    try {
      // 실제로 바뀐 항목만 전송 — 매번 화면에 있는 뉴스 전체를 다시 쓰면 항목 수만큼 느려짐
      const initialById = baselineRef.current;
      const changedItems = items.filter((item) => {
        const before = initialById.get(item.id);
        if (!before) return true; // 원본에 없던 항목(방금 재발행 등)은 안전하게 포함
        return before.is_published !== item.is_published
          || before.display_order !== item.display_order
          || before.level !== item.level;
      });
      const core=(i:NewsItem):SaveItem=>({id:i.id,is_published:i.is_published,display_order:i.display_order,level:i.level});
      const payload:CurationSavePayload={items:changedItems.map(core),deletedIds,republishIds,orderReason,orderNote};
      const fingerprint=JSON.stringify(payload);
      if(saveAttemptRef.current?.fingerprint!==fingerprint)saveAttemptRef.current={fingerprint,requestId:crypto.randomUUID()};
      const requestId=saveAttemptRef.current.requestId;
      try {backedUp=storeCurationDraft(sessionStorage,{version:1,windowStart:lastRunMs,requestId,payload,
        baseline:changedItems.map(i=>initialById.get(i.id)).filter((i):i is NewsItem=>!!i).map(core)});}catch{/* Storage may be unavailable. */}
      const result=await sendCurationSave(payload,requestId,()=>setOrderNotice('일시적인 저장 오류로 한 번 다시 시도하고 있습니다.'));
      setDeletedIds([]);
      setRepublishIds([]);
      setOrderReason("");setOrderNote("");
      saveAttemptRef.current=null;
      try {clearCurationDraft(sessionStorage);}catch{/* Storage may be unavailable. */}
      setOrderNotice(result.order_history_recorded ? `저장했습니다. ${result.order_history_recorded}개 카테고리의 순서 변경을 기록했습니다.` : "저장했습니다.");
      if (toolPanel === "history") void loadOrderHistory();
      router.refresh(); // 홈 페이지 캐시 무효화 + 어드민 데이터 갱신
    } catch (e) {
      setOrderNotice(`저장하지 못했습니다. 화면의 편집 내용은 유지됩니다.${backedUp?' 새로고침 후에는 아래 ‘저장 오류 복구’에서 임시 편집안을 불러올 수 있습니다.':' 이 브라우저에서 임시 보관하지 못했으므로 화면을 유지한 채 다시 저장해주세요.'}`);
      alert(e instanceof Error ? e.message : "저장 중 오류가 발생했습니다.");
      console.error(e);
    } finally {
      setSaving(false);
    }
  };

  const restoreDraft = () => {
    try {
      const draft=readCurationDraft(sessionStorage);
      if(!draft){setOrderNotice('이 탭에 임시 보관된 편집안이 없습니다.');return;}
      assertDraftRestorable(draft,lastRunMs,baselineRef.current.values());
      const changes=new Map(draft.payload.items.map(i=>[i.id,i]));const removed=new Set(draft.payload.deletedIds);
      setItems([...baselineRef.current.values()].filter(i=>!removed.has(i.id)).map(i=>({...i,...changes.get(i.id)})));
      setDeletedIds(draft.payload.deletedIds);setRepublishIds(draft.payload.republishIds);setOrderReason(draft.payload.orderReason);setOrderNote(draft.payload.orderNote);
      saveAttemptRef.current={fingerprint:JSON.stringify(draft.payload),requestId:draft.requestId};
      setOrderNotice('임시 편집안을 화면에 복구했습니다. 확인 후 변경사항 저장을 눌러주세요.');
    }catch(e){setOrderNotice(e instanceof Error?e.message:'임시 편집안 복구 실패');}
  };

  const loadOrderHistory = async () => {
    setHistoryBusy(true);setHistoryError("");
    try {const r=await fetch("/api/admin/save-curation");const j=await r.json();if(!r.ok)throw new Error(j.error);setOrderHistory(j.data??[]);}
    catch(e){setHistoryError(e instanceof Error?e.message:"변경 기록 조회 실패");}
    finally{setHistoryBusy(false);}
  };

  const handleRunCuration = async () => {
    if (!confirm("RSS 피드에서 새 기사를 수집하고 AI로 생성합니다. 진행할까요?")) return;
    setRunning(true);
    setRunResult(null);
    try {
      const res = await fetch("/api/admin/run-curation", { method: "POST" });
      const text = await res.text();
      let json: Record<string, unknown>;
      try { json = JSON.parse(text); }
      catch { throw new Error(`서버 응답 파싱 실패 (status: ${res.status})\n${text.slice(0, 300)}`); }
      if (!res.ok) throw new Error((json.error as string) ?? `HTTP ${res.status}`);
      if (json.message) {
        setRunResult(`⏳ ${json.message}`);
      } else {
        const budgetNote = json.budget_exceeded ? " · ⚠️ 시간예산 초과로 일부 소스 스킵됨" : "";
        setRunResult(`✅ 발행 ${json.published}건 / 대기 ${json.staged}건 / 스킵 ${json.skipped}건 / 실패 ${json.failed}건${budgetNote}`);
      }
      router.refresh();
    } catch (e) {
      setRunResult(`❌ ${e instanceof Error ? e.message : "오류 발생"}`);
    } finally {
      setRunning(false);
    }
  };

  // ── 카테고리 필터 ──
  const [filterCat, setFilterCat] = useTabParam<string>("cat", "ALL");
  const archiveState = archiveLists[filterCat];
  const archive = (archiveState?.ids ?? []).map((id) => itemsById.get(id)).filter((i): i is NewsItem => !!i && isArchive(i, lastRunMs));
  const activeList = tab === "live" ? liveSortedByCat : tab === "staging" ? staging : archive;
  const CATEGORIES = [...new Set([...(navCategories ?? []), ...items.map((i) => i.category)])];

  // 아카이브 "더 보기" — 서버에서 30건씩 읽어 기사 목록(items)에 합치고, 이 카테고리의 읽은 순서를 이어 붙임
  const loadArchive = async (cat: string) => {
    const cur = archiveLists[cat];
    if (cur?.loading) return;
    const offset = cur?.fetched ?? 0;
    setArchiveLists((p) => ({ ...p, [cat]: { ids: cur?.ids ?? [], fetched: offset, total: cur?.total ?? 0, loaded: !!cur?.loaded, loading: true, error: null } }));
    try {
      const qs = new URLSearchParams({ before: new Date(lastRunMs).toISOString(), cat, offset: String(offset), limit: String(ARCHIVE_PAGE) });
      const res = await fetch(`/api/admin/news/archive?${qs}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "아카이브를 불러오지 못했습니다");
      const got = json.items as NewsItem[];
      for (const g of got) if (!baselineRef.current.has(g.id)) baselineRef.current.set(g.id, g);
      setItems((prev) => { const have = new Set(prev.map((i) => i.id)); return [...prev, ...got.filter((g) => !have.has(g.id))]; });
      setArchiveLists((p) => {
        const base = p[cat];
        const ids = [...(base?.ids ?? [])]; for (const g of got) if (!ids.includes(g.id)) ids.push(g.id);
        return { ...p, [cat]: { ids, fetched: offset + got.length, total: json.total ?? 0, loaded: true, loading: false, error: null } };
      });
    } catch (e) {
      setArchiveLists((p) => ({ ...p, [cat]: { ...(p[cat] ?? { ids: [], fetched: 0, total: 0, loaded: false }), loading: false, error: e instanceof Error ? e.message : "불러오기 실패" } }));
    }
  };
  // 아카이브 탭을 열거나 카테고리를 바꾸면, 아직 안 읽은 목록의 첫 30건을 읽음
  useEffect(() => {
    if (tab !== "archive") return;
    const cur = archiveLists[filterCat];
    if (!cur || (!cur.loaded && !cur.loading && !cur.error)) void loadArchive(filterCat);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, filterCat, archiveLists]);
  const q = query.trim().toLowerCase();
  const filtered = activeList.filter((i) => (filterCat === "ALL" || i.category === filterCat) && (!q || i.title.toLowerCase().includes(q) || (i.summary_short ?? "").toLowerCase().includes(q)));

  // 아카이브 날짜별 그룹핑 (KST 기준, 최신순)
  const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
  const archiveGroups: { dateLabel: string; dateMs: number; items: NewsItem[] }[] = [];
  if (tab === "archive") {
    const grouped: Record<string, { dateMs: number; items: NewsItem[] }> = {};
    for (const item of filtered) {
      const dKST = new Date(new Date(item.published_at).getTime() + KST_OFFSET_MS);
      // KST 자정 기준으로 그룹핑
      const dateMs = new Date(dKST.getUTCFullYear(), dKST.getUTCMonth(), dKST.getUTCDate()).getTime();
      const key = `${dKST.getUTCFullYear()}년 ${dKST.getUTCMonth() + 1}월 ${dKST.getUTCDate()}일`;
      if (!grouped[key]) grouped[key] = { dateMs, items: [] };
      grouped[key].items.push(item);
    }
    for (const [dateLabel, { dateMs, items }] of Object.entries(grouped)) {
      // 그룹 내 기사도 최신순
      items.sort((a, b) => new Date(b.published_at).getTime() - new Date(a.published_at).getTime());
      archiveGroups.push({ dateLabel, dateMs, items });
    }
    // 날짜 그룹 최신순
    archiveGroups.sort((a, b) => b.dateMs - a.dateMs);
  }

  const handleArchiveEdition = async (disable = false) => {
    if (saving || running || archiving) return;
    if (deletedIds.length || republishIds.length || items.some(item =>
      JSON.stringify(item) !== JSON.stringify(baselineRef.current.get(item.id)))) {
      setRunResult("먼저 변경사항을 저장한 뒤 아카이빙해 주세요."); return;
    }
    setArchiving(true);
    const request = async (body: Record<string, unknown>) => {
      const response = await fetch("/api/admin/news/archive", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "아카이빙 처리에 실패했습니다.");
      return result;
    };
    try {
      if (disable) {
        if (!window.confirm("자동 발행이 안정화됐다면 임시 아카이빙 기능을 종료하세요.\n종료 후 버튼과 실행 기능이 비활성화됩니다. 다시 사용하려면 운영 설정 변경이 필요합니다.\n종료할까요?")) return;
        await request({ action: "disable" });
        setRunResult("임시 아카이빙 기능을 종료했습니다.");
      } else {
        const preview = await request({ action: "preview" });
        if (!preview.available) { setRunResult("넘길 이전 회차 기사가 없습니다. 현재 회차는 그대로 유지됩니다."); return; }
        const message = formatKSTDateTime(Date.parse(preview.cutoff)) + " (한국시간) 이전의 메인 기사 " + preview.count + "건을 아카이브로 넘깁니다.\n"
          + "해당 시각 이후 기사 " + preview.kept + "건은 메인에 남습니다. 기사는 삭제되지 않습니다.\n"
          + (preview.kept === 0 ? "새 기사를 수동 발행하기 전까지 메인 기사 목록이 비게 됩니다.\n" : "")
          + "이전 회차를 아카이빙할까요?";
        if (!window.confirm(message)) return;
        const result = await request({ action: "archive", cutoff: preview.cutoff, boundary: preview.boundary, count: preview.count });
        setRunResult("이전 회차 " + result.count + "건을 아카이브로 넘겼습니다. 새 기사를 수동 발행할 수 있습니다.");
      }
      router.refresh();
    } catch (error) { setRunResult((error as Error).message); }
    finally { setArchiving(false); }
  };

  const orderChanged = live.some(i=>baselineRef.current.get(i.id)?.display_order!==i.display_order);
  const hasPendingChanges = deletedIds.length > 0 || republishIds.length > 0 || orderChanged;

  const editorList = editorIds.map(id => itemsById.get(id)).filter((row): row is NewsItem => !!row);
  const selectedIndex = editorList.findIndex(row => row.id === editingItem?.id);
  const editor = editingItem ? (
      <dialog ref={editorRoot} aria-label="기사 편집" className="fixed inset-y-0 left-auto right-0 m-0 p-0 border-0 h-dvh max-h-none max-w-full backdrop:bg-black/40" style={{ width: editorWide ? "min(1200px, 100vw)" : "min(680px, 100vw)", background: "var(--surface-container-lowest)", color: "var(--on-surface)", boxShadow: "-8px 0 32px #0002" }} onCancel={event => { event.preventDefault(); closeEditor(); }} onClick={event => { if (event.target === event.currentTarget) { const rect = event.currentTarget.getBoundingClientRect(); if (event.clientX < rect.left || event.clientX > rect.right) closeEditor(); } }}>
      <div className="flex flex-col h-full">
        <header className="flex items-center justify-between flex-wrap gap-3 p-4 border-b shrink-0" style={{ borderColor: "var(--surface-container-high)" }}>
          <div><h2 className="text-lg font-semibold m-0">{rewriteFor ? "기사 다시 쓰기" : "기사 편집"}</h2><p className="text-xs m-0 mt-1" style={{ color: "var(--on-surface-variant)" }}>{selectedIndex + 1} / {editorList.length} · {editingItem.category}</p></div>
          <div className="flex gap-2 flex-wrap">
            <button type="button" onClick={() => setEditorWide(value => !value)} className="px-3 py-2 rounded-md text-sm" style={{ background: "var(--surface-container-highest)" }}>{editorWide ? "좁게 보기" : "넓게 보기"}</button>
            <button type="button" onClick={closeEditor} disabled={editSaving} className="px-3 py-2 rounded-md text-sm disabled:opacity-50" style={{ background: "var(--surface-container-highest)" }}>닫기</button>
          </div>
        </header>
          <section className="min-w-0 min-h-0 flex-1" aria-label="기사 편집 내용">
            {rewriteFor ? <CategoryChangeDialog key={rewriteFor.id + rewriteFor.target} embedded item={editingItem} target={rewriteFor.target}
              onStateChange={handleRewriteState}
              onPatch={patch => { patchItem(editingItem.id, patch); setEditingItem(previous => previous ? { ...previous, ...patch } : previous); setEditNotice("변경 내용을 저장했습니다."); }}
              onClose={() => { setRewriteFor(null); rewriteState.current = { busy: false, dirty: false }; setEditorWide(rewritePreviousWide.current); setEditorRevision(value => value + 1); }} />
              : <EditArticlePanel key={editingItem.id + ":" + editorRevision} item={editingItem} focus={editFocus}
                categoryOptions={[...new Set([...(navCategories?.length ? navCategories : CATEGORY_OPTIONS), "EZPMP"])]}
                saving={editSaving} error={editError} notice={editNotice} onDirtyChange={value => { editDirty.current = value; }} onSave={saveEdit}
                onPrevious={selectedIndex > 0 ? () => openEdit(editorList[selectedIndex - 1]) : undefined}
                onNext={selectedIndex + 1 < editorList.length ? () => openEdit(editorList[selectedIndex + 1]) : undefined} />}
          </section>
      </div>
      </dialog>
    ) : null;

  // ── 화면 보조값 ──
  const orderMoved = live.filter((i) => { const b = baselineRef.current.get(i.id); return !!b && b.display_order !== i.display_order; }).length;
  const publishChanged = items.filter((i) => { const b = baselineRef.current.get(i.id); return !!b && b.is_published !== i.is_published; }).length;
  const isChanged = (i: NewsItem) => {
    const b = baselineRef.current.get(i.id);
    return republishIds.includes(i.id) || (!!b && (b.display_order !== i.display_order || b.is_published !== i.is_published));
  };
  const changeParts = [
    orderMoved > 0 ? `순서 ${orderMoved}건` : "",
    publishChanged > 0 ? `발행 상태 ${publishChanged}건` : "",
    deletedIds.length > 0 ? `삭제 ${deletedIds.length}건` : "",
    republishIds.length > 0 ? `재발행 ${republishIds.length}건` : "",
  ].filter(Boolean);
  const newStaging = staging.filter((i) => i.created_at && observedAt - new Date(i.created_at).getTime() < 48 * 60 * 60 * 1000).length;
  const catCount = (c: string) => (c === "ALL" ? activeList.length : activeList.filter((i) => i.category === c).length);
  const reorderDisabled = query.trim().length > 0;   // 검색으로 일부만 보이는 동안에는 순서 조정을 막는다 (안 보이는 기사와 순번이 겹치지 않게)

  // 저장하지 않은 변경을 마지막 저장 상태로 되돌림
  const revertAll = () => {
    if (saving) return;
    if (!window.confirm("저장하지 않은 변경을 모두 되돌릴까요?\n순서, 발행 상태, 삭제·재발행 표시가 마지막 저장 상태로 돌아가요.")) return;
    setItems([...baselineRef.current.values()]);
    setDeletedIds([]); setRepublishIds([]); setSelectedIds(new Set());
    setOrderReason(""); setOrderNote(""); setOrderNotice("");
    saveAttemptRef.current = null;
  };

  const openTool = (panel: "history" | "restore" | "archive") => {
    setToolsOpen(false);
    setToolPanel((cur) => (cur === panel ? null : panel));
    if (panel === "history" && toolPanel !== "history") void loadOrderHistory();
  };

  const card = (item: NewsItem, idx: number, over: { selected?: boolean; onToggleSelect?: (id: string) => void; tabOverride?: Tab } = {}) => (
    <ArticleCard
      key={item.id}
      item={item}
      idx={idx}
      tab={over.tabOverride ?? tab}
      qualityThresholds={qualityThresholds}
      isTopNews={(over.tabOverride ?? tab) !== "archive" && topNewsIds.has(item.id)}
      changed={isChanged(item)}
      dropTarget={overId === item.id}
      reorderDisabled={reorderDisabled || saving}
      observedAt={observedAt}
      dragging={draggingId === item.id}
      onGripDown={startDrag}
      onTogglePublish={togglePublish}
      onMove={moveItem}
      onRemove={remove}
      onRepublish={republish}
      onEdit={openEdit}
      onMarkGood={markGood}
      onReject={(it) => { setFitError(""); setRejectItem(it); }}
      liked={likedIds.has(item.id)}
      selected={over.selected}
      onToggleSelect={over.onToggleSelect}
    />
  );

  const kpiSub: Record<Tab, string> = {
    live: scheduleEnabled && scheduleDays.length > 0 ? `${formatScheduleDays(scheduleDays)} 큐레이션(${formatKSTDateTime(lastRunMs)}) 이후 발행분` : `발행 후 ${displayWindowDays}일 이내 기사`,
    staging: "직접 검토해서 발행할 기사",
    archive: "지난 회차 · 재발행하면 메인으로",
  };
  const panelBox: React.CSSProperties = { background: "var(--surface-container-lowest)", border: "1px solid var(--surface-container-highest)", borderRadius: 10 };
  const barBtn: React.CSSProperties = { height: 30, padding: "0 12px", borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap", border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-lowest)", color: "var(--on-surface)" };

  return (
    <div>
      {/* 헤더 — 제목, 마지막 실행 요약, 실행·도구 */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight m-0 flex items-center gap-2">큐레이션 보드 <HelpTriggerConnected /></h2>
          <p className="text-sm m-0 mt-0.5" style={{ color: "var(--on-surface-variant)" }}>
            {lastRun
              ? `마지막 실행 ${formatKSTDateTime(Date.parse(lastRun.run_at))} · 발행 ${lastRun.published} · 대기 ${lastRun.staged} · 실패 ${lastRun.failed}`
              : "드래그로 순서를 조정하고 발행 상태를 관리합니다"}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={handleRunCuration}
            disabled={running || archiving}
            className="flex items-center gap-2 h-9 px-4 rounded-md text-sm font-semibold disabled:opacity-50 transition-opacity hover:opacity-80 whitespace-nowrap"
            style={{ background: "var(--surface-container-lowest)", color: "var(--on-surface)", border: "1px solid var(--surface-container-highest)", cursor: "pointer" }}
          >
            {running ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
            {running ? "수집 중..." : "AI 큐레이션 실행"}
          </button>
          <div className="relative">
            <button onClick={() => setToolsOpen((o) => !o)} aria-expanded={toolsOpen}
              className="flex items-center gap-1.5 h-9 px-3 rounded-md text-sm font-semibold whitespace-nowrap"
              style={{ background: "var(--surface-container-lowest)", color: "var(--on-surface)", border: "1px solid var(--surface-container-highest)", cursor: "pointer" }}>
              도구 <ChevronDown size={13} />
            </button>
            {toolsOpen && (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setToolsOpen(false)} />
                <div className="absolute right-0 z-20 mt-1 py-1 rounded-lg" style={{ ...panelBox, minWidth: 190, boxShadow: "0 8px 24px color-mix(in srgb, var(--on-surface) 12%, transparent)" }}>
                  {([["history", "순서 변경 기록"], ["restore", "저장 오류 복구"], ...(temporaryArchiveEnabled ? [["archive", "이전 회차 아카이빙 (임시)"]] : [])] as [string, string][]).map(([key, text]) => (
                    <button key={key} onClick={() => openTool(key as "history" | "restore" | "archive")}
                      style={{ display: "block", width: "100%", textAlign: "left", padding: "8px 14px", fontSize: 13, background: "none", border: "none", cursor: "pointer", color: "var(--on-surface)" }}>
                      {text}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {orderNotice && <p role="status" className="text-sm mb-3" style={{ color: "var(--on-surface-variant)" }}>{orderNotice}</p>}
      {runResult && (
        <div className="mb-3 px-4 py-2.5 rounded-lg text-sm" style={{ ...panelBox, color: "var(--on-surface)" }}>{runResult}</div>
      )}

      {/* 도구 패널 */}
      {toolPanel === "history" && (
        <div className="mb-4 p-4 text-sm" style={panelBox}>
          <div className="flex items-center justify-between mb-2"><b>순서 변경 기록 · 최근 10건</b><button onClick={() => setToolPanel(null)} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--on-surface-variant)", fontSize: 12 }}>닫기</button></div>
          <div className="space-y-3">
            {historyBusy && <p className="m-0">불러오는 중...</p>}{historyError && <p role="alert" className="m-0">{historyError}</p>}
            {!historyBusy && !historyError && orderHistory.length === 0 && <p className="m-0">저장된 순서 변경 기록이 없습니다.</p>}
            {orderHistory.map((h) => (
              <div key={h.id} style={{ borderTop: "1px solid var(--surface-container-highest)", paddingTop: 10 }}>
                <p className="m-0">{formatKSTDateTime(Date.parse(h.created_at))} · {h.category} · {ORDER_REASONS[h.reason ?? ""] ?? "이유 미입력"}</p>
                <p className="m-0">자동 추천: {h.automatic_order.slice(0, 2).map((x) => x.title).join(" → ") || "추천 기록 없음"}</p>
                <p className="m-0">수정 전: {h.before_order.slice(0, 2).map((x) => x.title).join(" → ") || "없음"}</p>
                <p className="m-0">수정 후: {h.after_order.slice(0, 2).map((x) => x.title).join(" → ") || "없음"}</p>
                {h.note && <p className="m-0">{h.note}</p>}
              </div>
            ))}
          </div>
        </div>
      )}
      {toolPanel === "restore" && (
        <div className="mb-4 p-4 text-sm" style={panelBox}>
          <div className="flex items-center justify-between mb-2"><b>저장 오류 복구</b><button onClick={() => setToolPanel(null)} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--on-surface-variant)", fontSize: 12 }}>닫기</button></div>
          <p className="m-0">저장 시 이 탭에 임시 보관한 편집안을 불러옵니다. 같은 회차에서만 복구할 수 있습니다.</p>
          <button type="button" disabled={saving} onClick={restoreDraft} style={{ ...barBtn, marginTop: 10, opacity: saving ? 0.5 : 1 }}>임시 편집안 불러오기</button>
        </div>
      )}
      {toolPanel === "archive" && temporaryArchiveEnabled && (
        <div className="mb-4 p-4 text-sm" style={panelBox}>
          <div className="flex items-center justify-between mb-2"><b>이전 회차 아카이빙 (임시)</b><button onClick={() => setToolPanel(null)} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--on-surface-variant)", fontSize: 12 }}>닫기</button></div>
          <p className="m-0 mb-2 text-xs" style={{ color: "var(--on-surface-variant)" }}>자동 발행 실패 시 수동 발행을 준비하는 임시 기능입니다. 최근 예약 시각 이전 기사만 아카이브로 넘깁니다.</p>
          <div className="flex gap-3 items-center flex-wrap">
            <button onClick={() => void handleArchiveEdition()} disabled={archiving || saving || running} style={{ ...barBtn, opacity: archiving || saving || running ? 0.5 : 1 }}>
              {archiving ? "처리 중…" : "이전 회차 아카이빙"}
            </button>
            <button onClick={() => void handleArchiveEdition(true)} disabled={archiving || saving || running}
              className="text-xs underline disabled:opacity-50" style={{ background: "none", border: "none", color: "var(--on-surface-variant)", cursor: "pointer" }}>임시 기능 종료</button>
          </div>
        </div>
      )}

      {/* 탭을 겸하는 요약 카드 */}
      <div className="grid gap-3 mb-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
        {tabMeta.map(({ key, label, count }) => {
          const on = tab === key;
          return (
            <button key={key} type="button" aria-pressed={on}
              onClick={() => { setTab(key); setSelectedIds(new Set()); }}
              className="rounded-lg px-4 py-3 text-left"
              style={{ background: "var(--surface-container-lowest)", border: `1px solid ${on ? "var(--on-surface)" : "var(--surface-container-highest)"}`, cursor: "pointer", color: "var(--on-surface)" }}>
              <p className="text-[0.72rem] m-0 font-semibold" style={{ color: "var(--on-surface-variant)" }}>{label}</p>
              <p className="text-xl font-bold m-0 mt-0.5">
                {count}건
                {key === "staging" && newStaging > 0 && <span className="text-xs font-semibold ml-2" style={{ color: "var(--color-warning-fg)" }}>신규 {newStaging}</span>}
              </p>
              <p className="text-[0.7rem] m-0 mt-0.5" style={{ color: "var(--on-surface-variant)" }}>{kpiSub[key]}</p>
            </button>
          );
        })}
      </div>

      {/* Top News — 접어 두면 한 줄 */}
      <SettingsCard title="현재 Top News (히어로 슬라이드)" alert={categories.length > 0 && topNewsMap.size < categories.length}
        summary={categories.length === 0 ? "카테고리 없음" : topNewsMap.size === categories.length ? `${categories.join(" · ")} 모두 노출 중` : `${categories.length}개 중 ${topNewsMap.size}개 카테고리만 노출 중`}>
        <div className="flex flex-col gap-1.5">
          {categories.map((cat) => {
            const top = topNewsMap.get(cat);
            return (
              <div key={cat} className="flex items-center gap-2 text-xs">
                <span className="w-20 px-2 py-0.5 rounded-full text-center font-semibold flex-shrink-0" style={{ background: "var(--surface-container-high)", color: "var(--on-surface-variant)" }}>{cat}</span>
                {top
                  ? <span className="truncate font-medium" style={{ color: "var(--on-surface)" }}>{top.title}</span>
                  : <span style={{ color: "var(--on-surface-variant)" }}>— 표시 중인 기사 없음</span>}
              </div>
            );
          })}
        </div>
      </SettingsCard>

      {/* 카테고리 칩 + 검색 */}
      <div className="flex items-center gap-1.5 flex-wrap mb-3">
        {["ALL", ...CATEGORIES].map((cat) => {
          const on = filterCat === cat;
          return (
            <button key={cat} onClick={() => setFilterCat(cat)}
              style={{ padding: "3px 11px", borderRadius: 20, fontSize: 12, cursor: "pointer",
                border: `1px solid ${on ? "var(--on-surface)" : "var(--surface-container-highest)"}`,
                background: on ? "var(--on-surface)" : "var(--surface-container-lowest)",
                color: on ? "var(--surface-container-lowest)" : "var(--on-surface)" }}>
              {cat === "ALL" ? "전체" : cat} {catCount(cat)}
            </button>
          );
        })}
        <div className="relative ml-auto">
          <Search size={14} className="absolute" style={{ left: 10, top: 9, color: "var(--on-surface-variant)", pointerEvents: "none" }} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="제목 검색" aria-label="제목 검색"
            className="h-8 pl-8 pr-3 rounded-md text-sm outline-none w-56"
            style={{ background: "var(--surface-container-lowest)", border: "1px solid color-mix(in srgb, var(--on-surface) 28%, transparent)", color: "var(--on-surface)" }} />
        </div>
      </div>
      {reorderDisabled && tab === "live" && <p className="text-xs m-0 mb-3" style={{ color: "var(--on-surface-variant)" }}>검색 중에는 순서를 바꿀 수 없어요. 검색어를 지우면 다시 바꿀 수 있어요.</p>}

      {/* ── 대기열 일괄 처리 바 ── */}
      {tab === "staging" && filtered.length > 0 && (
        <div className="mb-3 flex items-center gap-3 flex-wrap px-3 py-2 rounded-lg" style={panelBox}>
          <label className="flex items-center gap-2 text-xs font-medium cursor-pointer" style={{ color: "var(--on-surface-variant)" }}>
            <input
              type="checkbox"
              checked={filtered.length > 0 && filtered.every((i) => selectedIds.has(i.id))}
              onChange={() => toggleSelectAll(filtered.map((i) => i.id))}
              style={{ cursor: "pointer" }}
            />
            전체 선택
          </label>
          <span className="text-xs" style={{ color: "var(--on-surface-variant)" }}>
            {selectedIds.size > 0 ? `${selectedIds.size}건 선택됨` : "품질점수 높은 순"}
          </span>
          <div className="flex-1" />
          <button onClick={bulkPublish} disabled={selectedIds.size === 0}
            className="flex items-center gap-1.5 h-8 px-3 rounded-md text-xs font-semibold disabled:opacity-40"
            style={{ background: "var(--primary)", color: "var(--color-on-fill)", border: "none", cursor: selectedIds.size ? "pointer" : "default" }}>
            <Eye size={13} /> 선택 발행
          </button>
          <button onClick={bulkDelete} disabled={selectedIds.size === 0}
            className="flex items-center gap-1.5 h-8 px-3 rounded-md text-xs font-semibold disabled:opacity-40"
            style={{ background: "var(--surface-container-lowest)", color: "var(--color-danger-fg)", border: "1px solid var(--surface-container-highest)", cursor: selectedIds.size ? "pointer" : "default" }}>
            <Trash2 size={13} /> 선택 삭제
          </button>
        </div>
      )}

      {/* ── 메인 표시 중 / 대기열 카드 목록 ── */}
      {tab !== "archive" && (
        <div className="flex flex-col gap-2">
          {tab === "live" && filtered.length > 0
            ? (() => {
                // 카테고리마다 머리글 띠가 있는 묶음으로 보여 준다 (전체 보기일 때)
                const groups: { cat: string; rows: { item: NewsItem; idx: number }[] }[] = [];
                filtered.forEach((item, idx) => {
                  const last = groups[groups.length - 1];
                  if (last && last.cat === item.category) last.rows.push({ item, idx });
                  else groups.push({ cat: item.category, rows: [{ item, idx }] });
                });
                if (filterCat !== "ALL") return groups.flatMap((g) => g.rows.map(({ item, idx }) => card(item, idx)));
                return groups.map((g) => {
                  const top = topNewsMap.get(g.cat);
                  return (
                    <section key={g.cat} className="mb-7">
                      <div className="flex items-center gap-3 mb-3">
                        <span className="px-3 py-1 rounded-full text-sm font-bold" style={{ background: "var(--on-surface)", color: "var(--surface-container-lowest)" }}>{g.cat}</span>
                        <span className="text-sm" style={{ color: "var(--on-surface-variant)" }}>{g.rows.length}건</span>
                        <div className="flex-1 h-px" style={{ background: "var(--surface-container-highest)" }} />
                        {top && <span className="text-xs truncate" style={{ color: "var(--on-surface-variant)", maxWidth: "50%" }} title={top.title}>TOP · {top.title}</span>}
                      </div>
                      <div className="flex flex-col gap-2">
                        {g.rows.map(({ item, idx }) => card(item, idx))}
                      </div>
                    </section>
                  );
                });
              })()
            : filtered.map((item, idx) => card(item, idx, tab === "staging" ? { selected: selectedIds.has(item.id), onToggleSelect: toggleSelect } : {}))
          }
          {filtered.length === 0 && <EmptyState tab={tab} />}
        </div>
      )}

      {/* ── 아카이브: 날짜별 그룹 ── */}
      {tab === "archive" && (
        <div className="flex flex-col gap-6">
          {archiveGroups.length === 0 && !archiveState?.loading && !archiveState?.error && <EmptyState tab="archive" />}
          {archiveState?.loading && archiveGroups.length === 0 && (
            <p className="text-xs m-0 flex items-center gap-2" style={{ color: "var(--on-surface-variant)" }}><Loader2 size={13} className="animate-spin" /> 아카이브를 불러오는 중…</p>
          )}
          {archiveGroups.map(({ dateLabel, items: groupItems }) => (
            <div key={dateLabel}>
              <div className="flex items-center gap-3 mb-2">
                <p className="text-xs font-semibold m-0" style={{ color: "var(--on-surface-variant)" }}>{dateLabel}</p>
                <div className="flex-1 h-px" style={{ background: "var(--surface-container-highest)" }} />
              </div>
              <div className="flex flex-col gap-2">
                {groupItems.map((item) => card(item, 0, { tabOverride: "archive" }))}
              </div>
            </div>
          ))}
          {archiveState?.error && (
            <p className="text-xs m-0" style={{ color: "var(--color-danger-fg)" }}>
              {archiveState.error} <button onClick={() => void loadArchive(filterCat)} style={{ background: "none", border: "none", color: "var(--primary)", cursor: "pointer", textDecoration: "underline", fontSize: "inherit" }}>다시 시도</button>
            </p>
          )}
          {archiveState?.loaded && (
            <div className="flex items-center justify-center gap-3 pb-2">
              <span className="text-xs" style={{ color: "var(--on-surface-variant)" }}>
                {archiveState.total}건 중 {archive.length}건 표시
              </span>
              {archiveState.ids.length < archiveState.total && (
                <button onClick={() => void loadArchive(filterCat)} disabled={archiveState.loading}
                  className="h-8 px-4 rounded-md text-xs font-semibold disabled:opacity-50 flex items-center gap-2"
                  style={{ background: "var(--surface-container-lowest)", color: "var(--on-surface)", border: "1px solid var(--surface-container-highest)", cursor: "pointer" }}>
                  {archiveState.loading && <Loader2 size={12} className="animate-spin" />}더 보기 ({ARCHIVE_PAGE}건)
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* ── 아래 고정 저장 바 — 변경이 있을 때만 나타남 ── */}
      {hasPendingChanges && (
        <div className="flex items-center gap-3 flex-wrap mt-4"
          style={{ position: "sticky", bottom: 12, zIndex: 20, background: "var(--on-surface)", color: "var(--surface-container-lowest)", borderRadius: 10, padding: "10px 14px", boxShadow: "0 8px 24px color-mix(in srgb, var(--on-surface) 28%, transparent)" }}>
          <span className="text-sm font-semibold">저장 안 한 변경이 있어요</span>
          <span className="text-xs" style={{ opacity: 0.75 }}>{changeParts.join(" · ")}</span>
          {orderChanged && (
            <>
              <select aria-label="순서 변경 이유 (선택)" disabled={saving} value={orderReason} onChange={(e) => setOrderReason(e.target.value)}
                className="h-8 rounded-md px-2 text-xs" style={{ background: "var(--surface-container-lowest)", color: "var(--on-surface)", border: "1px solid var(--surface-container-highest)" }}>
                <option value="">순서 변경 이유 (선택)</option>
                {Object.entries(ORDER_REASONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
              <input aria-label="순서 변경 이유 메모 (선택)" disabled={saving} value={orderNote} onChange={(e) => setOrderNote(e.target.value)} maxLength={500}
                placeholder="메모 (선택) 예: 연말이라 시장 전망을 읽으면 좋겠어서" title="개인 취향은 다음 자동 추천에 참고하지 않습니다."
                className="h-8 rounded-md px-2 text-xs grow min-w-[160px]" style={{ background: "var(--surface-container-lowest)", color: "var(--on-surface)", border: "1px solid var(--surface-container-highest)", maxWidth: 360 }} />
            </>
          )}
          <span className="ml-auto flex items-center gap-2">
            <button type="button" onClick={revertAll} disabled={saving}
              style={{ ...barBtn, background: "transparent", color: "var(--surface-container-lowest)", border: "1px solid color-mix(in srgb, var(--surface-container-lowest) 45%, transparent)", opacity: saving ? 0.5 : 1 }}>되돌리기</button>
            <button type="button" onClick={handleSave} disabled={saving || archiving}
              style={{ height: 30, padding: "0 16px", borderRadius: 6, fontSize: 12, fontWeight: 700, border: "none", background: "var(--surface-container-lowest)", color: "var(--on-surface)", cursor: saving || archiving ? "not-allowed" : "pointer", opacity: saving || archiving ? 0.5 : 1 }}>
              {saving ? "저장 중..." : "변경사항 저장"}
            </button>
          </span>
        </div>
      )}

      {rejectItem && (
        <RejectFitModal
          item={rejectItem}
          busy={fitBusy}
          error={fitError}
          onCancel={() => { setRejectItem(null); setFitError(""); }}
          onConfirm={(reason) => void sendFitFeedback(rejectItem.id, "bad", reason)}
        />
      )}
      {editor}
    </div>
  );
}

/* ── 부적합 표시 모달 — 사유를 골라 학습 예시로 남김 ── */
const REJECT_REASONS = ["주제 무관", "너무 일반적인 소식", "홍보성·광고성", "독자 업무와 거리 멂", "특정 산업 전용"];
function RejectFitModal({ item, busy, error, onCancel, onConfirm }: {
  item: NewsItem; busy: boolean; error: string;
  onCancel: () => void; onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState(REJECT_REASONS[0]);
  const [custom, setCustom] = useState("");
  const finalReason = reason === "직접 입력" ? custom.trim() : reason;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: "rgba(0,0,0,0.35)" }} onClick={onCancel}>
      <div className="w-full max-w-md rounded-xl p-5" style={{ background: "var(--surface-container-lowest)" }} onClick={(e) => e.stopPropagation()}>
        <p className="font-bold text-sm m-0 mb-1" style={{ color: "var(--on-surface)" }}>부적합으로 표시</p>
        <p className="text-xs m-0 mb-3 truncate" style={{ color: "var(--on-surface-variant)" }}>{item.title}</p>
        <p className="text-xs m-0 mb-2" style={{ color: "var(--on-surface-variant)" }}>
          이 기사는 삭제되고, 제목과 사유가 다음 큐레이션의 적합성 판정 예시로 들어갑니다. 같은 기사는 다시 수집되지 않습니다.
          (중복·오류라서 지우는 거라면 일반 삭제를 쓰세요 — 학습되지 않습니다)
        </p>
        <div className="flex flex-wrap gap-1.5 mb-3">
          {[...REJECT_REASONS, "직접 입력"].map((r) => (
            <button key={r} onClick={() => setReason(r)}
              className="px-2.5 py-1 rounded-full text-[0.72rem] font-semibold"
              style={{
                border: "1px solid var(--surface-container-highest)", cursor: "pointer",
                background: reason === r ? "var(--on-surface)" : "transparent",
                color: reason === r ? "var(--surface-container-lowest)" : "var(--on-surface-variant)",
              }}>{r}</button>
          ))}
        </div>
        {reason === "직접 입력" && (
          <input value={custom} onChange={(e) => setCustom(e.target.value)} maxLength={80} placeholder="예: 대학 홍보 기사"
            className="w-full text-sm mb-3"
            style={{ padding: "8px 10px", borderRadius: 6, border: "1px solid var(--surface-container-high)", background: "var(--surface-container-low)", color: "var(--on-surface)", outline: "none" }} />
        )}
        {error && <p className="text-xs m-0 mb-2" style={{ color: "var(--color-danger-fg)" }}>{error}</p>}
        <div className="flex justify-end gap-2">
          <button onClick={onCancel} className="px-3 py-1.5 rounded-md text-xs font-semibold"
            style={{ background: "var(--surface-container-highest)", color: "var(--on-surface-variant)", border: "none", cursor: "pointer" }}>취소</button>
          <button onClick={() => onConfirm(finalReason)} disabled={busy || !finalReason}
            className="flex items-center gap-1 px-3 py-1.5 rounded-md text-xs font-semibold"
            style={{ background: "var(--color-danger)", color: "var(--color-on-fill)", border: "none", cursor: busy || !finalReason ? "default" : "pointer", opacity: busy || !finalReason ? 0.6 : 1 }}>
            {busy && <Loader2 size={12} className="animate-spin" />} 부적합으로 표시
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── 목록 옆 기사 편집 패널 ── */
function EditArticlePanel({ item, focus, categoryOptions, saving, error, notice, onSave, onDirtyChange, onPrevious, onNext }: {
  item: NewsItem; focus?: "category" | "level"; categoryOptions: string[];
  saving: boolean; error: string; notice: string; onDirtyChange: (dirty: boolean) => void;
  onPrevious?: () => void; onNext?: () => void;
  onSave: (fields: { title: string; summary_short: string; content_long?: string; implications: string; image_url: string; level: string; category: string; categoryMode: "only" | "rewrite" }) => void;
}) {
  const initial = { title: item.title, summary_short: item.summary_short, content_long: "", implications: "", image_url: item.image_url ?? "", level: item.level ?? "Intermediate", category: item.category };
  const [fields, setFields] = useState(initial);
  const [baseline, setBaseline] = useState(initial);
  const [detailState, setDetailState] = useState<"loading" | "ready" | "error">("loading");
  const [reload, setReload] = useState(0);
  const [pane, setPane] = useState<"content" | "image" | "rewrite">("content");
  const classRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    let alive = true;
    (async () => {
      setDetailState("loading");
      try {
        const response = await fetch("/api/admin/news/detail?id=" + encodeURIComponent(item.id), { signal: controller.signal });
        const detail = await response.json();
        if (!response.ok) throw new Error(detail.error ?? "불러오기 실패");
        if (alive) {
          const values = { title: detail.title ?? item.title, summary_short: detail.summary_short ?? item.summary_short,
            content_long: detail.content_long ?? "", implications: detail.implications ?? "", image_url: detail.image_url ?? item.image_url ?? "",
            level: detail.level ?? item.level ?? "Intermediate", category: detail.category ?? item.category };
          setFields(values); setBaseline(values); setDetailState("ready");
        }
      } catch { if (alive) setDetailState("error"); }
    })();
    return () => { alive = false; controller.abort(); };
  }, [item, reload]);
  const dirty = JSON.stringify(fields) !== JSON.stringify(baseline);
  useEffect(() => { onDirtyChange(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => { if (focus && detailState === "ready") classRef.current?.scrollIntoView({ block: "nearest" }); }, [focus, detailState]);
  const update = (key: keyof typeof fields, value: string) => setFields(previous => ({ ...previous, [key]: value }));
  const inputStyle: React.CSSProperties = { background: "var(--surface-container-lowest)", border: "1px solid var(--surface-container-high)", borderRadius: 6, color: "var(--on-surface)", padding: "9px 11px", fontSize: "0.875rem", fontWeight: 400, lineHeight: 1.7, width: "100%", boxSizing: "border-box" };
  const valid = detailState === "ready" && !!fields.title.trim() && !!fields.summary_short.trim() && (!!fields.content_long.trim() || fields.content_long === baseline.content_long);
  return <div className="flex flex-col h-full min-h-0">
    <div className="flex gap-2 flex-wrap p-4 border-b shrink-0" style={{ borderColor: "var(--surface-container-high)" }} role="tablist" aria-label="기사 편집 항목">
      {([['content', '기사 내용'], ['image', '이미지·원문'], ['rewrite', '기사 다시 쓰기']] as const).map(([key, label]) =>
        <button key={key} type="button" role="tab" aria-selected={pane === key} aria-controls={"edit-pane-" + item.id} disabled={saving} onClick={() => setPane(key)} className="px-3 py-2 rounded-md text-sm" style={{ background: pane === key ? "var(--primary)" : "var(--surface-container-highest)", color: pane === key ? "var(--on-primary)" : "var(--on-surface)" }}>{label}</button>)}
    </div>
    <div className="overflow-y-auto p-4 sm:p-6 flex-1" id={"edit-pane-" + item.id} role="tabpanel" aria-label={pane === 'rewrite' ? '기사 다시 쓰기' : pane === 'image' ? '이미지·원문' : '기사 내용'}>
      {detailState === "loading" && <p role="status" className="text-sm">기사 내용을 불러오는 중…</p>}
      {detailState === "error" && <div role="alert" className="text-sm mb-4">기사 내용을 불러오지 못했습니다. <button type="button" className="underline" onClick={() => setReload(value => value + 1)}>다시 불러오기</button></div>}
      <fieldset disabled={saving || detailState !== "ready"} className="border-0 p-0 m-0 min-w-0 flex flex-col gap-4 disabled:opacity-60">
        {pane === "content" && <>
          <label className="text-xs font-semibold">제목<textarea rows={2} className="block mt-2" value={fields.title} onChange={e => update('title', e.target.value)} style={inputStyle} /></label>
          <div ref={classRef} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="text-xs font-semibold">카테고리<select className="block mt-2" value={fields.category} onChange={e => update('category', e.target.value)} style={inputStyle}>{[...new Set([...categoryOptions, fields.category])].map(value => <option key={value}>{value}</option>)}</select></label>
            <label className="text-xs font-semibold">레벨<select className="block mt-2" value={fields.level} onChange={e => update('level', e.target.value)} style={inputStyle}>{['Beginner','Intermediate','Advanced'].map(value => <option key={value}>{value}</option>)}</select></label>
          </div>
          <label className="text-xs font-semibold">요약<textarea rows={3} className="block mt-2" value={fields.summary_short} onChange={e => update('summary_short', e.target.value)} style={inputStyle} /></label>
          <label className="text-xs font-semibold">본문<textarea rows={8} className="block mt-2" value={fields.content_long} onChange={e => update('content_long', e.target.value)} style={inputStyle} /></label>
          <label className="text-xs font-semibold">시사점<textarea rows={8} className="block mt-2" value={fields.implications} onChange={e => update('implications', e.target.value)} style={inputStyle} /></label>
          <p className="text-xs m-0" style={{ color: "var(--on-surface-variant)" }}>여기서 카테고리·레벨을 바꾸면 분류 값만 저장됩니다. 글도 바꾸려면 ‘기사 다시 쓰기’를 선택하세요.</p>
        </>}
        {pane === "image" && <>
          <div className="relative rounded-lg overflow-hidden" style={{ aspectRatio: "16 / 9", background: "var(--surface-container-low)" }}><ArticleImg src={fields.image_url} alt="기사 대표 이미지" style={{ width: "100%", height: "100%", objectFit: "contain" }} /></div>
          <label className="text-xs font-semibold">이미지 URL<input className="block mt-2" value={fields.image_url} onChange={e => update('image_url', e.target.value)} style={inputStyle} /></label>
          <div className="text-xs">원문 주소<p className="break-all mt-2">{item.original_url}</p><a href={item.original_url} target="_blank" rel="noopener noreferrer" className="underline">원문 새 탭에서 보기</a></div>
        </>}
        {pane === "rewrite" && <>
          <h3 className="text-base font-semibold m-0">카테고리 관점으로 다시 쓰기</h3>
          <p className="text-sm m-0">현재 입력한 내용을 먼저 저장한 뒤 새 글을 만듭니다. 새 글은 지금 글과 비교하고 교체를 선택해야 적용됩니다.</p>
          <label className="text-xs font-semibold">다시 쓸 카테고리<select className="block mt-2" value={fields.category} onChange={e => update('category', e.target.value)} style={inputStyle}>{[...new Set([...categoryOptions, fields.category])].map(value => <option key={value}>{value}</option>)}</select></label>
          <p className="text-xs m-0" style={{ color: "var(--on-surface-variant)" }}>다음 화면에서 글 수준을 유지하거나 변경할 수 있습니다. 원문을 확보하지 못한 기사는 카테고리만 변경할 수 있습니다.</p>
        </>}
      </fieldset>
    </div>
    <footer className="p-4 border-t shrink-0 flex flex-wrap items-center justify-between gap-3" style={{ borderColor: "var(--surface-container-high)", background: "var(--surface-container-lowest)" }}>
      <span role={error ? "alert" : "status"} className="text-xs" style={{ color: error ? "var(--color-danger-fg)" : "var(--on-surface-variant)" }}>{error || (dirty ? "저장하지 않은 변경사항" : notice || "수정사항 없음")}</span>
      <div className="flex gap-2 flex-wrap">
        <button type="button" disabled={saving || !onPrevious} onClick={onPrevious} className="px-3 py-2 rounded text-sm disabled:opacity-40" style={{ background: "var(--surface-container-highest)" }}>이전</button>
        <button type="button" disabled={saving || !onNext} onClick={onNext} className="px-3 py-2 rounded text-sm disabled:opacity-40" style={{ background: "var(--surface-container-highest)" }}>다음</button>
        <button type="button" disabled={saving || !valid} onClick={() => onSave({ ...fields, content_long: fields.content_long === baseline.content_long ? undefined : fields.content_long, categoryMode: pane === "rewrite" ? "rewrite" : "only" })} className="px-4 py-2 rounded text-sm font-semibold disabled:opacity-40" style={{ background: "var(--primary)", color: "var(--on-primary)" }}>{saving ? "저장 중…" : pane === "rewrite" ? "저장 후 다시 쓰기" : "저장"}</button>
      </div>
    </footer>
  </div>;
}

/* ── 카드 컴포넌트 ── */
function ArticleCard({
  item, tab, qualityThresholds, isTopNews, changed, dropTarget, reorderDisabled, observedAt,
  dragging, onGripDown,
  onTogglePublish, onMove, onRemove, onRepublish, onEdit, onMarkGood, onReject, liked,
  selected, onToggleSelect,
}: {
  onMarkGood: (item: NewsItem) => void;
  onReject: (item: NewsItem) => void;
  liked: boolean;
  item: NewsItem;
  idx: number;
  tab: Tab;
  qualityThresholds: { auto_publish: number; staging: number };
  isTopNews: boolean;
  changed: boolean;
  dropTarget: boolean;
  reorderDisabled: boolean;
  observedAt: number;
  dragging: boolean;
  onGripDown: (id: string, e: React.PointerEvent) => void;
  onTogglePublish: (id: string) => void;
  onMove: (id: string, dir: -1 | 1) => void;
  onRemove: (id: string) => void;
  onRepublish: (id: string) => void;
  onEdit: (item: NewsItem, focus?: "category" | "level") => void;
  selected?: boolean;
  onToggleSelect?: (id: string) => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const isDraggable = tab === "live" && !reorderDisabled;
  const menuItem: React.CSSProperties = { display: "block", width: "100%", textAlign: "left", padding: "7px 14px", fontSize: 13, background: "none", border: "none", cursor: "pointer", color: "var(--on-surface)", whiteSpace: "nowrap", textDecoration: "none" };
  const actionBtn: React.CSSProperties = { display: "inline-flex", alignItems: "center", gap: 5, height: 28, padding: "0 10px", borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap", border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-lowest)", color: "var(--on-surface)" };

  return (
    <div
      data-card-id={item.id}
      className="flex flex-wrap items-center gap-3 px-4 py-3 rounded-lg"
      style={{
        background: dropTarget ? "var(--surface-container-low)" : changed ? "var(--color-warning-bg)" : "var(--surface-container-lowest)",
        border: `${dropTarget ? 2 : 1}px solid ${dropTarget || isTopNews ? "var(--primary)" : "var(--surface-container-highest)"}`,
        opacity: dragging ? 0.45 : 1,
      }}
    >
      {/* 대기열 선택 체크박스 (staging 탭에서만) / 드래그 손잡이 */}
      {onToggleSelect ? (
        <input type="checkbox" checked={!!selected} onChange={() => onToggleSelect(item.id)} aria-label="기사 선택" className="flex-shrink-0" style={{ cursor: "pointer", width: 16, height: 16 }} />
      ) : (
        isDraggable ? (
          <span role="button" aria-label="끌어서 순서 바꾸기" title="끌어서 순서를 바꿔요 (같은 카테고리 안에서)" onPointerDown={(e) => onGripDown(item.id, e)}
            className="flex-shrink-0 flex items-center justify-center rounded" style={{ width: 24, height: 32, cursor: "grab", touchAction: "none", color: "var(--on-surface-variant)" }}>
            <GripVertical size={18} />
          </span>
        ) : <span className="flex-shrink-0" style={{ width: 24 }} />
      )}

      {/* content */}
      <div className="flex-1 min-w-[200px]">
        <div className="flex items-center gap-1.5 mb-1 flex-wrap">
          {isTopNews && (
            <span className="flex items-center gap-1 px-2 py-0.5 rounded-full text-[0.65rem] font-bold" style={{ background: "var(--primary)", color: "var(--color-on-fill)" }}>
              <TrendingUp size={9} /> TOP
            </span>
          )}
          <CategoryEditor item={item} onOpen={() => onEdit(item, "category")} />
          <button
            title="클릭하면 기사 편집 창이 열립니다 (레벨은 값만 바뀌고 글은 다시 쓰이지 않습니다. 저장하면 AI 레벨 판정의 참고 사례로 쌓입니다.)"
            onClick={() => onEdit(item, "level")}
            className="px-2 py-0.5 rounded-full text-[0.65rem] font-semibold"
            style={{ background: "var(--surface-container-high)", color: "var(--on-surface-variant)", border: "none", cursor: "pointer" }}
          >
            {item.level ?? "Intermediate"}
          </button>
          {item.quality_score != null && (
            <span
              className="text-[0.7rem] font-semibold"
              style={{ color: item.quality_score >= qualityThresholds.auto_publish ? "var(--on-surface)" : "var(--on-surface-variant)", cursor: "help" }}
              title={item.quality_criteria
                ? `관련성 ${item.quality_criteria.relevance} · 구체성 ${item.quality_criteria.specificity} · 실용성 ${item.quality_criteria.practicality} · 원문품질 ${item.quality_criteria.source_quality}${item.quality_criteria.fit != null ? ` · 회사적합성 ${item.quality_criteria.fit}` : ""}\n자동발행 기준: ${qualityThresholds.auto_publish}점 / 대기열 기준: ${qualityThresholds.staging}점`
                : `자동발행 기준: ${qualityThresholds.auto_publish}점 / 대기열 기준: ${qualityThresholds.staging}점`}
            >
              ★ {item.quality_score}
            </span>
          )}
          {tab === "staging" && item.quality_criteria?.fit != null && (
            <span className="text-[0.7rem] font-semibold"
              title={item.fit_reason ? `AI 판정 근거: ${item.fit_reason}\n(7점 이상 자동 발행 / 5~6점 대기열 / 4점 이하 폐기)` : "회사(MICE·관광) 적합성 — 낮을수록 우리 관심사와 거리가 멂"}
              style={{ color: item.quality_criteria.fit >= 7 ? "var(--color-success-fg)" : "var(--color-danger-fg)", cursor: "help" }}>
              적합 {item.quality_criteria.fit}
            </span>
          )}
          {tab === "staging" && item.created_at && observedAt - new Date(item.created_at).getTime() < 48 * 60 * 60 * 1000 && (
            <span className="px-2 py-0.5 rounded-full text-[0.65rem] font-bold" style={{ background: "var(--color-success-bg)", color: "var(--color-success-fg)" }}>NEW</span>
          )}
          {changed && <span className="text-[0.65rem] font-semibold" style={{ color: "var(--color-warning-fg)" }}>변경됨</span>}
          {tab === "live" && <span className="text-[0.65rem]" style={{ color: "var(--on-surface-variant)" }}>#{item.display_order}</span>}
          {tab === "archive" && (
            <span className="text-[0.65rem]" style={{ color: "var(--on-surface-variant)" }}>{formatKSTDateTime(new Date(item.published_at).getTime())}</span>
          )}
        </div>
        <p className="font-semibold text-sm leading-snug m-0 truncate" style={{ color: "var(--on-surface)" }}>{item.title}</p>
        <p className="text-xs mt-1 m-0 line-clamp-1" style={{ color: "var(--on-surface-variant)" }}>{item.summary_short}</p>
      </div>

      {/* actions */}
      <div className="flex items-center gap-1.5 flex-shrink-0 ml-auto">
        {isDraggable && (
          <>
            <button title="위로" aria-label="위로" onClick={() => onMove(item.id, -1)} className="p-1.5 rounded" style={{ background: "transparent", border: "none", cursor: "pointer" }}>
              <ArrowUp size={14} style={{ color: "var(--on-surface-variant)" }} />
            </button>
            <button title="아래로" aria-label="아래로" onClick={() => onMove(item.id, 1)} className="p-1.5 rounded" style={{ background: "transparent", border: "none", cursor: "pointer" }}>
              <ArrowDown size={14} style={{ color: "var(--on-surface-variant)" }} />
            </button>
          </>
        )}

        {tab === "archive" && (
          <button title="재발행 (오늘 날짜로 메인에 다시 올리기)" onClick={() => onRepublish(item.id)} style={actionBtn}>
            <RefreshCw size={12} /> 재발행
          </button>
        )}

        {tab !== "archive" && (
          <button
            title={item.is_published ? "발행 중 — 누르면 발행을 취소해요" : "누르면 발행해요"}
            onClick={() => onTogglePublish(item.id)}
            style={{ ...actionBtn, background: item.is_published ? "var(--surface-container-high)" : "var(--surface-container-lowest)" }}
          >
            {item.is_published ? <Eye size={13} /> : <EyeOff size={13} style={{ color: "var(--on-surface-variant)" }} />}
            {item.is_published ? "발행 중" : "발행하기"}
          </button>
        )}

        <button title="편집 (제목·요약·시사점·이미지·카테고리·레벨)" onClick={() => onEdit(item)} style={actionBtn}>
          <Pencil size={12} /> 편집
        </button>

        <div className="relative">
          <button onClick={() => setMenuOpen((o) => !o)} aria-label="더보기" aria-expanded={menuOpen} className="p-1.5 rounded" style={{ background: "transparent", border: "none", cursor: "pointer" }}>
            <MoreHorizontal size={16} style={{ color: "var(--on-surface-variant)" }} />
          </button>
          {menuOpen && (
            <>
              <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(false)} />
              <div className="absolute right-0 top-full z-20 mt-1 py-1 rounded-lg"
                style={{ background: "var(--surface-container-lowest)", border: "1px solid var(--surface-container-highest)", boxShadow: "0 8px 24px color-mix(in srgb, var(--on-surface) 12%, transparent)" }}>
                <a href={item.original_url} target="_blank" rel="noopener noreferrer" style={menuItem} onClick={() => setMenuOpen(false)}>원문 열기</a>
                {item.category !== "EZPMP" && (
                  <>
                    <button style={{ ...menuItem, opacity: liked ? 0.5 : 1, cursor: liked ? "default" : "pointer" }} title="이런 기사를 더 뽑도록 학습해요"
                      onClick={() => { setMenuOpen(false); onMarkGood(item); }}>{liked ? "좋은 기사로 학습됨" : "좋은 기사로 학습"}</button>
                    <button style={menuItem} title="사유와 함께 학습하고 삭제해요 (다시 수집 안 됨)" onClick={() => { setMenuOpen(false); onReject(item); }}>부적합으로 학습·삭제</button>
                  </>
                )}
                <button style={{ ...menuItem, color: "var(--color-danger-fg)", borderTop: "1px solid var(--surface-container-high)" }} title="중복·오류용 — 학습되지 않아요"
                  onClick={() => { setMenuOpen(false); onRemove(item.id); }}>삭제</button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/* ── 빈 상태 ── */
function EmptyState({ tab }: { tab: Tab }) {
  const msg = tab === "live"
    ? "메인 페이지에 표시 중인 기사가 없습니다."
    : tab === "staging"
    ? "대기 중인 기사가 없습니다."
    : "아카이브된 기사가 없습니다.";
  return (
    <div className="flex items-center justify-center py-16 rounded-lg text-sm"
      style={{ background: "var(--surface-container-highest)", color: "var(--on-surface-variant)" }}>
      {msg}
    </div>
  );
}

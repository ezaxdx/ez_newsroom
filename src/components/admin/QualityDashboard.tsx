"use client";

import { useState, useMemo, useRef, useEffect, useCallback, Fragment } from "react";
import { useRouter } from "next/navigation";
import { ExternalLink, Check, X, AlertTriangle, Star, MoreHorizontal } from "lucide-react";
import { NewsItem } from "@/lib/types";
import HelpPanel, { HelpTrigger, Section, Step, Item, Indent, Note, Def } from "@/components/admin/HelpPanel";
import { useTabParam } from "@/lib/useTabParam";
import EventChangesPanel from "@/components/admin/EventChangesPanel";
import EventCollectBar from "@/components/admin/EventCollectBar";
import EventOrgAffinityPanel from "@/components/admin/EventOrgAffinityPanel";

type EventRow = {
  id: string;
  event_name: string;
  venue: string;
  venue_region: string | null;
  category: string | null;
  organizer: string | null;
  start_date: string;
  end_date: string | null;
  website: string | null;
  is_published: boolean;
  is_ezpmp_pick: boolean;
  source: string | null;
  created_at: string;
  news_keywords?: string[] | null;   // 이즈픽 행사 뉴스 검색 별칭 (행사명 외)
  seen_at?: Record<string, string> | null;  // 소스별 마지막 확인 시각 — 출처 배지
  is_concurrent?: boolean | null;    // 동시개최로 딸린 행사
  parent_event_id?: string | null;   // 동시개최 대표 행사
  hidden_reason?: string | null;     // manual | rule | missing (기존 비공개는 비어 있음)
  news_count?: number;               // 이 행사를 다룬 수집 기사 수 (news.related_event_id)
  news_last?: string | null;         // 가장 최근 관련 기사 발행일
};

type Props = { news: NewsItem[]; events: EventRow[] };

// ── EZPMP 7대 사업영역 — AI가 기사 생성 시점에 직접 분류(news.business_domains)한 값을
// 그대로 집계만 함. 과거엔 제목·본문을 키워드로 사후 스캔했으나, AI가 매 기사마다
// "우리 사업과 어떻게 연결되는지"를 억지로 서술하도록 지침이 잡혀 있어(company_context)
// 본문 텍스트 기반 매칭은 구조적으로 오탐이 컸음 — AI 판단을 그대로 신뢰하는 쪽으로 전환.
const DOMAINS: { label: string; color: string }[] = [
  { label: "스마트립",        color: "#0ea5e9" },
  { label: "글로컬 관광",      color: "var(--color-success)" },
  { label: "AI 관광",         color: "var(--color-chart-2)" },
  { label: "MICE Tech",      color: "var(--color-warning)" },
  { label: "ATT(관광 전시)",   color: "#ec4899" },
  { label: "MEeT(의료 전시)",  color: "var(--color-danger)" },
  { label: "AXDX",           color: "#8b5cf6" },
];

// ── 도메인 툴팁 (viewport 경계 자동 감지) ──────────────────────────
function DomainTooltip({ articles, color, label, onShowAll }: { articles: NewsItem[]; color: string; label: string; onShowAll: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [flipUp, setFlipUp] = useState(false);

  useEffect(() => {
    if (!ref.current) return;
    const rect = ref.current.getBoundingClientRect();
    if (rect.bottom > window.innerHeight - 16) setFlipUp(true);
  }, []);

  const preview = articles.slice(0, 8);

  return (
    // 바깥 래퍼는 트리거에 딱 붙여(gap 없음) 렌더 — 트리거→툴팁 이동 중 빈 픽셀을 지나면서
    // mouseleave가 먼저 발동해 사라지는 걸 방지. 시각적 여백은 패딩으로만 만듦(투명 영역도
    // 이 래퍼의 일부라 호버가 안 끊김). pointerEvents는 반드시 있어야 스크롤이 가능함.
    <div
      ref={ref}
      style={{
        position: "absolute",
        right: 0,
        ...(flipUp ? { bottom: "100%", paddingBottom: 4 } : { top: "100%", paddingTop: 4 }),
        zIndex: 50,
        width: 300,
      }}
    >
      <div
        style={{
          maxHeight: 320,
          overflowY: "auto",
          background: "var(--surface-container-lowest)",
          border: "1px solid var(--surface-container-high)",
          borderRadius: 8,
          boxShadow: "0 8px 24px rgba(26,28,29,0.14)",
        }}
      >
        <p style={{
          margin: 0, padding: "8px 12px 6px",
          fontSize: "0.65rem", fontWeight: 700,
          letterSpacing: "0.05em", textTransform: "uppercase",
          color, borderBottom: "1px solid var(--surface-container-high)",
          position: "sticky", top: 0,
          background: "var(--surface-container-lowest)",
        }}>
          {label} · {articles.length}건
        </p>
        {preview.map((a) => (
          <div key={a.id} style={{
            padding: "6px 12px",
            borderBottom: "1px solid var(--surface-container-high)",
          }}>
            <p style={{
              margin: 0, fontSize: "0.73rem", color: "var(--on-surface)",
              overflow: "hidden", textOverflow: "ellipsis",
              whiteSpace: "nowrap", lineHeight: 1.4,
            }}>
              {a.title}
            </p>
            <p style={{ margin: "0 0 4px", fontSize: "0.62rem", color: "var(--on-surface-variant)" }}>
              {a.category}
            </p>
            <DomainEditor item={a} />
          </div>
        ))}
        {articles.length > 8 && (
          <button
            onClick={onShowAll}
            style={{
              display: "block", width: "100%", textAlign: "left",
              margin: 0, padding: "6px 12px", borderRadius: 0,
              fontSize: "0.65rem", fontWeight: 600, color,
              border: "none", background: "transparent", cursor: "pointer",
            }}
          >
            외 {articles.length - 8}건 더 있음 — 전체보기
          </button>
        )}
      </div>
    </div>
  );
}

// ── 도메인 전체 기사 목록 모달 (호버 미리보기의 "전체보기") ──────────────
function DomainListModal({ label, color, articles, onClose }: { label: string; color: string; articles: NewsItem[]; onClose: () => void }) {
  return (
    <div
      onClick={onClose}
      style={{
        position: "fixed", inset: 0, zIndex: 100,
        background: "rgba(26,28,29,0.4)",
        display: "flex", alignItems: "center", justifyContent: "center", padding: 24,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "min(560px, 100%)", maxHeight: "80vh",
          display: "flex", flexDirection: "column",
          background: "var(--surface-container-lowest)", borderRadius: 12,
          boxShadow: "0 20px 60px rgba(26,28,29,0.25)", overflow: "hidden",
        }}
      >
        <div style={{
          display: "flex", justifyContent: "space-between", alignItems: "center",
          padding: "14px 18px", borderBottom: "1px solid var(--surface-container-high)", flexShrink: 0,
        }}>
          <p style={{ margin: 0, fontWeight: 700, fontSize: "0.9rem", color }}>{label} · {articles.length}건</p>
          <button onClick={onClose} style={{ background: "transparent", border: "none", cursor: "pointer", color: "var(--on-surface-variant)", display: "flex" }}>
            <X size={16} />
          </button>
        </div>
        <div style={{ overflowY: "auto", padding: "4px 18px" }}>
          {articles.map((a) => (
            <div key={a.id} style={{ padding: "10px 0", borderBottom: "1px solid var(--surface-container-high)" }}>
              <p style={{ margin: 0, fontSize: "0.82rem", color: "var(--on-surface)", lineHeight: 1.4 }}>{a.title}</p>
              <p style={{ margin: "2px 0 6px", fontSize: "0.68rem", color: "var(--on-surface-variant)" }}>{a.category}</p>
              <DomainEditor item={a} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ── 사업영역 수동 보정 컨트롤 ──────────────────────────────────────
// 저장 시 news.business_domains를 즉시 갱신하고, curation_settings.business_domain_examples에
// {title, business_domains}로 누적 저장 — 다음 큐레이션부터 AI 프롬프트의 few-shot 예시로 주입되어
// "이런 제목은 이렇게 분류해야 한다"를 실제 사례로 학습하듯 반영됨.
function DomainEditor({ item }: { item: NewsItem }) {
  const router = useRouter();
  const [selected, setSelected] = useState<string[]>(item.business_domains ?? []);
  const [saving, setSaving] = useState(false);
  const dirty = JSON.stringify([...selected].sort()) !== JSON.stringify([...(item.business_domains ?? [])].sort());

  const toggle = (label: string) => {
    setSelected((prev) => prev.includes(label) ? prev.filter((d) => d !== label) : [...prev, label]);
  };

  const save = async () => {
    setSaving(true);
    try {
      const res = await fetch("/api/admin/news/domains", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: item.id, title: item.title, business_domains: selected }),
      });
      if (!res.ok) throw new Error("저장 실패");
      router.refresh();
    } catch {
      alert("사업영역 저장 중 오류가 발생했습니다.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
      {DOMAINS.map((d) => {
        const on = selected.includes(d.label);
        return (
          <button
            key={d.label}
            onClick={() => toggle(d.label)}
            style={{
              display: "flex", alignItems: "center", gap: 2,
              padding: "1px 7px", borderRadius: 20, fontSize: "0.62rem", fontWeight: 600,
              border: `1px solid ${on ? d.color : "var(--surface-container-high)"}`,
              background: on ? d.color + "18" : "transparent",
              color: on ? d.color : "var(--on-surface-variant)",
              cursor: "pointer",
            }}
          >
            {on && <Check size={9} />}
            {d.label}
          </button>
        );
      })}
      {dirty && (
        <button
          onClick={save}
          disabled={saving}
          style={{
            padding: "1px 9px", borderRadius: 20, fontSize: "0.62rem", fontWeight: 700,
            border: "none", cursor: saving ? "default" : "pointer",
            background: "var(--primary)", color: "var(--color-on-fill)", opacity: saving ? 0.6 : 1,
          }}
        >
          {saving ? "저장 중" : "저장"}
        </button>
      )}
    </div>
  );
}

// ── 콘텐츠 품질 감사에서 걸린 기사 1건 — 문제점 확인 + AI 수정제안/직접수정 + 저장 ──────
function AuditedItemRow({ item }: { item: NewsItem }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({
    title: item.title, summary_short: item.summary_short,
    content_long: item.content_long, implications: item.implications ?? "",
  });
  const [retrying, setRetrying] = useState(false);
  const [aiFixing, setAiFixing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [showAllIssues, setShowAllIssues] = useState(false);

  const startEdit = () => {
    setForm({ title: item.title, summary_short: item.summary_short, content_long: item.content_long, implications: item.implications ?? "" });
    setErrorMsg(null);
    setEditing(true);
  };

  const retry = async () => {
    setRetrying(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/admin/news/retry-audit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: item.id }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "재검증 실패");
      router.refresh();
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : "오류 발생");
    } finally {
      setRetrying(false);
    }
  };

  const aiFix = async () => {
    setAiFixing(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/admin/news/ai-fix", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: item.id }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "AI 수정 제안 실패");
      setForm((f) => ({
        title: json.fixed.title ?? f.title,
        summary_short: json.fixed.summary_short ?? f.summary_short,
        content_long: json.fixed.content_long ?? f.content_long,
        implications: json.fixed.implications ?? f.implications,
      }));
      setEditing(true);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : "오류 발생");
    } finally {
      setAiFixing(false);
    }
  };

  const save = async () => {
    setSaving(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/admin/news/update-content", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: item.id, ...form }),
      });
      if (!res.ok) { const j = await res.json(); throw new Error(j.error ?? "저장 실패"); }
      setEditing(false);
      router.refresh();
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : "오류 발생");
    } finally {
      setSaving(false);
    }
  };

  const unpublish = async () => {
    if (!confirm("이 기사를 발행취소할까요?")) return;
    await fetch("/api/admin/news/toggle-publish", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: item.id, is_published: false }),
    });
    router.refresh();
  };

  const dismiss = async () => {
    await fetch("/api/admin/news/dismiss-audit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: item.id }),
    });
    router.refresh();
  };

  const textareaStyle: React.CSSProperties = {
    width: "100%", padding: "6px 8px", borderRadius: 6, fontSize: "0.75rem",
    border: "1px solid var(--surface-container-high)", background: "var(--surface-container-lowest)",
    color: "var(--on-surface)", resize: "vertical", fontFamily: "inherit",
  };

  return (
    <div style={{
      padding: "14px 16px", borderRadius: 10,
      background: "var(--surface-container-lowest)",
      border: "1px solid var(--surface-container-high)",
      borderLeft: `4px solid ${(item.faithfulness_score ?? 0) <= 4 && item.faithfulness_score != null ? "var(--color-danger)" : item.faithfulness_score == null ? "var(--surface-container-highest)" : "var(--color-warning)"}`,
    }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
        <div style={{ minWidth: 0 }}>
          <p style={{ margin: 0, fontSize: "0.9rem", fontWeight: 600, color: "var(--on-surface)", lineHeight: 1.5 }}>{item.title}</p>
          <p style={{ margin: "2px 0 0", fontSize: "0.72rem", color: "var(--on-surface-variant)" }}>
            {[item.category, item.published_at ? new Date(item.published_at).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric" }) + " 발행" : null].filter(Boolean).join(" · ")}
          </p>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
          {item.faithfulness_score != null && (
            <span style={{
              fontSize: "0.72rem", fontWeight: 700, padding: "2px 9px", borderRadius: 10,
              background: item.faithfulness_score <= 4 ? "color-mix(in srgb, var(--color-danger) 9%, transparent)" : "color-mix(in srgb, var(--color-warning) 9%, transparent)",
              color: item.faithfulness_score <= 4 ? "var(--color-danger)" : "var(--color-warning)",
            }}>
              충실도 {item.faithfulness_score}/10
            </span>
          )}
          <a href={item.original_url} target="_blank" rel="noopener noreferrer" title="원문 보기"
            style={{ display: "flex", color: "var(--on-surface-variant)" }}>
            <ExternalLink size={14} />
          </a>
        </div>
      </div>
      {(item.faithfulness_issues ?? []).length > 0 && (
        <div style={{ margin: "10px 0 12px", padding: "10px 12px", borderRadius: 8, background: "var(--surface-container-low)" }}>
          <p style={{ margin: "0 0 4px", fontSize: "0.7rem", fontWeight: 700, color: "var(--on-surface-variant)" }}>AI 지적 {(item.faithfulness_issues ?? []).length}건</p>
          <ul style={{ margin: 0, paddingLeft: 16, display: "flex", flexDirection: "column", gap: 4 }}>
            {(showAllIssues ? (item.faithfulness_issues ?? []) : (item.faithfulness_issues ?? []).slice(0, 1)).map((issue, i) => (
              <li key={i} style={{ fontSize: "0.8rem", lineHeight: 1.65, color: "var(--on-surface)" }}>{issue}</li>
            ))}
          </ul>
          {(item.faithfulness_issues ?? []).length > 1 && (
            <button type="button" onClick={() => setShowAllIssues((v) => !v)} style={{ marginTop: 6, padding: 0, border: "none", background: "none", cursor: "pointer", fontSize: "0.74rem", fontWeight: 600, color: "var(--primary)" }}>
              {showAllIssues ? "접기" : `나머지 ${(item.faithfulness_issues ?? []).length - 1}건 보기`}
            </button>
          )}
        </div>
      )}

      {!editing ? (
        <div style={{ display: "flex", gap: 6, alignItems: "center", position: "relative" }}>
          {item.faithfulness_score == null ? (
            <button onClick={retry} disabled={retrying} title="직접 접속해 정상 확인했다면 같은 URL로 다시 검증" style={{ padding: "3px 10px", borderRadius: 6, fontSize: "0.72rem", fontWeight: 600, cursor: "pointer", border: "none", background: "var(--primary)", color: "var(--color-on-fill)", opacity: retrying ? 0.6 : 1 }}>
              {retrying ? "재검증 중..." : "재검증"}
            </button>
          ) : (
            <button onClick={aiFix} disabled={aiFixing} style={{ padding: "3px 10px", borderRadius: 6, fontSize: "0.72rem", fontWeight: 600, cursor: "pointer", border: "none", background: "var(--primary)", color: "var(--color-on-fill)", opacity: aiFixing ? 0.6 : 1 }}>
              {aiFixing ? "생성 중..." : "수정 제안"}
            </button>
          )}
          <button onClick={() => setMenuOpen((o) => !o)} aria-label="더보기" aria-expanded={menuOpen} style={{ background: "transparent", border: "none", cursor: "pointer", padding: 4, display: "flex" }}>
            <MoreHorizontal size={16} style={{ color: "var(--on-surface-variant)" }} />
          </button>
          {menuOpen && (
            <>
              <div style={{ position: "fixed", inset: 0, zIndex: 10 }} onClick={() => setMenuOpen(false)} />
              <div style={{ position: "absolute", left: 0, top: "100%", zIndex: 20, marginTop: 4, padding: "4px 0", borderRadius: 8, background: "var(--surface-container-lowest)", border: "1px solid var(--surface-container-highest)", boxShadow: "0 8px 24px color-mix(in srgb, var(--on-surface) 12%, transparent)" }}>
                <button style={{ display: "block", width: "100%", textAlign: "left", padding: "7px 14px", fontSize: 13, background: "none", border: "none", cursor: "pointer", color: "var(--on-surface)", whiteSpace: "nowrap" }} onClick={() => { setMenuOpen(false); startEdit(); }}>직접 수정</button>
                {item.faithfulness_score == null && <button style={{ display: "block", width: "100%", textAlign: "left", padding: "7px 14px", fontSize: 13, background: "none", border: "none", cursor: "pointer", color: "var(--on-surface)", whiteSpace: "nowrap" }} onClick={() => { setMenuOpen(false); void aiFix(); }}>AI로 수정 제안</button>}
                <button style={{ display: "block", width: "100%", textAlign: "left", padding: "7px 14px", fontSize: 13, background: "none", border: "none", cursor: "pointer", color: "var(--on-surface)", whiteSpace: "nowrap" }} title="확인했으나 수정하지 않고 목록에서 제외" onClick={() => { setMenuOpen(false); void dismiss(); }}>완료처리</button>
                <button style={{ display: "block", width: "100%", textAlign: "left", padding: "7px 14px", fontSize: 13, background: "none", border: "none", cursor: "pointer", color: "var(--color-danger-fg)", whiteSpace: "nowrap", borderTop: "1px solid var(--surface-container-high)" }} onClick={() => { setMenuOpen(false); void unpublish(); }}>발행취소</button>
              </div>
            </>
          )}
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <input value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
            style={{ ...textareaStyle, fontWeight: 600 }} placeholder="제목" />
          <textarea value={form.summary_short} onChange={(e) => setForm((f) => ({ ...f, summary_short: e.target.value }))}
            rows={2} style={textareaStyle} placeholder="요약" />
          <textarea value={form.content_long} onChange={(e) => setForm((f) => ({ ...f, content_long: e.target.value }))}
            rows={4} style={textareaStyle} placeholder="본문" />
          <textarea value={form.implications} onChange={(e) => setForm((f) => ({ ...f, implications: e.target.value }))}
            rows={2} style={textareaStyle} placeholder="시사점" />
          <div style={{ display: "flex", gap: 6 }}>
            <button onClick={save} disabled={saving} className="transition-transform active:scale-95" style={{
              padding: "4px 12px", borderRadius: 6, fontSize: "0.7rem", fontWeight: 700,
              border: "none", cursor: saving ? "wait" : "pointer",
              background: "var(--primary)", color: "var(--color-on-fill)", opacity: saving ? 0.6 : 1,
            }}>
              {saving ? "저장 중..." : "저장"}
            </button>
            <button onClick={() => setEditing(false)} disabled={saving} className="transition-transform active:scale-95" style={{
              display: "flex", alignItems: "center", gap: 3,
              padding: "4px 10px", borderRadius: 6, fontSize: "0.7rem", fontWeight: 600,
              border: "1px solid var(--surface-container-high)", cursor: "pointer",
              background: "transparent", color: "var(--on-surface-variant)",
            }}>
              <X size={11} /> 취소
            </button>
          </div>
        </div>
      )}
      {errorMsg && <p style={{ margin: "6px 0 0", fontSize: "0.68rem", color: "var(--color-danger)" }}>{errorMsg}</p>}
    </div>
  );
}

// ── 뉴스 정합성 탭 ─────────────────────────────────────────────────
// ── 뉴스 정합성 공통 계산 — 탭 배지와 각 화면이 같은 기준을 쓰도록 한 곳에 둔다 ──
function issuesOf(n: NewsItem): string[] {
  const issues: string[] = [];
  // 이미지 없음은 제외 — ArticleImg 가 로고로 자동 대체
  if (!n.category) issues.push("카테고리 없음");
  if (!n.summary_short) issues.push("요약 없음");
  if (n.is_published && (n.quality_score ?? 10) < 4) issues.push("저품질 발행");
  // fit 게이트(회사 적합성) 위반 — fit<6이면 자동발행 안 되는 규칙인데 발행된 경우
  if (n.is_published && n.quality_criteria?.fit != null && n.quality_criteria.fit < 6) issues.push("적합성 미달 발행");
  return issues;
}

const AUDIT_KIND_HINT: Record<string, string> = {
  fix: "충실도가 6점 이하예요. 원문과 다른 내용이 있을 수 있어서 가장 먼저 확인해요.",
  review: "충실도는 7점 이상이지만 AI가 사소한 지적을 남긴 기사예요. 급하지 않아요.",
  unverifiable: "원문 페이지를 읽지 못해 검증하지 못했어요(봇 차단·유료 기사 등). 직접 접속해서 정상이면 재검증을 눌러요.",
};
// 콘텐츠 품질 감사 결과 분류 — 수정 필요(6점 이하) / 확인 권장(7점 이상이지만 AI가 지적을 남김) / 검증 불가(원문을 못 읽음)
type AuditKind = "fix" | "review" | "unverifiable";
function auditKindOf(n: NewsItem): AuditKind | null {
  if (!n.audited_at || n.audit_dismissed_at) return null;
  if (n.faithfulness_score == null) return "unverifiable";
  if (n.faithfulness_score <= 6) return "fix";
  return (n.faithfulness_issues?.length ?? 0) > 0 ? "review" : null;
}
function summarizeAudit(news: NewsItem[]) {
  const published = news.filter((n) => n.is_published);
  const audited = published.filter((n) => n.audited_at);
  const verified = audited.filter((n) => n.faithfulness_score != null);
  const byKind: Record<AuditKind, NewsItem[]> = { fix: [], review: [], unverifiable: [] };
  for (const n of audited) { const k = auditKindOf(n); if (k) byKind[k].push(n); }
  byKind.fix.sort((a, b) => (a.faithfulness_score ?? 0) - (b.faithfulness_score ?? 0));
  byKind.review.sort((a, b) => (a.faithfulness_score ?? 0) - (b.faithfulness_score ?? 0));
  byKind.unverifiable.sort((a, b) => new Date(b.published_at).getTime() - new Date(a.published_at).getTime());
  // 평균은 실제로 검증된 기사만 — 원문을 못 읽어 점수가 없는 기사를 0점으로 세면 평균이 깎인다
  const avg = verified.length ? Math.round((verified.reduce((s, n) => s + (n.faithfulness_score ?? 0), 0) / verified.length) * 10) / 10 : null;
  return {
    auditedCount: audited.length, verifiedCount: verified.length, unauditedCount: published.length - audited.length,
    dismissedCount: audited.filter((n) => n.audit_dismissed_at).length, avg, byKind,
  };
}

function NewsTab({ news, view }: { news: NewsItem[]; view: "overview" | "issues" | "audit" }) {
  const router = useRouter();
  const [issueFilter, setIssueFilter] = useState<"all" | "missing" | "mismatch">("all");
  const [showUnclassified, setShowUnclassified] = useState(false);
  const [auditRunning, setAuditRunning] = useState(false);
  const [auditResult, setAuditResult] = useState<string | null>(null);
  const [showCriteria, setShowCriteria] = useState(false);
  const [auditKind, setAuditKind] = useState<AuditKind>("fix");
  const [auditShown, setAuditShown] = useState(20);
  const [issueShown, setIssueShown] = useState(30);

  // 콘텐츠 품질 감사 — 발행 기사의 제목·요약·본문이 원문에 충실한지(할루시네이션·왜곡 여부) 재검증한 결과 집계
  const contentAudit = useMemo(() => summarizeAudit(news), [news]);

  const runAudit = async () => {
    setAuditRunning(true);
    setAuditResult(null);
    try {
      const res = await fetch("/api/admin/audit-content", { method: "POST" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
      if (json.message) setAuditResult(`${json.message}`);
      else setAuditResult(`감사 ${json.audited}건 / 원문접근불가 ${json.skipped}건 / 실패 ${json.failed}건${json.budget_exceeded ? " · 시간예산 초과, 재실행 시 이어서 처리" : ""}`);
      router.refresh();
    } catch (e) {
      setAuditResult(`${e instanceof Error ? e.message : "오류 발생"}`);
    } finally {
      setAuditRunning(false);
    }
  };

  const stats = useMemo(() => {
    const published = news.filter((n) => n.is_published);
    const pending = news.filter((n) => !n.is_published);
    // 이번 주 신규 대기 — 대기열은 검토 안 된 채 무기한 누적되므로(대부분 사업영역 미부합으로
    // 정상 필터링된 것) 전체 누적치 대신 "최근에 들어온 것"만 의미 있는 지표로 봄
    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const pendingRecent = pending.filter((n) => new Date(n.published_at).getTime() >= weekAgo);
    // 이미지 없음은 제외 — ArticleImg 컴포넌트가 로고로 자동 대체하므로 이슈 아님
    const missingField = news.filter(
      (n) => !n.category || !n.summary_short
    );
    // URL 중복은 news.original_url UNIQUE 제약으로 DB 레벨에서 원천 차단됨 — 별도 집계 불필요
    // "고품질이나 미발행"은 이슈가 아님 — 편집 판단(사업영역 미부합 등)으로 의도적으로
    // 미발행한 경우가 대부분이라 이상치 탐지에서 제외. 자동발행 기준(8점) 미만인데
    // 발행된 것만 진짜 이상 신호로 봄
    const mismatch = news.filter((n) => n.is_published && (n.quality_score ?? 10) < 4);
    // fit 게이트(회사 적합성) 위반 — fit<6이면 자동발행 안 되게 만들어뒀는데 발행된 경우.
    // fit이 아직 없는(게이트 도입 이전) 기사는 판단 대상 아님 — null이면 스킵.
    const fitMismatch = news.filter((n) => n.is_published && n.quality_criteria?.fit != null && n.quality_criteria.fit < 6);
    return { total: news.length, published: published.length, pending: pending.length, pendingRecent: pendingRecent.length, missingField: missingField.length, mismatch: mismatch.length, fitMismatch: fitMismatch.length };
  }, [news]);

  // 사업영역 커버리지
  const domainCoverage = useMemo(() => {
    const published = news.filter((n) => n.is_published);
    const counts: Record<string, number> = {};
    const articles: Record<string, NewsItem[]> = {};
    const unclassifiedItems: NewsItem[] = [];
    for (const n of published) {
      // AI가 생성 시점에 직접 분류한 값을 그대로 집계. 구 큐레이션분(business_domains 없음)은
      // 미분류로 표시 — 백필 스크립트로 채우기 전까지는 정상적인 상태.
      const domains = n.business_domains ?? [];
      if (domains.length === 0) unclassifiedItems.push(n);
      domains.forEach((d) => {
        counts[d] = (counts[d] ?? 0) + 1;
        if (!articles[d]) articles[d] = [];
        articles[d].push(n);
      });
    }
    return { counts, articles, unclassifiedItems, total: published.length };
  }, [news]);

  const [hoveredDomain, setHoveredDomain] = useState<string | null>(null);
  const [modalDomain, setModalDomain] = useState<{ label: string; color: string } | null>(null);

  // 이슈 목록
  const issueItems = useMemo(() => {
    return news
      .map((n) => {
        const issues = issuesOf(n);

        const domains = n.business_domains ?? [];

        return { ...n, issues, domains };
      })
      .filter((n) => {
        if (issueFilter === "missing") return n.issues.some((i) => i.includes("없음"));
        if (issueFilter === "mismatch") return n.issues.includes("저품질 발행") || n.issues.includes("적합성 미달 발행");
        return n.issues.length > 0;
      });
  }, [news, issueFilter]);

  const statCards = [
    { label: "전체 기사", value: stats.total, color: "var(--on-surface)" },
    { label: "발행됨", value: stats.published, color: "var(--color-info)" },
    { label: "이번 주 신규 대기", value: stats.pendingRecent, color: "var(--color-warning)", desc: `전체 대기 ${stats.pending}건` },
    { label: "빠진 필드", value: stats.missingField, color: "var(--color-danger)" },
    { label: "발행 기준 위반", value: stats.mismatch + stats.fitMismatch, color: "var(--color-chart-1)" },
  ];

  return (
    <div>
      {view === "overview" && (
        <div>
      <div className="grid grid-cols-2 sm:grid-cols-5" style={{ gap: 12, marginBottom: 28 }}>
        {statCards.map(({ label, value, color, desc }) => (
          <div key={label} style={{ padding: "14px 16px", borderRadius: 10,
            background: "var(--surface-container-lowest)",
            border: "1px solid var(--surface-container-high)" }}>
            <p style={{ margin: "0 0 4px", fontSize: "0.65rem", fontWeight: 600,
              letterSpacing: "0.06em", textTransform: "uppercase",
              color: "var(--on-surface-variant)" }}>{label}</p>
            <p style={{ margin: 0, fontSize: "1.6rem", fontWeight: 800, color }}>{value}</p>
            {desc && <p style={{ margin: "2px 0 0", fontSize: "0.65rem", color: "var(--on-surface-variant)" }}>{desc}</p>}
          </div>
        ))}
      </div>
          <div style={{ marginBottom: 12 }}>
        {/* 사업영역 커버리지 */}
        <div style={{ padding: 20, borderRadius: 12,
          background: "var(--surface-container-lowest)",
          border: "1px solid var(--surface-container-high)" }}>
          <p style={{ margin: "0 0 16px", fontWeight: 700, fontSize: "0.88rem" }}>
            사업영역 커버리지
            <span style={{ marginLeft: 8, fontSize: "0.72rem", fontWeight: 400,
              color: "var(--on-surface-variant)" }}>
              발행 기사 {domainCoverage.total}건 기준
            </span>
          </p>
          {DOMAINS.map((d) => {
            const cnt = domainCoverage.counts[d.label] ?? 0;
            const pct = domainCoverage.total ? Math.round((cnt / domainCoverage.total) * 100) : 0;
            const domainArticles = domainCoverage.articles[d.label] ?? [];
            const isHovered = hoveredDomain === d.label;
            return (
              <div key={d.label} style={{ marginBottom: 10, position: "relative" }}>
                <div style={{ display: "flex", justifyContent: "space-between",
                  fontSize: "0.75rem", marginBottom: 3 }}>
                  <span style={{ color: d.color, fontWeight: 600 }}>{d.label}</span>
                  <span
                    onMouseEnter={() => cnt > 0 && setHoveredDomain(d.label)}
                    onMouseLeave={() => setHoveredDomain(null)}
                    style={{
                      color: "var(--on-surface-variant)",
                      cursor: cnt > 0 ? "pointer" : "default",
                      textDecoration: isHovered ? "underline" : "none",
                      position: "relative",
                    }}
                  >
                    {cnt}건 ({pct}%)
                    {isHovered && domainArticles.length > 0 && (
                      <DomainTooltip
                        articles={domainArticles}
                        color={d.color}
                        label={d.label}
                        onShowAll={() => { setModalDomain({ label: d.label, color: d.color }); setHoveredDomain(null); }}
                      />
                    )}
                  </span>
                </div>
                <div style={{ height: 6, borderRadius: 3,
                  background: "var(--surface-container-high)" }}>
                  <div style={{ width: `${pct}%`, height: "100%", borderRadius: 3,
                    background: d.color, transition: "width 0.3s" }} />
                </div>
              </div>
            );
          })}
          {domainCoverage.unclassifiedItems.length > 0 && (
            <div style={{ marginTop: 8 }}>
              <button
                onClick={() => setShowUnclassified((v) => !v)}
                style={{
                  display: "flex", justifyContent: "space-between", alignItems: "center",
                  width: "100%", padding: "6px 10px", borderRadius: 6, cursor: "pointer",
                  border: "1px dashed color-mix(in srgb, var(--color-danger) 38%, transparent)",
                  background: showUnclassified ? "color-mix(in srgb, var(--color-danger) 6%, transparent)" : "transparent",
                }}
              >
                <span style={{ fontSize: "0.72rem", color: "var(--on-surface-variant)" }}>
                  미분류 (사업영역 미매칭) {showUnclassified ? "▲" : "▼"}
                </span>
                <span style={{ fontSize: "0.72rem", color: "var(--color-danger)", fontWeight: 700 }}>
                  {domainCoverage.unclassifiedItems.length}건
                  ({Math.round((domainCoverage.unclassifiedItems.length / (domainCoverage.total || 1)) * 100)}%)
                </span>
              </button>
              {showUnclassified && (
                <div style={{ marginTop: 6, display: "flex", flexDirection: "column", gap: 4,
                  maxHeight: 280, overflowY: "auto" }}>
                  {domainCoverage.unclassifiedItems.map((n) => (
                    <div key={n.id} style={{
                      padding: "7px 10px", borderRadius: 6,
                      background: "var(--surface-container)",
                      border: "1px solid var(--surface-container-high)",
                      display: "flex", flexDirection: "column", gap: 5,
                    }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                        <p style={{
                          margin: 0, fontSize: "0.75rem", color: "var(--on-surface)",
                          overflow: "hidden", textOverflow: "ellipsis",
                          display: "-webkit-box", WebkitLineClamp: 2,
                          WebkitBoxOrient: "vertical",
                          lineHeight: 1.4,
                        }}>
                          {n.title}
                        </p>
                        <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                          {n.quality_score != null && (
                            <span style={{ fontSize: "0.62rem", color: "var(--on-surface-variant)" }}>
                              품질 {n.quality_score}점
                            </span>
                          )}
                          <a href={n.original_url} target="_blank" rel="noopener noreferrer"
                            style={{ display: "flex", color: "var(--on-surface-variant)" }}>
                            <ExternalLink size={12} />
                          </a>
                        </div>
                      </div>
                      <DomainEditor item={n} />
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
          </div>
        </div>
      )}

      {view === "issues" && (
        <div>
          <p style={{ margin: "0 0 4px", fontWeight: 700, fontSize: "0.95rem" }}>점검 필요 기사</p>
          <p style={{ margin: "0 0 12px", fontSize: "0.78rem", color: "var(--on-surface-variant)" }}>발행 규칙(품질점수·적합성 기준)이 실제로 지켜졌는지, 필수 필드가 빠지지 않았는지 확인해요.</p>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 14 }}>
            {([
              { key: "all" as const, label: "전체 이슈", count: news.filter((n) => issuesOf(n).length > 0).length },
              { key: "missing" as const, label: "빠진 필드", count: news.filter((n) => !n.category || !n.summary_short).length },
              { key: "mismatch" as const, label: "발행 기준 위반", count: stats.mismatch + stats.fitMismatch },
            ]).map(({ key, label, count }) => (
              <button key={key} type="button" onClick={() => { setIssueFilter(key); setIssueShown(30); }}
                style={{ padding: "3px 11px", borderRadius: 20, fontSize: 12, cursor: "pointer", border: `1px solid ${issueFilter === key ? "var(--on-surface)" : "var(--surface-container-highest)"}`, background: issueFilter === key ? "var(--on-surface)" : "var(--surface-container-lowest)", color: issueFilter === key ? "var(--surface-container-lowest)" : "var(--on-surface)" }}>
                {label} {count}
              </button>
            ))}
          </div>
          {issueItems.length > 0 ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {issueItems.slice(0, issueShown).map((n) => (
              <div key={n.id} style={{
                display: "flex", alignItems: "flex-start", gap: 12, padding: "10px 14px",
                borderRadius: 8, background: "var(--surface-container-lowest)",
                border: "1px solid var(--surface-container-high)",
              }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <p style={{ margin: "0 0 4px", fontWeight: 600, fontSize: "0.82rem",
                    color: "var(--on-surface)", overflow: "hidden",
                    textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {n.title}
                  </p>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {n.issues.map((issue) => (
                      <span key={issue} style={{
                        padding: "1px 7px", borderRadius: 20, fontSize: "0.62rem",
                        fontWeight: 600, background: "color-mix(in srgb, var(--color-danger) 9%, transparent)", color: "var(--color-danger)",
                      }}>
                        {issue}
                      </span>
                    ))}
                    {n.domains.map((d: string) => {
                      const dom = DOMAINS.find((x) => x.label === d);
                      return (
                        <span key={d} style={{
                          padding: "1px 7px", borderRadius: 20, fontSize: "0.62rem",
                          fontWeight: 600, background: (dom?.color ?? "#64748b") + "18",
                          color: dom?.color ?? "var(--color-neutral)",
                        }}>
                          {d}
                        </span>
                      );
                    })}
                  </div>
                </div>
                <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end",
                  gap: 4, flexShrink: 0 }}>
                  <span style={{
                    padding: "2px 8px", borderRadius: 20, fontSize: "0.65rem", fontWeight: 700,
                    background: n.is_published ? "color-mix(in srgb, var(--color-info) 9%, transparent)" : "color-mix(in srgb, var(--color-neutral) 9%, transparent)",
                    color: n.is_published ? "var(--color-info)" : "var(--color-neutral)",
                  }}>
                    {n.is_published ? "발행됨" : "대기"}
                  </span>
                  {n.quality_score != null && (
                    <span style={{ fontSize: "0.65rem", color: "var(--on-surface-variant)" }}>
                      품질 {n.quality_score}점
                    </span>
                  )}
                </div>
              </div>
            ))}
            {issueItems.length > issueShown && (
              <div style={{ textAlign: "center", marginTop: 8 }}>
                <button type="button" onClick={() => setIssueShown((n) => n + 30)} style={{ height: 32, padding: "0 16px", borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: "pointer", border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-lowest)", color: "var(--on-surface)" }}>
                  더 보기 ({issueItems.length - issueShown}건 남음)
                </button>
              </div>
            )}
          </div>
          ) : (
            <p style={{ margin: 0, fontSize: "0.82rem", color: "var(--on-surface-variant)" }}>점검할 기사가 없어요.</p>
          )}
        </div>
      )}

      {view === "audit" && (
      <div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, flexWrap: "wrap", gap: 8 }}>
          <div>
            <p style={{ margin: 0, fontWeight: 700, fontSize: "0.95rem" }}>콘텐츠 품질 감사</p>
            <p style={{ margin: "2px 0 0", fontSize: "0.78rem", color: "var(--on-surface-variant)" }}>발행 기사가 원문 내용에 충실한지(할루시네이션·과장 여부) AI로 재검증해요. 큐레이션이 끝나면 자동으로 새 기사만 검증해요.</p>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <button onClick={() => setShowCriteria((v) => !v)} style={{ height: 32, padding: "0 12px", borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: "pointer", border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-lowest)", color: "var(--on-surface)" }}>
              판단 기준 {showCriteria ? "▲" : "▼"}
            </button>
            <button onClick={runAudit} disabled={auditRunning} style={{ height: 32, padding: "0 16px", borderRadius: 6, fontSize: 12, fontWeight: 600, border: "none", cursor: auditRunning ? "wait" : "pointer", background: "var(--primary)", color: "var(--color-on-fill)", opacity: auditRunning ? 0.6 : 1 }}>
              {auditRunning ? "실행 중..." : "감사 실행"}
            </button>
          </div>
        </div>

        {showCriteria && (
          <div style={{ marginBottom: 14, padding: "10px 14px", borderRadius: 8, fontSize: "0.75rem", lineHeight: 1.7, color: "var(--on-surface-variant)", background: "var(--surface-container-low)", border: "1px solid var(--surface-container-high)" }}>
            <strong style={{ color: "var(--on-surface)" }}>충실도(1~10)는 아래 기준으로 AI가 판단합니다:</strong>
            <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
              <li>원문에 없는 사실을 지어내지 않았는가 (할루시네이션)</li>
              <li>제목이 원문 내용을 과장·왜곡하지 않았는가</li>
              <li>요약·본문이 원문의 핵심(숫자·고유명사 포함)을 정확히 전달하는가</li>
            </ul>
            <p style={{ margin: "6px 0 0" }}>10=완벽히 충실 · 5~6=사소한 과장/누락 · 1~3=원문에 없는 내용 포함 또는 심각한 왜곡.</p>
          </div>
        )}

        {auditResult && <p style={{ fontSize: "0.78rem", margin: "0 0 12px", color: "var(--on-surface-variant)" }}>{auditResult}</p>}

        <div style={{ display: "flex", gap: 16, marginBottom: 14, fontSize: "0.78rem", color: "var(--on-surface-variant)", flexWrap: "wrap" }}>
          <span>감사 완료 <strong style={{ color: "var(--on-surface)" }}>{contentAudit.auditedCount}</strong>건</span>
          <span>미감사 <strong style={{ color: "var(--on-surface)" }}>{contentAudit.unauditedCount}</strong>건</span>
          {contentAudit.avg != null && <span title="원문을 읽어 실제로 검증한 기사만 평균을 냈어요">평균 충실도 <strong style={{ color: "var(--on-surface)" }}>{contentAudit.avg}</strong>/10 <span>(검증 {contentAudit.verifiedCount}건 기준)</span></span>}
          {contentAudit.dismissedCount > 0 && <span>완료처리 <strong style={{ color: "var(--on-surface)" }}>{contentAudit.dismissedCount}</strong>건</span>}
        </div>

        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
          {([
            { key: "fix" as const, label: "수정 필요" },
            { key: "review" as const, label: "확인 권장" },
            { key: "unverifiable" as const, label: "검증 불가" },
          ]).map(({ key, label }) => (
            <button key={key} type="button" onClick={() => { setAuditKind(key); setAuditShown(20); }}
              style={{ padding: "3px 11px", borderRadius: 20, fontSize: 12, cursor: "pointer", border: `1px solid ${auditKind === key ? "var(--on-surface)" : "var(--surface-container-highest)"}`, background: auditKind === key ? "var(--on-surface)" : "var(--surface-container-lowest)", color: auditKind === key ? "var(--surface-container-lowest)" : "var(--on-surface)" }}>
              {label} {contentAudit.byKind[key].length}
            </button>
          ))}
        </div>
        <p style={{ margin: "0 0 12px", fontSize: "0.75rem", color: "var(--on-surface-variant)" }}>{AUDIT_KIND_HINT[auditKind]}</p>

        {contentAudit.byKind[auditKind].length > 0 ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {contentAudit.byKind[auditKind].slice(0, auditShown).map((n) => (
              <AuditedItemRow key={n.id} item={n} />
            ))}
            {contentAudit.byKind[auditKind].length > auditShown && (
              <div style={{ textAlign: "center", marginTop: 8 }}>
                <button type="button" onClick={() => setAuditShown((n) => n + 20)} style={{ height: 32, padding: "0 16px", borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: "pointer", border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-lowest)", color: "var(--on-surface)" }}>
                  더 보기 ({contentAudit.byKind[auditKind].length - auditShown}건 남음)
                </button>
              </div>
            )}
          </div>
        ) : contentAudit.auditedCount > 0 ? (
          <p style={{ fontSize: "0.82rem", color: "var(--on-surface-variant)", margin: 0 }}>이 분류에 해당하는 기사가 없어요.</p>
        ) : (
          <p style={{ fontSize: "0.82rem", color: "var(--on-surface-variant)", margin: 0 }}>아직 감사를 실행하지 않았어요. 위의 &ldquo;감사 실행&rdquo; 버튼으로 시작해요.</p>
        )}
      </div>
      )}

      {view === "overview" && modalDomain && (
        <DomainListModal
          label={modalDomain.label}
          color={modalDomain.color}
          articles={domainCoverage.articles[modalDomain.label] ?? []}
          onClose={() => setModalDomain(null)}
        />
      )}
    </div>
  );
}

// ── 행사 정보 가져오기 패널 ──────────────────────────────────────
// ── 행사 출처 배지 ────────────────────────────────────────────────
const SOURCE_NAME: Record<string, string> = { akei: "AKEI", keoa: "KEOA", showala: "쇼알라", manual: "수동" };
const SOURCE_TONE: Record<string, string> = { akei: "#059669", keoa: "#7c3aed", showala: "#2563eb", manual: "#94a3b8" };
// 이 행사를 확인한 소스 전부 — seen_at 에 기록된 소스 + 처음 등록한 소스
function sourceBadges(e: { source: string | null; seen_at?: Record<string, string> | null }): string[] {
  const set = new Set<string>(Object.keys(e.seen_at ?? {}));
  if (e.source) set.add(e.source);
  if (set.size === 0) set.add("manual");
  return ["akei", "keoa", "showala", "manual"].filter((s) => set.has(s));
}

// ── 행사 관리 탭 ─────────────────────────────────────────────────

  function EditableCell({ id, field, value, onSaved, type = "text" }: {
    id: string; field: string; onSaved: (id: string, field: string, value: string | null) => void; value: string | null; type?: "text" | "date";
  }) {
    const [isEditing, setEditing] = useState(false);
    const [editValue, setEditValue] = useState(value ?? "");
    const [isSaving, setSaving] = useState(false);
    const [error, setError] = useState("");
    const busy = useRef(false);
    const cancelled = useRef(false);
    async function saveEdit() {
      if (busy.current || cancelled.current) return;
      if (editValue === (value ?? "")) { setEditing(false); return; }
      if (["event_name", "venue", "start_date"].includes(field) && !editValue.trim()) { setError("필수 항목입니다."); return; }
      busy.current = true; setSaving(true); setError("");
      try {
        const res = await fetch("/api/admin/events", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, [field]: editValue.trim() || null }) });
        if (!res.ok) { const json = await res.json(); throw new Error(json.error || "저장 실패"); }
        onSaved(id, field, editValue.trim() || null); setEditing(false);
      } catch (e) { setError(e instanceof Error ? e.message : "저장 실패"); }
      finally { busy.current = false; setSaving(false); }
    }
    function cancelEdit() { if (busy.current) return; cancelled.current = true; setEditing(false); setError(""); }

    if (isEditing) {
      return (
        <div><input
          readOnly={isSaving}
          autoFocus
          type={type}
          value={editValue}
          onChange={(e) => setEditValue(e.target.value)}
          onKeyDown={(e) => { if (e.nativeEvent.isComposing) return; if (e.key === "Enter") { e.preventDefault(); void saveEdit(); } if (e.key === "Escape") cancelEdit(); }}
          onBlur={saveEdit}
          style={{
            width: "100%", fontSize: "0.78rem", padding: "2px 6px", borderRadius: 4,
            border: "1.5px solid var(--primary)", background: "var(--surface-container-lowest)",
            color: "var(--on-surface)", outline: "none", boxSizing: "border-box",
            opacity: isSaving ? 0.5 : 1,
          }}
        />{error && <span role="alert" style={{ color: "var(--color-danger)", fontSize: 11 }}>{error} · 입력 후 Enter로 재시도</span>}</div>
      );
    }
    return (
      <span
        onClick={() => { cancelled.current = false; setEditValue(value ?? ""); setEditing(true); }}
        title="클릭해서 편집"
        style={{
          display: "block", fontSize: "0.78rem", cursor: "text",
          color: value ? "var(--on-surface)" : "var(--color-danger)",
          overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
          padding: "2px 4px", borderRadius: 4,
          border: "1px dashed transparent",
        }}
        onMouseEnter={(e) => (e.currentTarget.style.borderColor = "var(--surface-container-high)")}
        onMouseLeave={(e) => (e.currentTarget.style.borderColor = "transparent")}
      >
        {value || "—"}
      </span>
    );
  }


function AddEventModal({ onAdd, onClose }: { onAdd: (row: EventRow) => void; onClose: () => void }) {
  const [newEvent, setNewEvent] = useState({ event_name: "", venue: "", start_date: "", end_date: "", organizer: "", category: "", website: "" });
  const [addingEvent, setAddingEvent] = useState(false);
  const [addEventError, setAddEventError] = useState<string | null>(null);
  const busyRef = useRef(false);
  async function addEvent() {
    if (!newEvent.event_name.trim() || !newEvent.venue.trim() || !newEvent.start_date) {
      setAddEventError("행사명, 센터, 시작일은 필수입니다.");
      return;
    }
    if (busyRef.current) return;
    busyRef.current = true;
    setAddingEvent(true);
    setAddEventError(null);
    try {
      const res = await fetch("/api/admin/events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(newEvent),
      });
      const json = await res.json();
      if (!res.ok) {
        setAddEventError(json.error || "추가 실패");
        return;
      }
      onAdd(json.data);
    } catch {
      setAddEventError("추가 실패");
    } finally {
      busyRef.current = false;
      setAddingEvent(false);
    }
  }


  return (
        <div style={{
          position: "fixed", inset: 0, background: "rgba(0,0,0,0.4)", zIndex: 999,
          display: "flex", alignItems: "center", justifyContent: "center",
        }}>
          <div style={{ background: "var(--surface-container-lowest)", borderRadius: 12, padding: 24, width: 440, maxHeight: "85vh", overflowY: "auto", boxShadow: "0 8px 32px rgba(0,0,0,0.18)" }}>
            <p style={{ margin: "0 0 6px", fontWeight: 700, fontSize: 15 }}>행사 추가</p>
            <p style={{ margin: "0 0 14px", fontSize: 12, color: "var(--on-surface-variant)", lineHeight: 1.6 }}>
              여기서 추가한 행사는 자동으로 <b>공개</b> 상태가 되어 뉴스룸 행사 목록과 다음 뉴스레터에 동일하게 반영됩니다.
            </p>
            {([
              { key: "event_name", label: "행사명 *", type: "text" },
              { key: "venue", label: "센터 *", type: "text" },
              { key: "start_date", label: "시작일 *", type: "date" },
              { key: "end_date", label: "종료일", type: "date" },
              { key: "organizer", label: "주최기관", type: "text" },
              { key: "category", label: "카테고리", type: "text" },
              { key: "website", label: "홈페이지 URL", type: "text" },
            ] as const).map(({ key, label, type }) => (
              <div key={key} style={{ marginBottom: 10 }}>
                <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "var(--on-surface-variant)", marginBottom: 4 }}>{label}</label>
                <input
                  type={type}
                  value={newEvent[key]}
                  onChange={(e) => setNewEvent((prev) => ({ ...prev, [key]: e.target.value }))}
                  style={{
                    width: "100%", height: 32, padding: "0 10px", borderRadius: 6, fontSize: 13,
                    border: "1px solid var(--surface-container-highest)",
                    background: "var(--surface-container-low)",
                    color: "var(--on-surface)", outline: "none", boxSizing: "border-box",
                  }}
                />
              </div>
            ))}
            {addEventError && <p style={{ margin: "4px 0 10px", fontSize: 12, color: "var(--color-danger)" }}>{addEventError}</p>}
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 8 }}>
              <button
                disabled={addingEvent} onClick={onClose}
                style={{ padding: "7px 16px", borderRadius: 6, border: "none", background: "var(--surface-container-high)", color: "var(--on-surface)", cursor: "pointer", fontSize: 13 }}
              >
                취소
              </button>
              <button
                onClick={addEvent}
                disabled={addingEvent}
                style={{ padding: "7px 16px", borderRadius: 6, border: "none", background: "var(--primary)", color: "var(--color-on-fill)", cursor: "pointer", fontSize: 13, fontWeight: 600, opacity: addingEvent ? 0.6 : 1 }}
              >
                {addingEvent ? "추가 중..." : "추가"}
              </button>
            </div>
          </div>
        </div>);
}

function overlapsEventPeriod(event: Pick<EventRow, "start_date" | "end_date">, from: string, to: string) {
  const end = event.end_date && event.end_date >= event.start_date ? event.end_date : event.start_date;
  return (!from || end >= from) && (!to || event.start_date <= to);
}

function EventsTab({ initialEvents }: { initialEvents: EventRow[] }) {
  const router = useRouter();
  const [events, setEvents] = useState(initialEvents);
  // 서버에서 새 목록이 내려오면(수집 후 router.refresh) 화면 상태도 맞춤 — 렌더 중 파생 상태 갱신 패턴
  const [prevInitial, setPrevInitial] = useState(initialEvents);
  if (prevInitial !== initialEvents) { setPrevInitial(initialEvents); setEvents(initialEvents); }
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "published" | "hidden" | "picks" | "incomplete" | "recent">("all");
  const [hiddenFilter, setHiddenFilter] = useState<"all" | "manual" | "rule" | "missing">("all");
  const [foldConcurrent, setFoldConcurrent] = useState(true);
  const [expandedParents, setExpandedParents] = useState<Set<string>>(new Set());
  const [pendingCount, setPendingCount] = useState(0);
  const [changesRefresh, setChangesRefresh] = useState(0);
  const [lastNew, setLastNew] = useState<number | null>(null);
  // 비공개 직후 행 아래에 잠깐 띄우는 규칙 제안
  const [hideBar, setHideBar] = useState<{ id: string; eventName: string; category: string | null; keywordOpen: boolean } | null>(null);
  const [venueFilter, setVenueFilter] = useState("전체");
  const [toggling, setToggling] = useState<string | null>(null);
  // 키워드 필터 관리
  type KeywordFilter = { id: string; keyword: string; memo: string | null; filter_type: string | null };
  const [filters, setFilters] = useState<KeywordFilter[]>([]);
  const [newFilterType, setNewFilterType] = useState<"name" | "industry" | "category">("name");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);   // 규칙·점수 설정 묶음
  const [newKeyword, setNewKeyword] = useState("");
  const [newMemo, setNewMemo] = useState("");
  const [addingKeyword, setAddingKeyword] = useState(false);
  // 비공개 직후 규칙 제안 — 키워드 입력값, 규칙 추가 결과 안내
  const [ruleMsg, setRuleMsg] = useState<string | null>(null);
  const [promptKeyword, setPromptKeyword] = useState("");
  const [ruleStats, setRuleStats] = useState<{ stats: Record<string, number>; ready: boolean }>({ stats: {}, ready: false });
  // 행사 추가
  const [showAddModal, setShowAddModal] = useState(false);
  const [period, setPeriod] = useState("upcoming");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [today, setToday] = useState("");
  const [savedId, setSavedId] = useState<string | null>(null);
  useEffect(() => {
    const update = () => setToday(new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10));
    update(); const timer = setInterval(update, 60000);
    return () => clearInterval(timer);
  }, []);
  const bounds = useMemo(() => {
    if (period === "custom") return { from: dateFrom, to: dateTo };
    if (period === "upcoming") return { from: today, to: "" };
    if ((period === "month" || period === "next") && today) {
      const [y, m] = today.split("-").map(Number);
      const offset = period === "next" ? 1 : 0;
      return { from: new Date(Date.UTC(y, m - 1 + offset, 1)).toISOString().slice(0,10), to: new Date(Date.UTC(y, m + offset, 0)).toISOString().slice(0,10) };
    }
    return { from: "", to: "" };
  }, [period, dateFrom, dateTo, today]);
  const invalidRange = !!bounds.from && !!bounds.to && bounds.from > bounds.to;
  const periodLabel = ({ upcoming: "진행 중·예정", month: "이번 달", next: "다음 달", custom: "직접 지정", all: "전체 기간" } as Record<string,string>)[period];

  const venues = useMemo(() => {
    const set = new Set(events.map((e) => e.venue));
    return ["전체", ...Array.from(set).sort()];
  }, [events]);

  const weekAgo = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() - 7);
    return d.toISOString();
  }, []);

  const isIncomplete = useCallback(
    (e: EventRow) => e.is_published && (!e.organizer || !e.website),
    []
  );

  // 동시개최: 대표 행사별 딸린 행사 수 / 대표가 목록에 있는 딸린 행사의 id
  const childCount = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of events) if (e.parent_event_id) m.set(e.parent_event_id, (m.get(e.parent_event_id) ?? 0) + 1);
    return m;
  }, [events]);
  const eventIds = useMemo(() => new Set(events.filter(e => overlapsEventPeriod(e, bounds.from, bounds.to)).map((e) => e.id)), [events, bounds]);

  const filtered = useMemo(() => {
    return events.filter((e) => {
      // 방금 비공개한 행사는 필터와 상관없이 제안 줄이 사라질 때까지 제자리에 둠
      if (invalidRange) return false;
      if (hideBar?.id === e.id) return true;
      if (!overlapsEventPeriod(e, bounds.from, bounds.to)) return false;
      if (statusFilter === "published" && !e.is_published) return false;
      if (statusFilter === "hidden" && e.is_published) return false;
      if (statusFilter === "hidden" && hiddenFilter !== "all") {
        // 사유가 비어 있는 기존 비공개는 "수동·기존"으로 취급
        const reason = e.hidden_reason ?? "manual";
        if (reason !== hiddenFilter) return false;
      }
      if (statusFilter === "picks" && !e.is_ezpmp_pick) return false;
      if (statusFilter === "incomplete" && !isIncomplete(e)) return false;
      if (statusFilter === "recent" && e.created_at < weekAgo) return false;
      if (venueFilter !== "전체" && e.venue !== venueFilter) return false;
      if (search && !e.event_name.toLowerCase().includes(search.toLowerCase())) return false;
      // 동시개최로 딸린 행사는 대표 행사 밑에 접어 둠 (검색 중에는 펼쳐서 보여줌)
      if (foldConcurrent && !search && e.parent_event_id && eventIds.has(e.parent_event_id) && !expandedParents.has(e.parent_event_id)) return false;
      return true;
    }).sort((a,b) => {
      const activeA = !!today && a.start_date <= today && overlapsEventPeriod(a, today, today);
      const activeB = !!today && b.start_date <= today && overlapsEventPeriod(b, today, today);
      return Number(activeB) - Number(activeA) || a.start_date.localeCompare(b.start_date) || a.id.localeCompare(b.id);
    });
  }, [today, bounds, invalidRange, events, statusFilter, hiddenFilter, venueFilter, search, weekAgo, isIncomplete, hideBar, foldConcurrent, expandedParents, eventIds]);

  const filterKey = JSON.stringify([period, bounds, search, statusFilter, hiddenFilter, venueFilter, foldConcurrent, [...expandedParents]]);
  const [pagination, setPagination] = useState({ key: filterKey, page: 1 });
  const pageCount = Math.max(1, Math.ceil(filtered.length / 50));
  const page = pagination.key === filterKey ? Math.min(pagination.page, pageCount) : 1;
  const visibleEvents = filtered.slice((page - 1) * 50, page * 50);
  const listRef = useRef<HTMLDivElement>(null);
  const savedCell = useCallback((id: string, field: string, value: string | null) => {
    setEvents(prev => prev.map(row => row.id === id ? { ...row, [field]: value } : row));
    setSavedId(id);
  }, []);

  const stats = useMemo(() => ({
    total: events.length,
    published: events.filter((e) => e.is_published).length,
    hidden: events.filter((e) => !e.is_published).length,
    picks: events.filter((e) => e.is_ezpmp_pick).length,
    incomplete: events.filter(isIncomplete).length,
    recent: events.filter((e) => e.created_at >= weekAgo).length,
  }), [events, weekAgo, isIncomplete]);

  // 이즈픽 행사 뉴스 검색어(별칭) 편집 — 큐레이션이 행사명 + 이 별칭으로 네이버·구글에서 관련 기사를 찾음
  const [kwEdit, setKwEdit] = useState<{ id: string; text: string } | null>(null);
  async function saveNewsKeywords(id: string, text: string) {
    const list = text.split(/[,\n]/).map((k) => k.trim()).filter(Boolean);
    setKwEdit(null);
    setEvents((prev) => prev.map((e) => (e.id === id ? { ...e, news_keywords: list } : e)));
    await fetch("/api/admin/events", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, news_keywords: list }),
    });
  }

  // 토글은 눌렀을 때 화면을 먼저 바꾸고(낙관적 갱신) 서버 저장은 뒤에서 — 실패하면 되돌림
  async function togglePick(id: string, current: boolean) {
    const apply = (v: boolean) => setEvents((prev) => prev.map((e) => (e.id === id ? { ...e, is_ezpmp_pick: v } : e)));
    apply(!current);
    try {
      const res = await fetch("/api/admin/events", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, is_ezpmp_pick: !current }),
      });
      if (!res.ok) apply(current);
    } catch { apply(current); }
  }

  async function togglePublish(id: string, current: boolean, eventName?: string) {
    const apply = (published: boolean) => setEvents((prev) => prev.map((e) => (e.id === id ? { ...e, is_published: published, hidden_reason: published ? null : "manual" } : e)));
    const prevRow = events.find((e) => e.id === id);
    apply(!current);
    // 공개→비공개 전환 시 행 아래에 규칙 제안 줄을 잠깐 띄움 (다시 공개하면 닫음)
    if (current && eventName) {
      setHideBar({ id, eventName, category: prevRow?.category ?? null, keywordOpen: false });
      setPromptKeyword("");
    } else if (hideBar?.id === id) {
      setHideBar(null);
    }
    try {
      const res = await fetch("/api/admin/events", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, is_published: !current }),
      });
      if (!res.ok) { setEvents((prev) => prev.map((e) => (e.id === id ? { ...e, is_published: current, hidden_reason: prevRow?.hidden_reason ?? null } : e))); if (hideBar?.id === id) setHideBar(null); }
    } catch {
      setEvents((prev) => prev.map((e) => (e.id === id ? { ...e, is_published: current, hidden_reason: prevRow?.hidden_reason ?? null } : e)));
    }
  }
  async function loadFilters() {
    const res = await fetch("/api/admin/event-filters");
    const json = await res.json();
    setFilters(json.data ?? []);
    setRuleStats({ stats: json.stats ?? {}, ready: !!json.statsReady });
  }


  async function addKeyword() {
    if (!newKeyword.trim()) return;
    setAddingKeyword(true);
    try {
      const res = await fetch("/api/admin/event-filters", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ keyword: newKeyword.trim(), memo: newMemo.trim() || undefined, filter_type: newFilterType }),
      });
      if (res.ok) {
        const json = await res.json();
        setFilters((prev) => [json.data, ...prev]);
        setNewKeyword(""); setNewMemo("");
        if (json.hidden_ids?.length) {
          const ids = new Set<string>(json.hidden_ids);
          setEvents((prev) => prev.map((e) => (ids.has(e.id) ? { ...e, is_published: false, hidden_reason: "rule" } : e)));
        }
        if (json.hidden != null) { setRuleMsg(`규칙 추가 — 기존 공개 행사 ${json.hidden}건도 함께 비공개 처리했습니다.`); setTimeout(() => setRuleMsg(null), 6000); }
      }
    } finally { setAddingKeyword(false); }
  }

  async function deleteKeyword(id: string) {
    await fetch("/api/admin/event-filters", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    });
    setFilters((prev) => prev.filter((f) => f.id !== id));
  }

  // 비공개 처리 직후 규칙 추가 — 새 규칙은 이미 들어와 있는 공개 행사에도 바로 적용됨
  async function addRuleFromPrompt(keyword: string, type: "name" | "category") {
    const kw = keyword.trim();
    if (!kw) { setHideBar(null); return; }
    const res = await fetch("/api/admin/event-filters", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ keyword: kw, memo: "비공개 처리 시 추가", filter_type: type }),
    });
    if (res.ok) {
      const json = await res.json() as { data: KeywordFilter; hidden?: number; hidden_ids?: string[] };
      setFilters((prev) => (prev.length ? [json.data, ...prev] : prev));
      if (json.hidden_ids?.length) {
        const ids = new Set(json.hidden_ids);
        setEvents((prev) => prev.map((e) => (ids.has(e.id) ? { ...e, is_published: false, hidden_reason: "rule" } : e)));
      }
      setRuleMsg(`규칙 추가 — 기존 공개 행사 ${json.hidden ?? 0}건도 함께 비공개 처리했습니다.`);
      setTimeout(() => setRuleMsg(null), 6000);
    }
    setHideBar(null);
    setPromptKeyword("");
  }

  // 규칙을 추가했을 때 영향받는 행사 수 (화면에 로드된 행사 기준, 방금 비공개한 행사 제외)
  const impactOf = useCallback((kind: "name" | "category", kw: string) => {
    const k = kw.trim().toLowerCase();
    if (!k) return null;
    const hit = events.filter((e) => e.id !== hideBar?.id && (kind === "name" ? e.event_name.toLowerCase().includes(k) : (e.category ?? "").toLowerCase().includes(k)));
    return {
      published: hit.filter((e) => e.is_published && !e.is_ezpmp_pick).length,
      hidden: hit.filter((e) => !e.is_published).length,
      picks: hit.filter((e) => e.is_ezpmp_pick).length,
    };
  }, [events, hideBar]);

  // 비공개 제안 줄의 "다시 공개" — 비공개를 풀고 공개로 되돌림
  async function undoHide() {
    if (!hideBar) return;
    await togglePublish(hideBar.id, false);
  }

  async function deleteAsDuplicate() {
    if (!hideBar) return;
    await fetch("/api/admin/dedup-events", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: [hideBar.id] }),
    });
    // 로컬 상태에서 제거
    setEvents((prev) => prev.filter((e) => e.id !== hideBar.id));
    setHideBar(null);
  }

  function hasIssue(e: EventRow) {
    return !e.organizer || e.event_name.length <= 4 || !e.category;
  }

  const fmtDate = (s: string) => {
    // new Date() is timezone-sensitive → parse string directly to avoid SSR/client mismatch
    const parts = s.split("-");
    return `${parseInt(parts[1])}/${parseInt(parts[2])}`;
  };

  return (
    <div>
      {/* ① KPI 카드 — 클릭 시 해당 필터 적용 / 검토 대기는 변경 내역 패널로 이동 */}
      <div className="grid grid-cols-2 sm:grid-cols-5" style={{ gap: 12, marginBottom: 16 }}>
        {([
          { key: "all",       label: "전체",             value: stats.total,     color: "var(--on-surface)", desc: "" },
          { key: "published", label: "공개",             value: stats.published, color: "var(--color-info)", desc: "" },
          { key: "picks",     label: "EZPMP픽",          value: stats.picks,     color: "var(--color-warning)", desc: "" },
          { key: "review",    label: "검토 대기",        value: pendingCount,    color: "var(--color-info)", desc: pendingCount > 0 ? "눌러서 이동" : "처리할 항목 없음" },
          { key: "recent",    label: "마지막 수집 신규", value: lastNew ?? 0,    color: "var(--color-success)", desc: lastNew == null ? "수집 기록 없음" : "최근 7일 수집분 보기" },
        ] as const).map(({ key, label, value, color, desc }) => {
          const active = key !== "review" && statusFilter === key;
          const review = key === "review" && pendingCount > 0;
          return (
            <button key={label}
              onClick={() => {
                if (key === "review") { document.getElementById("event-changes-panel")?.scrollIntoView({ behavior: "smooth", block: "start" }); return; }
                setStatusFilter(key);
              }}
              style={{
                padding: "14px 16px", borderRadius: 10, textAlign: "left", cursor: "pointer",
                background: active || review ? `${color === "var(--on-surface)" ? "#64748b" : color}10` : "var(--surface-container-lowest)",
                border: `1px solid ${active || review ? color : "var(--surface-container-high)"}`,
                transition: "all 0.15s",
              }}>
              <p style={{ margin: "0 0 4px", fontSize: "0.78rem", fontWeight: 600, color: "var(--on-surface-variant)" }}>{label}</p>
              <p style={{ margin: 0, fontSize: "1.6rem", fontWeight: 800, color }}>{value}</p>
              {desc && <p style={{ margin: "2px 0 0", fontSize: "0.62rem", color: "var(--on-surface-variant)" }}>{desc}</p>}
            </button>
          );
        })}
      </div>

      {/* ② 행사 정보 가져오기 — 버튼 하나로 AKEI·KEOA·쇼알라 수집 */}
      <EventCollectBar
        pendingCount={pendingCount}
        onReloadEvents={() => router.refresh()}
        onScrapeDone={() => setChangesRefresh((n) => n + 1)}
        onLastNew={setLastNew}
      />

      {/* 수집 변경 내역 — 일정 변경 의심·동일 행사 의심·동시개최·값 변경·사라짐·신규 검토 */}
      <EventChangesPanel
        onPatch={(id, fields) => setEvents((prev) => prev.map((e) => (e.id === id ? { ...e, ...fields } : e)))}
        onAdd={(row) => setEvents((prev) => [...prev, row as unknown as EventRow])}
        onCount={setPendingCount}
        refreshKey={changesRefresh}
      />

      {/* 규칙·점수 설정 — 자주 쓰지 않아 한 줄로 접어 둠 */}
      <div style={{ marginBottom: 16 }}>
        <button type="button" onClick={() => setSettingsOpen((v) => !v)} aria-expanded={settingsOpen}
          style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 14px", borderRadius: 8, cursor: "pointer", fontSize: 13, fontWeight: 600, border: "1px solid var(--surface-container-high)", background: "var(--surface-container-lowest)", color: "var(--on-surface)" }}>
          규칙·점수 설정
          <span style={{ fontWeight: 400, fontSize: 12, color: "var(--on-surface-variant)" }}>자동 비공개 규칙 · 행사 점수(주최사 가산)</span>
          <span style={{ fontSize: 11, color: "var(--on-surface-variant)" }}>{settingsOpen ? "▲" : "▼"}</span>
        </button>
        {settingsOpen && (
          <div style={{ paddingTop: 12 }}>
      {/* 자동 비공개 규칙 관리 */}
      <div style={{ marginBottom: 16, border: "1px solid var(--surface-container-high)", borderRadius: 10, overflow: "hidden" }}>
        <button
          onClick={() => { setFiltersOpen(o => !o); if (!filtersOpen && filters.length === 0) loadFilters(); }}
          style={{ width: "100%", display: "flex", justifyContent: "space-between", alignItems: "center", padding: "12px 16px", background: "var(--surface-container)", border: "none", cursor: "pointer", fontSize: 13, fontWeight: 600, color: "var(--on-surface)" }}
        >
          <span>자동 비공개 규칙</span>
          <span style={{ fontSize: 11, color: "var(--on-surface-variant)" }}>{filtersOpen ? "▲" : "▼"}</span>
        </button>
        {filtersOpen && (
          <div style={{ padding: "12px 16px" }}>
            <p style={{ margin: "0 0 10px", fontSize: 11, color: "var(--on-surface-variant)", lineHeight: 1.6 }}>
              규칙에 걸린 행사는 <b>수집 단계에서 미리 제외</b>됩니다. 행사명·분야 규칙은 추가 즉시 <b>기존 공개 행사도 비공개</b> 처리합니다
              (EZPMP픽과, 직접 공개/비공개를 바꾼 행사는 건드리지 않음). 잘못 걸린 행사는 위 수집 변경 내역의 <b>자동 제외 내역</b>에서 <b>제외하지 않기</b>로 살립니다.
            </p>
            {ruleMsg && <p style={{ margin: "0 0 10px", fontSize: 11, fontWeight: 600, color: "var(--color-success)" }}>{ruleMsg}</p>}
            {/* 규칙 추가 */}
            <div style={{ display: "flex", gap: 6, marginBottom: 14 }}>
              <select value={newFilterType} onChange={(e) => setNewFilterType(e.target.value as "name" | "industry" | "category")}
                style={{ height: 30, padding: "0 6px", borderRadius: 6, fontSize: 12, border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-low)", color: "var(--on-surface)", cursor: "pointer" }}>
                <option value="name">행사명</option>
                <option value="category">분야(AKEI)</option>
                <option value="industry">품목(KEOA·쇼알라, AKEI는 분야명)</option>
              </select>
              <input value={newKeyword} onChange={(e) => setNewKeyword(e.target.value)} placeholder="키워드" onKeyDown={(e) => e.key === "Enter" && addKeyword()}
                style={{ flex: 1, height: 30, padding: "0 8px", borderRadius: 6, fontSize: 12, border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-low)", color: "var(--on-surface)", outline: "none" }} />
              <input value={newMemo} onChange={(e) => setNewMemo(e.target.value)} placeholder="메모(선택)"
                style={{ flex: 1, height: 30, padding: "0 8px", borderRadius: 6, fontSize: 12, border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-low)", color: "var(--on-surface)", outline: "none" }} />
              <button onClick={addKeyword} disabled={addingKeyword || !newKeyword.trim()} style={{ height: 30, padding: "0 12px", borderRadius: 6, border: "none", background: "var(--primary)", color: "var(--color-on-fill)", fontSize: 12, fontWeight: 600, cursor: "pointer" }}>추가</button>
            </div>
            {/* 규칙 목록 — 유형별로 묶고, 최근 수집에서 걸린 건수를 표시 */}
            {filters.length === 0 && <span style={{ fontSize: 12, color: "var(--on-surface-variant)" }}>규칙 없음</span>}
            {([
              { type: "category", title: "분야 (AKEI 전시분야)", tone: "#059669", prefix: "분야" },
              { type: "name",     title: "행사명",               tone: "#2563eb", prefix: "행사명" },
              { type: "industry", title: "품목 (KEOA·쇼알라·AKEI 분야)",   tone: "#7c3aed", prefix: "품목" },
            ] as const).map(({ type, title, tone, prefix }) => {
              const group = filters.filter((f) => (f.filter_type ?? "name") === type);
              if (!group.length) return null;
              return (
                <div key={type} style={{ marginBottom: 12 }}>
                  <p style={{ margin: "0 0 6px", fontSize: 11, fontWeight: 700, color: tone }}>{title} · {group.length}개</p>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                    {group.map((f) => {
                      const hits = ruleStats.stats[`${prefix}:${f.keyword}`] ?? 0;
                      const idle = ruleStats.ready && hits === 0;
                      return (
                        <span key={f.id} title={idle ? "최근 수집에서 한 번도 걸리지 않은 규칙 — 정리 후보" : `최근 수집에서 ${hits}건 제외`}
                          style={{ display: "inline-flex", alignItems: "center", gap: 5, padding: "3px 10px", borderRadius: 20, background: "var(--surface-container-high)", fontSize: 12, color: "var(--on-surface)", opacity: idle ? 0.6 : 1 }}>
                          {f.keyword}
                          {ruleStats.ready && (
                            <span style={{ fontSize: 10, fontWeight: 700, padding: "0 5px", borderRadius: 4, background: idle ? "transparent" : `${tone}18`, color: idle ? "var(--on-surface-variant)" : tone }}>
                              {idle ? "미적용" : `${hits}건`}
                            </span>
                          )}
                          {f.memo && <span style={{ fontSize: 10, color: "var(--on-surface-variant)" }}>({f.memo})</span>}
                          <button onClick={() => deleteKeyword(f.id)} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--color-danger)", fontSize: 14, lineHeight: 1, padding: "0 2px" }}>×</button>
                        </span>
                      );
                    })}
                  </div>
                </div>
              );
            })}
            {ruleStats.ready && <p style={{ margin: "4px 0 0", fontSize: 10, color: "var(--on-surface-variant)" }}>건수는 최근 수집 기록 12개 기준입니다.</p>}
          </div>
        )}
      </div>


            <EventOrgAffinityPanel />
          </div>
        )}
      </div>

      {/* 행사 추가 모달 */}
      {showAddModal && <AddEventModal onClose={() => setShowAddModal(false)} onAdd={row => {
        setEvents(prev => [row, ...prev].sort((a,b) => a.start_date.localeCompare(b.start_date)));
        setSavedId(row.id); setSearch(row.event_name); setStatusFilter("all"); setVenueFilter("전체"); setShowAddModal(false);
      }} />}


      {/* 조회 조건 — 1행: 기간·검색·행사 추가 / 2행: 상태·보조 필터·건수·페이지 */}
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginBottom: 10 }} aria-label="행사 조회 기간">
        <div style={{ display: "inline-flex", borderRadius: 8, overflow: "hidden", border: "1px solid var(--surface-container-highest)" }}>
          {([["upcoming","진행 중·예정"],["month","이번 달"],["next","다음 달"],["custom","직접 지정"],["all","전체 기간"]] as const).map(([key, label], i) => (
            <button key={key} type="button" aria-pressed={period === key} onClick={() => setPeriod(key)}
              style={{ padding: "6px 12px", fontSize: "0.78rem", fontWeight: period === key ? 700 : 500, cursor: "pointer", border: "none", borderLeft: i > 0 ? "1px solid var(--surface-container-highest)" : "none",
                background: period === key ? "var(--on-surface)" : "var(--surface-container-lowest)", color: period === key ? "var(--surface-container-lowest)" : "var(--on-surface)" }}>
              {label}
            </button>
          ))}
        </div>
        {period === "custom" && (
          <div style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: "0.8rem" }}>
            <input aria-label="조회 시작일" type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} style={{ padding: "5px 8px", borderRadius: 8, fontSize: "0.78rem", border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-lowest)", color: "var(--on-surface)" }} />
            <span>~</span>
            <input aria-label="조회 종료일" type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} style={{ padding: "5px 8px", borderRadius: 8, fontSize: "0.78rem", border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-lowest)", color: "var(--on-surface)" }} />
          </div>
        )}
        <div style={{ marginLeft: "auto", display: "flex", gap: 8, alignItems: "center" }}>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="행사명 검색"
            style={{ padding: "6px 12px", borderRadius: 8, fontSize: "0.82rem", border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-lowest)", color: "var(--on-surface)", outline: "none", width: 220 }}
          />
          <button
            onClick={() => setShowAddModal(true)}
            style={{ padding: "6px 14px", borderRadius: 8, fontSize: "0.8rem", fontWeight: 700, border: "none", background: "var(--primary)", color: "var(--color-on-fill)", cursor: "pointer", whiteSpace: "nowrap" }}
          >
            + 행사 추가
          </button>
        </div>
      </div>
      {invalidRange && <p role="alert" className="text-sm text-red-600">종료일을 시작일 이후로 선택해주세요.</p>}
      {savedId && <p role="status" className="text-sm mb-3">저장했습니다. 현재 조건에 따라 목록에서 보이지 않을 수 있습니다. <button className="underline font-semibold" onClick={() => { const row = events.find(e => e.id === savedId); if (row) { setPeriod("all"); setSearch(row.event_name); setStatusFilter("all"); setVenueFilter("전체"); } }}>해당 행사 보기</button></p>}
      {!invalidRange && filtered.length === 0 && <p className="text-sm my-3">선택한 조건에 검색 결과가 없습니다. {period !== "all" && <button className="underline font-semibold" onClick={() => setPeriod("all")}>전체 기간에서 검색</button>}</p>}
      <div style={{ display: "flex", gap: 8, marginBottom: 14, flexWrap: "wrap", alignItems: "center" }}>
        {([
          { key: "all", label: "전체" },
          { key: "published", label: "공개" },
          { key: "hidden", label: "비공개" },
          { key: "picks", label: "EZPMP픽" },
        ] as const).map(({ key, label }) => (
          <button key={key} onClick={() => setStatusFilter(key)} style={{
            padding: "4px 12px", borderRadius: 20, fontSize: "0.78rem",
            fontWeight: 600, cursor: "pointer", border: "1px solid",
            borderColor: statusFilter === key
              ? (key === "picks" ? "var(--color-warning)" : "var(--on-surface)")
              : "var(--surface-container-highest)",
            background: statusFilter === key
              ? (key === "picks" ? "color-mix(in srgb, var(--color-warning) 9%, transparent)" : "var(--on-surface)")
              : "var(--surface-container-lowest)",
            color: statusFilter === key
              ? (key === "picks" ? "var(--color-warning)" : "var(--surface)")
              : "var(--on-surface)",
          }}>
            {label}
          </button>
        ))}
        {/* 비공개 사유 — 직접 비공개(수동·기존) / 자동 규칙 / 소스에서 사라짐 */}
        {statusFilter === "hidden" && (
          <select
            value={hiddenFilter}
            onChange={(e) => setHiddenFilter(e.target.value as "all" | "manual" | "rule" | "missing")}
            style={{ padding: "5px 10px", borderRadius: 8, fontSize: "0.78rem", border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-lowest)", color: "var(--on-surface)", cursor: "pointer" }}
          >
            <option value="all">사유 전체</option>
            <option value="manual">수동·기존</option>
            <option value="rule">자동 규칙</option>
            <option value="missing">소스에서 사라짐</option>
          </select>
        )}
        <span aria-hidden="true" style={{ width: 1, height: 18, background: "var(--surface-container-highest)" }} />
        <select
          value={venueFilter}
          onChange={(e) => setVenueFilter(e.target.value)}
          aria-label="센터 필터"
          style={{ padding: "5px 10px", borderRadius: 8, fontSize: "0.78rem", border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-lowest)", color: "var(--on-surface)", cursor: "pointer" }}
        >
          {venues.map((v) => <option key={v} value={v}>{v === "전체" ? "센터 전체" : v}</option>)}
        </select>
        <button
          onClick={() => setFoldConcurrent((v) => !v)}
          title="같은 주최가 같은 날짜·장소에서 연 동시개최 행사를 대표 행사 밑에 접어 둡니다"
          style={{
            padding: "4px 12px", borderRadius: 20, fontSize: "0.78rem", fontWeight: 600, cursor: "pointer",
            border: "1px solid var(--surface-container-highest)",
            background: foldConcurrent ? "var(--surface-container-high)" : "var(--surface-container-lowest)",
            color: "var(--on-surface)",
          }}
        >
          동시개최 접기 {foldConcurrent ? "✓" : ""}
        </button>
        <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 8, fontSize: "0.8rem", color: "var(--on-surface-variant)" }}>
          <span><b style={{ color: "var(--on-surface)" }}>{filtered.length}</b>건 · {page} / {pageCount}페이지</span>
          <button type="button" aria-label="이전 페이지" disabled={page <= 1} onClick={() => { setPagination({ key: filterKey, page: page - 1 }); listRef.current?.scrollTo({ top: 0 }); }}
            style={{ width: 28, height: 28, borderRadius: 6, cursor: page <= 1 ? "not-allowed" : "pointer", opacity: page <= 1 ? 0.4 : 1, border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-lowest)", color: "var(--on-surface)" }}>←</button>
          <button type="button" aria-label="다음 페이지" disabled={page >= pageCount} onClick={() => { setPagination({ key: filterKey, page: page + 1 }); listRef.current?.scrollTo({ top: 0 }); }}
            style={{ width: 28, height: 28, borderRadius: 6, cursor: page >= pageCount ? "not-allowed" : "pointer", opacity: page >= pageCount ? 0.4 : 1, border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-lowest)", color: "var(--on-surface)" }}>→</button>
        </div>
      </div>

      {/* 테이블 */}
      <div className="overflow-x-auto" style={{ borderRadius: 10,
        border: "1px solid var(--surface-container-high)" }}>
        <div style={{ minWidth: 900 }}>
        {/* 헤더 */}
        <div style={{
          display: "grid",
          gridTemplateColumns: "36px minmax(280px, 2.6fr) 92px minmax(90px, 1fr) minmax(120px, 1.2fr) 64px 44px 72px",
          padding: "8px 14px", gap: 8,
          background: "var(--surface-container)",
          fontSize: "0.75rem", fontWeight: 600,
          color: "var(--on-surface-variant)",
        }}>
          <span style={{ textAlign: "center" }}>No.</span>
          <span>행사명</span>
          <span>기간</span>
          <span>센터</span>
          <span>주최기관</span>
          <span style={{ textAlign: "center" }}>소스</span>
          <span style={{ textAlign: "center" }}>픽</span>
          <span>공개여부</span>
        </div>

        {/* 행 */}
        <div ref={listRef} style={{ maxHeight: 600, overflowY: "auto" }}>
          {visibleEvents.map((e, idx) => (
            <Fragment key={e.id}>
            <div style={{
              display: "grid",
              gridTemplateColumns: "36px minmax(280px, 2.6fr) 92px minmax(90px, 1fr) minmax(120px, 1.2fr) 64px 44px 72px",
              padding: "9px 14px", gap: 8, alignItems: "center",
              borderTop: idx > 0 ? "1px solid var(--surface-container-high)" : "none",
              background: hasIssue(e) ? "color-mix(in srgb, var(--color-danger) 2%, transparent)" : e.parent_event_id ? "var(--surface-container-low)" : "var(--surface-container-lowest)",
              paddingLeft: e.parent_event_id ? 28 : 14,
            }}>
              {/* No. */}
              <span style={{ fontSize: "0.68rem", color: "var(--on-surface-variant)", textAlign: "center", display: "block" }}>
                {(page - 1) * 50 + idx + 1}
              </span>

              {/* 행사명 */}
              <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                {hasIssue(e) && (
                  <span title={[
                    !e.organizer && "주최기관 없음",
                    e.event_name.length <= 4 && "이름 짧음(짤림?)",
                    !e.category && "카테고리 없음",
                  ].filter(Boolean).join(", ")}
                    style={{ cursor: "help", flexShrink: 0, display: "inline-flex", color: "var(--color-warning-fg)" }}><AlertTriangle size={14} /></span>
                )}
                <div style={{ minWidth: 0, flex: 1 }}>
                  {e.parent_event_id && <span style={{ fontSize: "0.62rem", fontWeight: 700, color: "var(--on-surface-variant)", marginRight: 4 }}>↳ 동시개최</span>}
                  {today && e.start_date <= today && overlapsEventPeriod(e, today, today) && <span style={{ marginRight: 6, padding: "1px 7px", borderRadius: 10, fontSize: "0.66rem", fontWeight: 700, background: "color-mix(in srgb, var(--color-success) 12%, transparent)", color: "var(--color-success)" }}>진행 중</span>}
                  <EditableCell onSaved={savedCell} id={e.id} field="event_name" value={e.event_name} />
                  {(childCount.get(e.id) ?? 0) > 0 && (
                    <button
                      onClick={() => setExpandedParents((prev) => { const n = new Set(prev); if (n.has(e.id)) n.delete(e.id); else n.add(e.id); return n; })}
                      title="이 행사와 같은 주최가 같은 날짜·장소에서 함께 연 동시개최 행사"
                      style={{ marginTop: 3, padding: "1px 8px", borderRadius: 10, border: "1px solid var(--surface-container-high)", background: "var(--surface-container)", color: "var(--on-surface-variant)", fontSize: "0.62rem", fontWeight: 700, cursor: "pointer" }}
                    >
                      동시개최 +{childCount.get(e.id)} {expandedParents.has(e.id) ? "▲" : "▼"}
                    </button>
                  )}
                  {e.is_ezpmp_pick && (
                    <div style={{ marginTop: 3, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: "0.66rem", color: "var(--on-surface-variant)" }}>
                      <span title="이 행사를 다룬 기사 (자동 수집, 시작 30일 전 ~ 종료 30일 후)">
                        관련 기사 <b style={{ color: (e.news_count ?? 0) > 0 ? "var(--on-surface)" : "var(--color-danger)" }}>{e.news_count ?? 0}건</b>
                        {e.news_last ? ` · 최근 ${new Date(e.news_last).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric" })}` : ""}
                      </span>
                      {kwEdit?.id === e.id ? (
                        <input
                          autoFocus value={kwEdit.text}
                          onChange={(ev) => setKwEdit({ id: e.id, text: ev.target.value })}
                          onKeyDown={(ev) => { if (ev.key === "Enter") void saveNewsKeywords(e.id, kwEdit.text); if (ev.key === "Escape") setKwEdit(null); }}
                          onBlur={() => void saveNewsKeywords(e.id, kwEdit.text)}
                          placeholder="별칭을 쉼표로: KME, 코리아마이스엑스포"
                          style={{ flex: 1, minWidth: 160, padding: "2px 6px", fontSize: "0.68rem", borderRadius: 4, border: "1px solid var(--primary)", outline: "none", background: "var(--surface-container-lowest)", color: "var(--on-surface)" }}
                        />
                      ) : (
                        <button
                          onClick={() => setKwEdit({ id: e.id, text: (e.news_keywords ?? []).join(", ") })}
                          title="뉴스 검색어 편집 — 행사명은 자동으로 검색되고, 여기에는 약칭·영문명 등 별칭을 추가하세요"
                          style={{ background: "none", border: "none", padding: 0, cursor: "pointer", color: "var(--on-surface-variant)", fontSize: "0.66rem" }}
                        >
                          검색어: {(e.news_keywords ?? []).length ? (e.news_keywords ?? []).join(", ") : "행사명 자동"} ✎
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* 기간 */}
              <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                <EditableCell onSaved={savedCell} id={e.id} field="start_date" value={e.start_date} type="date" />
                <EditableCell onSaved={savedCell} id={e.id} field="end_date" value={e.end_date} type="date" />
              </div>

              {/* 센터 */}
              <div style={{ minWidth: 0 }}>
                <EditableCell onSaved={savedCell} id={e.id} field="venue" value={e.venue} />
              </div>

              {/* 주최기관 */}
              <div style={{ minWidth: 0 }}>
                <EditableCell onSaved={savedCell} id={e.id} field="organizer" value={e.organizer} />
              </div>

              {/* 출처 배지 — 이 행사를 확인한 소스를 모두 표시 (seen_at + 처음 등록한 소스) */}
              <span style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 2 }}>
                {sourceBadges(e).map((s) => (
                  <span key={s} style={{
                    fontSize: "0.58rem", fontWeight: 700, padding: "0 5px", borderRadius: 4,
                    background: `${SOURCE_TONE[s] ?? "#94a3b8"}18`, color: SOURCE_TONE[s] ?? "#94a3b8",
                  }}>
                    {SOURCE_NAME[s] ?? s}
                  </span>
                ))}
              </span>

              {/* EZPMP픽 토글 */}
              <button
                onClick={() => togglePick(e.id, e.is_ezpmp_pick)}
                disabled={toggling === e.id}
                title={e.is_ezpmp_pick ? "EZPMP픽 해제" : "EZPMP픽 설정"}
                style={{
                  fontSize: "1rem", lineHeight: 1, padding: "2px 4px",
                  borderRadius: 6, border: "none", cursor: toggling === e.id ? "wait" : "pointer",
                  background: e.is_ezpmp_pick ? "color-mix(in srgb, var(--color-warning) 9%, transparent)" : "transparent",
                  opacity: toggling === e.id ? 0.5 : 1,
                  transition: "all 0.15s",
                }}
              >
                <Star size={15} fill={e.is_ezpmp_pick ? "currentColor" : "none"} />
              </button>

              {/* 공개 여부 토글 */}
              <button
                // 공개 → 비공개로 바꾸면 규칙 제안 줄이 열리고, 이미 비공개인 행의 배지를 누르면 같은 제안 줄이 다시 열림(거기서 다시 공개도 가능)
                onClick={() => {
                  if (e.is_published) { void togglePublish(e.id, true, e.event_name); return; }
                  if (hideBar?.id === e.id) { setHideBar(null); return; }
                  setHideBar({ id: e.id, eventName: e.event_name, category: e.category, keywordOpen: false });
                  setPromptKeyword("");
                }}
                title={e.is_published ? "비공개로 전환" : "눌러서 비슷한 행사 규칙 만들기 / 다시 공개"}
                disabled={toggling === e.id}
                style={{
                  padding: "3px 10px", borderRadius: 20, fontSize: "0.68rem",
                  fontWeight: 700, cursor: toggling === e.id ? "wait" : "pointer",
                  border: "none", opacity: toggling === e.id ? 0.5 : 1,
                  background: e.is_published ? "color-mix(in srgb, var(--color-info) 9%, transparent)" : "color-mix(in srgb, var(--color-neutral) 9%, transparent)",
                  color: e.is_published ? "var(--color-info)" : "var(--color-neutral)",
                  transition: "all 0.15s",
                }}
              >
                {e.is_published ? "공개" : "비공개"}
              </button>
            </div>
            {/* 비공개 직후 규칙 제안 — 표 글자는 그대로 두고 행 아래에 한 줄만 — ×나 다른 행동을 할 때까지 유지, 연속 비공개 시 가장 최근 한 건만 */}
            {hideBar?.id === e.id && (() => {
              const catIm = hideBar.category ? impactOf("category", hideBar.category) : null;
              const kwIm = impactOf("name", promptKeyword);
              const chipStyle = { padding: "3px 10px", borderRadius: 20, fontSize: "0.72rem", fontWeight: 600, cursor: "pointer", border: "1px solid var(--primary)", background: "transparent", color: "var(--primary)" } as const;
              return (
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", padding: "6px 14px", background: "var(--surface-container)", borderTop: "1px solid var(--surface-container-high)", fontSize: "0.74rem" }}>
                  <span style={{ color: "var(--primary)", fontWeight: 600 }}>비공개됨 · 비슷한 행사도 자동으로?</span>
                  {hideBar.category && (
                    <button onClick={() => addRuleFromPrompt(hideBar.category!, "category")} style={chipStyle}>
                      분야 「{hideBar.category}」{catIm ? ` · 공개 ${catIm.published}건` : ""}
                    </button>
                  )}
                  {hideBar.keywordOpen ? (
                    <>
                      <input
                        autoFocus value={promptKeyword} onChange={(ev) => setPromptKeyword(ev.target.value)}
                        onKeyDown={(ev) => { if (ev.key === "Enter") void addRuleFromPrompt(promptKeyword, "name"); if (ev.key === "Escape") setHideBar(null); }}
                        placeholder="행사명 키워드 (예: 총회, 설명회)"
                        style={{ height: 26, padding: "0 8px", borderRadius: 6, fontSize: "0.74rem", border: "1px solid var(--primary)", outline: "none", background: "var(--surface-container-lowest)", color: "var(--on-surface)", width: 200 }}
                      />
                      <button onClick={() => addRuleFromPrompt(promptKeyword, "name")} disabled={!promptKeyword.trim()} style={{ ...chipStyle, background: "var(--primary)", color: "var(--color-on-fill)", opacity: promptKeyword.trim() ? 1 : 0.5 }}>
                        추가{kwIm ? ` · 공개 ${kwIm.published}건` : ""}
                      </button>
                    </>
                  ) : (
                    <button onClick={() => setHideBar({ ...hideBar, keywordOpen: true })} style={chipStyle}>키워드 입력…</button>
                  )}
                  <button onClick={deleteAsDuplicate} style={{ ...chipStyle, border: "1px solid var(--color-danger-bg)", color: "var(--color-danger)" }}>중복이라 삭제</button>
                  <button onClick={undoHide} style={{ ...chipStyle, border: "1px solid var(--surface-container-highest)", color: "var(--on-surface-variant)" }}>다시 공개</button>
                  <button onClick={() => setHideBar(null)} aria-label="닫기" style={{ marginLeft: "auto", background: "none", border: "none", cursor: "pointer", color: "var(--on-surface-variant)", fontSize: 14 }}>×</button>
                </div>
              );
            })()}
            </Fragment>
          ))}
        </div>
        </div>
      </div>
    </div>
  );
}

// ── 메인 컴포넌트 ──────────────────────────────────────────────────
export default function QualityDashboard({ news, events }: Props) {
  const [rawTab, setTab] = useTabParam<string>("tab", "overview");
  const [helpOpen, setHelpOpen] = useState(false);
  const tab = ["overview", "issues", "audit", "events"].includes(rawTab) ? rawTab : "overview";   // 예전 주소(tab=news)는 현황으로
  const issueCount = useMemo(() => news.filter((n) => issuesOf(n).length > 0).length, [news]);
  const auditSummary = useMemo(() => summarizeAudit(news), [news]);
  const badge = (n: number, tone: "danger" | "warning" | "mute") => n > 0 && (
    <span style={{ marginLeft: 6, padding: "0 7px", borderRadius: 10, fontSize: 11, fontWeight: 700,
      background: tone === "danger" ? "var(--color-danger-bg)" : tone === "warning" ? "var(--color-warning-bg)" : "var(--surface-container-high)",
      color: tone === "danger" ? "var(--color-danger-fg)" : tone === "warning" ? "var(--color-warning-fg)" : "var(--on-surface-variant)" }}>{n}</span>
  );
  return (
    <div style={{ padding: 32, maxWidth: 1280 }}>
      <div style={{ marginBottom: 20 }}>
        <h2 className="text-xl font-bold tracking-tight m-0 flex items-center gap-2">
          정합성 관리
          <HelpTrigger onClick={() => setHelpOpen(true)} />
        </h2>
      </div>

      {/* 탭 */}
      <div style={{ display: "flex", gap: 4, marginBottom: 24, overflowX: "auto",
        borderBottom: "1px solid var(--surface-container-high)", paddingBottom: 0 }}>
        {([
          { key: "overview", label: "뉴스 현황", extra: null as React.ReactNode },
          { key: "issues", label: "뉴스 점검 필요", extra: badge(issueCount, "danger") },
          { key: "audit", label: "콘텐츠 품질 감사", extra: auditSummary.byKind.fix.length > 0 ? badge(auditSummary.byKind.fix.length, "warning") : badge(auditSummary.unauditedCount, "mute") },
          { key: "events", label: "행사 관리", extra: null as React.ReactNode },
        ]).map(({ key, label, extra }) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            style={{
              padding: "8px 16px", border: "none", cursor: "pointer", whiteSpace: "nowrap", flexShrink: 0,
              fontSize: "0.82rem", fontWeight: tab === key ? 700 : 500,
              background: "transparent",
              color: tab === key ? "var(--on-surface)" : "var(--on-surface-variant)",
              borderBottom: `2px solid ${tab === key ? "var(--on-surface)" : "transparent"}`,
              marginBottom: -1,
              transition: "all 0.15s",
            }}
          >
            {label}{extra}
          </button>
        ))}
      </div>

      {tab === "events" ? <EventsTab initialEvents={events} /> : <NewsTab news={news} view={tab as "overview" | "issues" | "audit"} />}

      <HelpPanel title="정합성 관리 가이드" open={helpOpen} onOpenChange={setHelpOpen}>
        <p style={{ margin: "0 0 16px", fontSize: 13, color: "var(--on-surface-variant)" }}>
          뉴스 DB와 행사 데이터의 품질을 점검하고 관리합니다. 수치가 높을수록 콘텐츠 노출 품질에 직접 영향을 줍니다.
        </p>

        <Section n={1} title="뉴스 현황 · 점검 필요 탭">
          <Def term="빠진 필드">
            카테고리 또는 요약(summary_short)이 없는 기사입니다. 뉴스룸 리스트·검색에서 빈 카드로 노출될 수 있습니다.
            (이미지 없음은 로고 자동 대체되므로 이슈 아님)
          </Def>
          <Def term="발행 기준 위반">
            자동발행 규칙을 어기고 발행된 경우입니다. 저품질 발행(품질점수 4점 미만인데 발행) 또는 적합성 미달 발행
            (fit 6점 미만인데 발행 — MICE·관광 실무와 무관한데 자동발행됨) 두 가지를 봅니다.
            AI 재판단이 아니라 저장된 값과 규칙을 그대로 대조하는 것이라 즉시·무료로 확인됩니다.
          </Def>
          <Item text="URL 중복은 news_original_url_unique 제약으로 DB 단에서 아예 발생하지 않아 별도 체크가 필요 없습니다." />
        </Section>

        <Section n={2} title="사업영역 커버리지">
          <Item text="발행 기사가 EZPMP 7개 사업영역(스마트립·글로컬 관광·AI 관광·MICE Tech·ATT·MEeT·AXDX) 중 어디에 해당하는지 비율로 표시합니다." />
          <Def term="분류 방식">
            키워드로 본문을 사후 스캔하지 않고, 큐레이션 시 AI가 기사 생성과 동시에 직접 판단해 저장한 값(business_domains)을
            그대로 집계합니다 — 본문에 우연히 스친 단어로 오분류되지 않습니다.
          </Def>
          <Item text="건수/퍼센트에 마우스를 올리면 해당 도메인의 기사 목록(최대 8건)을 미리볼 수 있습니다." />
          <Def term="미분류">
            AI가 7개 사업영역 중 어디에도 해당 없다고 판단했거나, 이 분류 기능 도입 이전에 생성된 기사(값 없음)입니다.
            비율이 높으면 시스템 프롬프트(회사 컨텍스트)의 사업영역 정의를 점검하세요.
          </Def>
          <Item text="하나의 기사가 여러 도메인에 중복 카운트될 수 있습니다 (합계 100% 초과 가능)." />
        </Section>

        <Section n={3} title="행사 관리 탭">
          <Item text="경고 아이콘(삼각형)이 있는 행은 주최기관 없음·이름 짧음(데이터 짤림 의심)·카테고리 없음 중 하나 이상의 이슈가 있습니다." />
          <Item text="공개/비공개 버튼으로 뉴스룸 행사 섹션 노출 여부를 즉시 전환합니다." />
          <Def term="인라인 편집">
            행사명·주최기관·시작일·종료일 셀을 클릭하면 바로 수정할 수 있습니다.
            Enter 또는 클릭 아웃 시 저장, ESC로 취소. 변경 즉시 DB에 반영됩니다.
          </Def>
        </Section>

        <Section n={4} title="콘텐츠 품질 감사">
          <Item text="사업영역 분류가 '맞는 카테고리에 넣었는가'를 본다면, 이건 '글 자체가 원문에 충실한가'를 봅니다 — 서로 다른 검증입니다." />
          <Item text="원문(original_url)을 다시 가져와 생성된 제목·요약·본문과 대조, 할루시네이션(원문에 없는 내용)·과장·왜곡 여부를 AI로 재판단합니다." />
          <Item text="이미 감사한 기사는 건너뛰므로 여러 번 실행해도 비용이 중복되지 않고, 시간예산 초과로 다 못 돈 나머지는 다음 실행에서 이어서 처리됩니다." />
          <Item text="충실도 점수 6점 이하이거나 문제점이 있는 기사만 목록에 표시됩니다. 자동으로 발행취소되지 않으니 직접 확인 후 조치하세요." />
          <Def term="AI로 수정 제안">
            원문과 지적된 문제점을 근거로 AI가 고친 버전을 생성해 편집창에 채워줍니다. 자동 저장되지 않으므로 검토·수정 후 저장하세요.
          </Def>
          <Def term="직접 수정">제목·요약·본문·시사점을 바로 편집해 저장할 수 있습니다.</Def>
          <Item text="수정해 저장하면 재감사 대상으로 다시 큐에 들어가고, 걸렸던 문제점은 이후 큐레이션 프롬프트에 '이런 실수 반복하지 말 것'으로 누적 반영됩니다." />
          <Def term="완료처리">확인했지만 수정하지 않기로 한 경우 목록에서 제외합니다(삭제·발행취소 아님).</Def>
          <Item text="새 기사가 발행될 때(큐레이션 실행 직후, 또는 '기사 작성'에서 URL로 직접 발행 시) 감사가 자동으로 실행됩니다. '감사 실행' 버튼은 놓친 것을 몰아서 처리하는 보조 수단입니다." />
        </Section>

        <Section n={5} title="🛠 수동 관리">
          <Def term="행사 정보 가져오기">
            버튼 하나로 AKEI·KEOA·쇼알라 세 곳에서 최신 행사를 수집합니다. 백그라운드 실행이라 결과는 잠시 뒤 수집 변경 내역과 행사 목록에 반영되며, 분기마다(1·4·7·10월 1일) 자동으로도 수집됩니다.
            이미 등록된 비공개 규칙에 걸리는 행사는 등록되지 않고 "자동 제외 내역"에 남습니다.
          </Def>

          <div style={{ marginTop: 10 }}>
            <p style={{ margin: "0 0 3px", fontSize: 13, fontWeight: 700, color: "var(--on-surface)" }}>
              AKEI 엑셀 가져오기 (UI)
            </p>
            <p style={{ margin: "0 0 6px", fontSize: 13, color: "var(--on-surface-variant)", lineHeight: 1.65 }}>
              한국전시산업진흥회(AKEI) 엑셀 파일을 업로드해 행사를 추가합니다. 자동 수집이 막혔을 때 쓰는 보조 기능입니다.
            </p>
            <Step n={1} text="AKEI 사이트에서 전시행사 일정 엑셀을 다운로드합니다." />
            <Step n={2} text="[행사 정보 가져오기] 버튼 옆 ⋯ 메뉴 > AKEI 엑셀로 가져오기에서 파일을 업로드합니다." />
            <Step n={3} text="미리보기로 신규·보강·중복 건수를 확인합니다." />
            <Step n={4} text="[가져오기 실행] 버튼을 눌러 확정합니다." />
            <Indent>중복 처리 기준: (행사명 + 시작일)이 같으면 빈 필드만 보강하고 이미 채워진 데이터는 건드리지 않습니다.</Indent>
          </div>

          <div style={{ marginTop: 14 }}>
            <p style={{ margin: "0 0 3px", fontSize: 13, fontWeight: 700, color: "var(--on-surface)" }}>
              AKEI Python 스크립트 (직접 크롤링)
            </p>
            <p style={{ margin: "0 0 6px", fontSize: 13, color: "var(--on-surface-variant)", lineHeight: 1.65 }}>
              UI 없이 터미널에서 AKEI 사이트를 직접 크롤링해 Supabase에 저장합니다.
            </p>
            <Step n={1} text="cd app-src/docs 로 이동합니다." />
            <Step n={2} text="먼저 미리보기로 확인: py exhibition_crawler.py --dry-run" />
            <Step n={3} text="확인 후 실제 저장: py exhibition_crawler.py" />
            <Indent>
              기본값: 현재 연도 · 이번 달부터 크롤링 (과거 데이터 재수집 불필요). 특정 월부터 지정하려면
              --from-month 3 옵션을 추가하세요. 중복 처리 기준은 UI와 동일(빈 필드 보강, 기존 데이터 보존).
            </Indent>
          </div>
        </Section>
      </HelpPanel>
    </div>
  );
}

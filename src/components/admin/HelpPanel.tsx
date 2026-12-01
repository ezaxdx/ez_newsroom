"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { X, BookOpen } from "lucide-react";

// 페이지(서버 컴포넌트 포함)가 제목 옆 트리거와 본문 팝업을 서로 다른 위치에 렌더링해도
// 같은 열림/닫힘 상태를 공유할 수 있게 하는 헬퍼 — Provider로 감싸고 아래 두 컴포넌트를 원하는 위치에 배치
const HelpCtx = createContext<{ open: boolean; setOpen: (v: boolean) => void } | null>(null);

export function HelpProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return <HelpCtx.Provider value={{ open, setOpen }}>{children}</HelpCtx.Provider>;
}

export function HelpTriggerConnected() {
  const ctx = useContext(HelpCtx);
  if (!ctx) return null;
  return <HelpTrigger onClick={() => ctx.setOpen(true)} />;
}

export function HelpPanelConnected({ title, children }: { title: string; children: React.ReactNode }) {
  const ctx = useContext(HelpCtx);
  if (!ctx) return null;
  return <HelpPanel title={title} open={ctx.open} onOpenChange={ctx.setOpen}>{children}</HelpPanel>;
}

/** 제목 옆에 작게 붙이는 도움말 트리거 — HelpPanel의 open 상태와 함께 페이지에서 직접 배치 */
export function HelpTrigger({ onClick }: { onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      title="도움말 보기"
      aria-label="도움말 보기"
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        width: 20,
        height: 20,
        borderRadius: "50%",
        background: "var(--surface-container-high)",
        color: "var(--on-surface-variant)",
        border: "1px solid var(--surface-container-highest)",
        cursor: "pointer",
        fontSize: 11,
        fontWeight: 700,
        lineHeight: 1,
        flexShrink: 0,
      }}
    >
      ?
    </button>
  );
}

interface HelpPanelProps {
  title: string;
  children: React.ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** 도움말 팝업 — 화면 가운데에 뜨는 창. 제목(18) → 섹션(15 굵게) → 용어(14 굵게) → 설명(13 보통) 순으로 위계를 둠 */
export default function HelpPanel({ title, children, open, onOpenChange }: HelpPanelProps) {
  // ESC 키로 닫기 + 열려 있는 동안 뒤 화면 스크롤 잠금
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => { if (e.key === "Escape") onOpenChange(false); };
    window.addEventListener("keydown", handler);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", handler); document.body.style.overflow = prev; };
  }, [open, onOpenChange]);

  if (!open) return null;

  return (
    <div
      onClick={() => onOpenChange(false)}
      style={{ position: "fixed", inset: 0, zIndex: 700, display: "flex", alignItems: "center", justifyContent: "center", padding: 16,
        background: "color-mix(in srgb, var(--on-surface) 45%, transparent)" }}
    >
      <style>{`
        .help-body > section:first-of-type { border-top: none; padding-top: 6px; }
      `}</style>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "min(760px, 100%)", maxHeight: "88vh", display: "flex", flexDirection: "column", overflow: "hidden",
          background: "var(--surface-container-lowest)", borderRadius: 14,
          border: "1px solid var(--surface-container-highest)",
          boxShadow: "0 24px 64px color-mix(in srgb, var(--on-surface) 24%, transparent)",
        }}
      >
        {/* 헤더 */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "20px 28px 16px", borderBottom: "1px solid var(--surface-container-high)", flexShrink: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
            <BookOpen size={18} style={{ color: "var(--on-surface-variant)", flexShrink: 0 }} />
            <span style={{ fontSize: 18, fontWeight: 700, color: "var(--on-surface)", letterSpacing: "-0.01em" }}>{title}</span>
          </div>
          <button
            onClick={() => onOpenChange(false)}
            aria-label="도움말 닫기"
            style={{ width: 30, height: 30, border: "none", background: "var(--surface-container-high)", borderRadius: 6, cursor: "pointer",
              display: "flex", alignItems: "center", justifyContent: "center", color: "var(--on-surface-variant)", flexShrink: 0 }}
          >
            <X size={15} />
          </button>
        </div>

        {/* 본문 */}
        <div
          className="help-body"
          style={{ padding: "16px 28px 28px", overflowY: "auto", flex: 1, fontSize: 14, color: "var(--on-surface-variant)", lineHeight: 1.75 }}
        >
          {children}
        </div>
      </div>
    </div>
  );
}

// ── 매뉴얼 본문용 공통 서브컴포넌트 ──────────────────────────────
// 큰 섹션 제목 → 굵은 소제목(한 줄) → 가는 본문(그 아래) 순으로 위계를 나눠 읽기 쉽게 한다.

/** 매뉴얼의 한 단계/섹션. 번호 배지 + 굵은 제목, 아래 내용은 제목보다 안쪽으로 들여 씀. 섹션 사이는 가는 선으로 구분 */
export function Section({ title, n, children }: { title: string; n?: number; children: React.ReactNode }) {
  return (
    <section style={{ padding: "20px 0", borderTop: "1px solid var(--surface-container-high)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
        {n != null && (
          <span style={{ minWidth: 24, height: 24, borderRadius: "50%", background: "var(--on-surface)", color: "var(--surface-container-lowest)",
            fontSize: 12, fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
            {n}
          </span>
        )}
        <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: "var(--on-surface)", letterSpacing: "-0.01em" }}>{title}</h3>
      </div>
      <div style={{ paddingLeft: n != null ? 34 : 0, display: "flex", flexDirection: "column", gap: 8 }}>{children}</div>
    </section>
  );
}

/** 번호 매겨진 진행 단계 (1, 2, 3...) */
export function Step({ n, text }: { n: number; text: string }) {
  return (
    <div style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
      <span style={{ minWidth: 22, height: 22, borderRadius: "50%", background: "var(--surface-container-high)", color: "var(--on-surface)",
        fontSize: 12, fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
        {n}
      </span>
      <span style={{ fontSize: 13.5, color: "var(--on-surface)", paddingTop: 1 }}>{text}</span>
    </div>
  );
}

/** 순서 상관없는 짧은 bullet 한 줄 */
export function Item({ text }: { text: string }) {
  return (
    <div style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
      <span aria-hidden style={{ color: "var(--on-surface-variant)", flexShrink: 0, fontSize: 13.5, lineHeight: 1.75 }}>•</span>
      <span style={{ fontSize: 13.5, fontWeight: 400, color: "var(--on-surface)" }}>{text}</span>
    </div>
  );
}

/** Item 아래 한 단계 들여쓴 보충 설명 */
export function Indent({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ marginLeft: 18, fontSize: 13, color: "var(--on-surface-variant)" }}>{children}</div>
  );
}

/** 팁/주의 콜아웃 */
export function Note({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ marginTop: 4, padding: "10px 14px", borderRadius: 8,
      background: "var(--surface-container-low)", border: "1px solid var(--surface-container-high)",
      fontSize: 13, color: "var(--on-surface-variant)" }}>
      <strong style={{ color: "var(--on-surface)", marginRight: 6 }}>참고</strong>{children}
    </div>
  );
}

/**
 * 용어 정의형 항목 — 용어는 굵게 한 줄, 설명은 그 아래 가는 글씨로 분리.
 */
export function Def({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div style={{ marginBottom: 4 }}>
      <p style={{ margin: "0 0 2px", fontSize: 14, fontWeight: 700, color: "var(--on-surface)" }}>{term}</p>
      <p style={{ margin: 0, fontSize: 13, fontWeight: 400, color: "var(--on-surface-variant)", lineHeight: 1.7 }}>
        {children}
      </p>
    </div>
  );
}

"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { BookOpen, X } from "lucide-react";
import { Button } from "@/components/admin/ui";

// 모양은 src/app/admin/admin-ui.css 의 .adm-help* 클래스가 정한다. 이 파일은 구조와 열림/닫힘만 맡는다.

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
    <button type="button" onClick={onClick} title="도움말 보기" aria-label="도움말 보기" className="adm-help-trigger">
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

/** 도움말 팝업 — 화면 가운데에 뜨는 창. 제목(20) → 섹션(16 굵게) → 용어(14 굵게) → 설명(13 보통) 순으로 위계를 둠 */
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
    <div className="adm-help-backdrop" onClick={() => onOpenChange(false)}>
      <div className="adm-help" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="adm-help__head">
          <span className="adm-help__title"><BookOpen size={18} />{title}</span>
          <Button variant="ghost" icon aria-label="도움말 닫기" onClick={() => onOpenChange(false)}><X size={15} /></Button>
        </div>
        <div className="adm-help__body">{children}</div>
      </div>
    </div>
  );
}

// ── 매뉴얼 본문용 공통 서브컴포넌트 ──────────────────────────────
// 큰 섹션 제목 → 굵은 소제목(한 줄) → 가는 본문(그 아래) 순으로 위계를 나눠 읽기 쉽게 한다.

/** 매뉴얼의 한 단계/섹션. 번호 배지 + 굵은 제목, 아래 내용은 제목보다 안쪽으로 들여 씀. 섹션 사이는 가는 선으로 구분 */
export function Section({ title, n, children }: { title: string; n?: number; children: React.ReactNode }) {
  return (
    <section className="adm-help-section">
      <div className="adm-help-section__head">
        {n != null && <span className="adm-help-section__no">{n}</span>}
        <h3 className="adm-help-section__title">{title}</h3>
      </div>
      <div className={`adm-help-section__body${n != null ? " adm-help-section__body--numbered" : ""}`}>{children}</div>
    </section>
  );
}

/** 번호 매겨진 진행 단계 (1, 2, 3...) */
export function Step({ n, text }: { n: number; text: string }) {
  return (
    <div className="adm-step">
      <span className="adm-step__no">{n}</span>
      <span className="adm-step__text">{text}</span>
    </div>
  );
}

/** 순서 상관없는 짧은 bullet 한 줄 */
export function Item({ text }: { text: string }) {
  return (
    <div className="adm-item">
      <span aria-hidden className="adm-item__dot">•</span>
      <span className="adm-item__text">{text}</span>
    </div>
  );
}

/** Item 아래 한 단계 들여쓴 보충 설명 */
export function Indent({ children }: { children: React.ReactNode }) {
  return <div className="adm-indent">{children}</div>;
}

/** 팁/주의 콜아웃 */
export function Note({ children }: { children: React.ReactNode }) {
  return (
    <div className="adm-note">
      <strong>참고</strong>{children}
    </div>
  );
}

/** 용어 정의형 항목 — 용어는 굵게 한 줄, 설명은 그 아래 가는 글씨로 분리. */
export function Def({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div className="adm-def">
      <p className="adm-def__term">{term}</p>
      <p className="adm-def__body">{children}</p>
    </div>
  );
}

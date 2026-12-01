"use client";

// 설정 탭용 접이식 카드 — 접힌 상태에서도 현재 상태(summary)가 한 줄로 보이게 한다.
import { useState, type ReactNode } from "react";

export default function SettingsCard({
  title, summary, alert = false, dirty = false, defaultOpen = false, onToggle, children,
}: {
  title: string;
  summary?: ReactNode;
  dirty?: boolean;                 // 저장 안 한 변경이 있으면 제목 옆에 "변경됨" 표시 (접어 둬도 보이게)
  alert?: boolean;                 // true면 요약을 경고색으로 (예: Gmail 연동 안 됨)
  defaultOpen?: boolean;
  onToggle?: (open: boolean) => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div style={{ background: "var(--surface-container-lowest)", border: "1px solid var(--surface-container-highest)", borderRadius: 10, marginBottom: 12 }}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => { const next = !open; setOpen(next); onToggle?.(next); }}
        style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", padding: "14px 20px", background: "none", border: "none", cursor: "pointer", textAlign: "left", color: "var(--on-surface)" }}
      >
        <span aria-hidden style={{ display: "inline-block", width: 12, fontSize: 12, transform: open ? "rotate(90deg)" : "none", transition: "transform 0.15s" }}>▸</span>
        <span style={{ fontSize: 13, fontWeight: 700 }}>{title}</span>
        {dirty && (
          <span style={{ padding: "1px 7px", borderRadius: 4, fontSize: 11, fontWeight: 600, background: "var(--color-warning-bg)", color: "var(--color-warning-fg)" }}>변경됨</span>
        )}
        {summary && (
          <span style={{ marginLeft: "auto", fontSize: 12, fontWeight: alert ? 600 : 400, color: alert ? "var(--color-danger)" : "var(--on-surface-variant)" }}>
            {summary}
          </span>
        )}
      </button>
      {open && (
        <div style={{ padding: "4px 20px 20px", borderTop: "1px solid var(--surface-container-high)", paddingTop: 16 }}>
          {children}
        </div>
      )}
    </div>
  );
}

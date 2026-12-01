"use client";

// 설정 탭용 접이식 카드 — 접힌 상태에서도 현재 상태(summary)가 한 줄로 보이게 한다.
import { useState, type ReactNode } from "react";

export default function SettingsCard({
  title, summary, alert = false, defaultOpen = false, onToggle, children,
}: {
  title: string;
  summary?: ReactNode;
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

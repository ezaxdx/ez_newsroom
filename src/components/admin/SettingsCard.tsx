"use client";

// 설정 탭용 접이식 카드 — 접힌 상태에서도 현재 상태(summary)가 한 줄로 보이게 한다.
import { useState, type ReactNode } from "react";
import { Badge } from "@/components/admin/ui";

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
    <div className="adm-setting">
      <button
        type="button"
        aria-expanded={open}
        className="adm-setting__head"
        onClick={() => { const next = !open; setOpen(next); onToggle?.(next); }}
      >
        <span aria-hidden className="adm-setting__chev" style={{ transform: open ? "rotate(90deg)" : "none" }}>▸</span>
        <span className="adm-setting__title">{title}</span>
        {dirty && <Badge tone="warning">변경됨</Badge>}
        {summary && <span className={`adm-setting__summary${alert ? " adm-setting__summary--alert" : ""}`}>{summary}</span>}
      </button>
      {open && <div className="adm-setting__body">{children}</div>}
    </div>
  );
}

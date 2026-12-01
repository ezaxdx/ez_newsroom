"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/admin/ui";

// 섹션 제목 옆 ? 를 누르면 뜨는 작은 설명 창 — 모양은 src/app/admin/admin-ui.css 의 .adm-modal--info 등이 정한다.
export default function SectionInfoModal({ title, children, label }: { title: string; children: React.ReactNode; label?: string }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      {label ? (
        <button type="button" onClick={() => setOpen(true)} className="adm-textlink">{label}</button>
      ) : (
        <button type="button" onClick={() => setOpen(true)} title="설명 보기" aria-label="설명 보기" className="adm-help-trigger">?</button>
      )}

      {open && (
        <div className="adm-modal-backdrop" onClick={() => setOpen(false)}>
          <div className="adm-modal adm-modal--info" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
            <div className="adm-modal__head">
              <h2 className="adm-modal__title">{title}</h2>
              <Button variant="ghost" icon aria-label="닫기" onClick={() => setOpen(false)}><X size={16} /></Button>
            </div>
            <div className="adm-modal__body adm-modal__body--text">{children}</div>
          </div>
        </div>
      )}
    </>
  );
}

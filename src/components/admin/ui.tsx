"use client";

// 관리자 화면 공통 부품 — 모양은 src/app/admin/admin-ui.css 의 .adm-* 클래스가 정한다.
// 새 화면에서 버튼·칩·배지·스위치·메뉴·모달이 필요하면 인라인 style 로 만들지 말고 여기 것을 쓴다.

import { useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { MoreHorizontal, X } from "lucide-react";
import { cn } from "@/lib/utils";

/* ── 페이지 머리말 — 제목 + 한 줄 설명 + 제목 옆 ? 도움말(help 에 HelpTrigger 를 넘김) ── */
export function PageHeader({ title, desc, help, actions }: { title: string; desc?: ReactNode; help?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="adm-page-head adm-page-head--row">
      <div>
        <h1 className="adm-page-title">{title}{help}</h1>
        {desc && <p className="adm-page-desc">{desc}</p>}
      </div>
      {actions && <div className="adm-page-actions">{actions}</div>}
    </div>
  );
}

/* ── 상태 안내 줄 — 진행 중(info)·성공(success)·실패(danger)·주의(warning) ── */
export function Banner({ tone = "info", children, className }: { tone?: "info" | "success" | "danger" | "warning"; children: ReactNode; className?: string }) {
  return <div role="status" className={cn("adm-banner", `adm-banner--${tone}`, className)}>{children}</div>;
}

/* ── 섹션 머리말 — 제목 + 한 줄 설명 + 오른쪽 버튼(actions) ── */
export function SectionHeader({ title, desc, actions }: { title: string; desc?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="adm-sec-head">
      <div>
        <h2 className="adm-sec-head__title">{title}</h2>
        {desc && <p className="adm-sec-head__desc">{desc}</p>}
      </div>
      {actions && <div className="adm-sec-head__actions">{actions}</div>}
    </div>
  );
}

/* ── 요약 수치 줄 — 안에 라벨과 <b>값</b> 을 자유롭게. 예: <span>감사 완료 <b>1378</b>건</span> ── */
export function StatStrip({ children }: { children: ReactNode }) {
  return <div className="adm-stats">{children}</div>;
}

/* ── 안내 상자 — 기준·규칙처럼 길게 읽는 설명 ── */
export function Callout({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <div className="adm-callout">
      {title && <p className="adm-callout__title">{title}</p>}
      {children}
    </div>
  );
}

/* ── 버튼 ── */
export function Button({ variant = "secondary", size = "md", icon, className, type = "button", ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger" | "destructive";
  size?: "sm" | "md" | "lg";
  icon?: boolean;   // 글자 없이 아이콘만 있는 정사각 버튼
}) {
  return (
    <button
      type={type}
      className={cn("adm-btn", variant !== "secondary" && `adm-btn--${variant}`, size !== "md" && `adm-btn--${size}`, icon && "adm-btn--icon", className)}
      {...rest}
    />
  );
}

/* ── 필터 칩 — active 가 켜진 칩, count 는 건수 ── */
export function Chip({ active, count, children, className, ...rest }: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type"> & { active?: boolean; count?: number }) {
  return (
    <button type="button" aria-pressed={!!active} className={cn("adm-chip", className)} {...rest}>
      {children}
      {count != null && <span className="adm-chip__count">{count}</span>}
    </button>
  );
}

/* ── 구간 선택 — 조회 기간처럼 하나만 고르는 짧은 목록 ── */
export function Segmented<T extends string>({ value, options, onChange }: {
  value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void;
}) {
  return (
    <div className="adm-seg" role="group">
      {options.map(([key, label]) => (
        <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)}>{label}</button>
      ))}
    </div>
  );
}

/* ── 탭 — 화면 상단 밑줄형. badge 에는 건수 Badge 나 점 같은 표시를 넘긴다 ── */
export function Tabs<T extends string>({ value, onChange, items, className }: {
  value: T; onChange: (v: T) => void; items: readonly { key: T; label: ReactNode; badge?: ReactNode }[]; className?: string;
}) {
  return (
    <div className={cn("adm-tabs", className)} role="tablist">
      {items.map(({ key, label, badge }) => (
        <button key={key} type="button" role="tab" aria-selected={value === key} className="adm-tab" onClick={() => onChange(key)}>
          {label}{badge}
        </button>
      ))}
    </div>
  );
}

/* ── 배지 ── */
export function Badge({ tone = "neutral", children, className }: { tone?: "neutral" | "success" | "warning" | "danger" | "info"; children: ReactNode; className?: string }) {
  return <span className={cn("adm-badge", tone !== "neutral" && `adm-badge--${tone}`, className)}>{children}</span>;
}

/* ── 스위치 — 눌러서 바로 저장되는 켜기/끄기 ── */
export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (next: boolean) => void; label: string; disabled?: boolean }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} className="adm-switch" onClick={() => onChange(!checked)} />;
}

/* ── 입력칸 묶음 — 라벨 + 보조 설명 ── */
export function Field({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="adm-field">
      <span className="adm-field__label">{label}{hint && <> <span className="adm-field__hint">{hint}</span></>}</span>
      {children}
    </label>
  );
}

/* ── 행 끝의 ⋯ 메뉴 ── */
export type RowMenuItem = { label: string; onClick: () => void; danger?: boolean; disabled?: boolean; title?: string };
export function RowMenu({ items, label = "더보기", trigger, triggerVariant = "secondary" }: { items: RowMenuItem[]; label?: string; trigger?: ReactNode; triggerVariant?: "primary" | "secondary" }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="adm-menu-wrap">
      {trigger ? (
        <Button variant={triggerVariant} aria-expanded={open} onClick={() => setOpen((o) => !o)}>{trigger}</Button>
      ) : (
        <Button variant="ghost" icon aria-label={label} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <MoreHorizontal size={16} />
        </Button>
      )}
      {open && (
        <>
          <div className="adm-menu-backdrop" onClick={() => setOpen(false)} />
          <div className="adm-menu" role="menu">
            {items.map((it) => (
              <button key={it.label} type="button" role="menuitem" className={it.danger ? "adm-menu__danger" : undefined} disabled={it.disabled} title={it.title}
                onClick={() => { setOpen(false); it.onClick(); }}>
                {it.label}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/* ── 모달 — 제목 + 스크롤되는 본문 + 아래 고정 버튼줄. 오류 문구는 error 로 ── */
export function Modal({ title, onClose, footer, error, width, children }: {
  title: string; onClose: () => void; footer?: ReactNode; error?: string | null; width?: number; children: ReactNode;
}) {
  return (
    <div className="adm-modal-backdrop">
      <div className="adm-modal" role="dialog" aria-modal="true" aria-label={title} style={width ? { width } : undefined}>
        <div className="adm-modal__head">
          <h2 className="adm-modal__title">{title}</h2>
          <Button variant="ghost" icon aria-label="닫기" onClick={onClose}><X size={18} /></Button>
        </div>
        <div className="adm-modal__body">{children}</div>
        {(footer || error) && (
          <div className="adm-modal__foot">
            {error && <p className="adm-modal__error">{error}</p>}
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

/* ── 모달 안의 번호 붙은 섹션 ── */
export function ModalSection({ n, title, hint, children }: { n: number; title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="adm-section">
      <div className="adm-section__title">
        <span>{n}. {title}</span>
        {hint && <span className="adm-section__hint">{hint}</span>}
      </div>
      {children}
    </section>
  );
}

/* ── 빈 화면 — 제목(이 공간이 뭔지) + 한 줄 설명 + 선택적 버튼 ── */
export function EmptyState({ title, body, action }: { title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="adm-empty">
      <p className="adm-empty__title">{title}</p>
      {body && <p className="adm-empty__body">{body}</p>}
      {action && <div className="adm-empty__action">{action}</div>}
    </div>
  );
}

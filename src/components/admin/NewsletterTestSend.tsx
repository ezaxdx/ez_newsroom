"use client";

// 이번 호 만들기 아래 바 — 지금 미리보기를 최대 5명에게만 먼저 보내 보는 테스트 발송
import { useState } from "react";
import { Send, X } from "lucide-react";

const STORAGE_KEY = "newsletter-test-send-to";
const MAX = 5;
type Result = { email: string; status: "success" | "failed"; error: string | null };

const parse = (s: string) => [...new Set(s.split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean))];

export default function NewsletterTestSend({ html, subject, disabled }: { html: string | null; subject: string; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Result[] | null>(null);
  const [error, setError] = useState("");

  const list = parse(to);
  const reason = !html ? "미리보기를 먼저 만들어 주세요."
    : disabled ? "미리보기를 갱신하는 중이에요."
    : list.length > MAX ? `한 번에 ${MAX}명까지 보낼 수 있어요.`
    : "";
  const cannot = busy || !!reason || list.length === 0;

  async function send() {
    if (!html || cannot) return;
    setBusy(true); setError(""); setResults(null);
    try {
      const r = await fetch("/api/admin/newsletter/test-send", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to: list, html, subject }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? "테스트 발송에 실패했어요.");
      setResults(j.results ?? []);
      try { localStorage.setItem(STORAGE_KEY, list.join(", ")); } catch { /* 무시 */ }
    } catch (e) {
      setError(e instanceof Error ? e.message : "테스트 발송에 실패했어요.");
    } finally { setBusy(false); }
  }

  return (
    <div style={{ position: "relative" }}>
      <button type="button" aria-expanded={open}
        onClick={() => {
          if (!open && !to) { try { setTo(localStorage.getItem(STORAGE_KEY) ?? ""); } catch { /* 저장소를 못 써도 입력은 가능 */ } }
          setOpen((o) => !o); setResults(null); setError("");
        }}
        style={{ display: "flex", alignItems: "center", gap: 6, height: 34, padding: "0 14px", borderRadius: 6, fontSize: 13, fontWeight: 600, whiteSpace: "nowrap", cursor: "pointer",
          border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-lowest)", color: "var(--on-surface)" }}>
        <Send size={13} /> 테스트 발송
      </button>
      {open && (
        <div style={{ position: "absolute", bottom: "calc(100% + 8px)", right: 0, width: 440, maxWidth: "85vw", zIndex: 30, padding: 14, borderRadius: 10,
          background: "var(--surface-container-lowest)", border: "1px solid var(--surface-container-highest)",
          boxShadow: "0 8px 24px color-mix(in srgb, var(--on-surface) 12%, transparent)" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
            <p style={{ margin: 0, fontSize: 13, fontWeight: 600 }}>테스트 발송</p>
            <button type="button" aria-label="테스트 발송 닫기" onClick={() => setOpen(false)}
              style={{ display: "inline-flex", background: "none", border: "none", padding: 2, cursor: "pointer", color: "var(--on-surface-variant)" }}>
              <X size={16} />
            </button>
          </div>
          <p style={{ margin: "0 0 10px", fontSize: 12, color: "var(--on-surface-variant)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>지금 미리보기를 입력한 주소로만 보내요. 발송 이력에는 남지 않아요.</p>
          <textarea value={to} onChange={(e) => setTo(e.target.value)} rows={2}
            placeholder={`받을 이메일 주소 (여러 명은 쉼표나 줄바꿈으로 구분, 최대 ${MAX}명)`}
            style={{ width: "100%", boxSizing: "border-box", padding: "8px 10px", borderRadius: 6, fontSize: 13, lineHeight: 1.5, resize: "vertical",
              border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-low)", color: "var(--on-surface)", fontFamily: "inherit" }} />
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginTop: 8 }}>
            <span style={{ fontSize: 12, color: list.length > MAX ? "var(--color-danger-fg)" : "var(--on-surface-variant)" }}>{list.length}명</span>
            <button type="button" onClick={() => void send()} disabled={cannot}
              style={{ height: 32, padding: "0 14px", borderRadius: 6, border: "none", fontSize: 13, fontWeight: 600, background: "var(--primary)", color: "var(--color-on-fill)",
                cursor: cannot ? "not-allowed" : "pointer", opacity: cannot ? 0.4 : 1 }}>
              {busy ? "보내는 중…" : list.length > 1 ? `${list.length}명에게 보내기` : "보내기"}
            </button>
          </div>
          {reason && <p style={{ margin: "8px 0 0", fontSize: 12, color: "var(--on-surface-variant)" }}>{reason}</p>}
          {error && <p role="alert" style={{ margin: "8px 0 0", fontSize: 12, color: "var(--color-danger-fg)" }}>{error}</p>}
          {results && (
            <div role="status" style={{ marginTop: 8, fontSize: 12, lineHeight: 1.7 }}>
              {results.map((r) => (
                <div key={r.email} style={{ color: r.status === "success" ? "var(--color-success-fg)" : "var(--color-danger-fg)" }}>
                  {r.status === "success" ? "✓ 보냈어요" : "✕ 실패"} · {r.email}{r.error ? ` (${r.error})` : ""}
                </div>
              ))}
              {results.some((r) => r.status === "success") && <div style={{ color: "var(--on-surface-variant)" }}>메일함에서 확인해 주세요.</div>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

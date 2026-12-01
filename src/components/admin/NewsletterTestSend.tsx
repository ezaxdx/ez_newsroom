"use client";

// 이번 호 만들기 아래 바 — 지금 미리보기를 한 명에게만 먼저 보내 보는 테스트 발송
import { useState } from "react";
import { Send } from "lucide-react";

const STORAGE_KEY = "newsletter-test-send-to";

export default function NewsletterTestSend({ html, subject, disabled }: { html: string | null; subject: string; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const reason = !html ? "미리보기를 먼저 만들어 주세요." : disabled ? "미리보기를 갱신하는 중이에요." : "";

  async function send() {
    if (!html || busy || reason) return;
    setBusy(true); setMsg(null);
    try {
      const r = await fetch("/api/admin/newsletter/test-send", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to: to.trim(), html, subject }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? "테스트 발송에 실패했어요.");
      try { localStorage.setItem(STORAGE_KEY, to.trim()); } catch { /* 무시 */ }
      setMsg({ ok: true, text: `${to.trim()}로 보냈어요. 메일함에서 확인해 주세요.` });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "테스트 발송에 실패했어요." });
    } finally { setBusy(false); }
  }

  return (
    <div style={{ position: "relative" }}>
      <button type="button" aria-expanded={open}
        onClick={() => {
          if (!open && !to) { try { setTo(localStorage.getItem(STORAGE_KEY) ?? ""); } catch { /* 저장소를 못 써도 입력은 가능 */ } }
          setOpen((o) => !o); setMsg(null);
        }}
        style={{ display: "flex", alignItems: "center", gap: 6, height: 34, padding: "0 14px", borderRadius: 6, fontSize: 13, fontWeight: 600, whiteSpace: "nowrap", cursor: "pointer",
          border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-lowest)", color: "var(--on-surface)" }}>
        <Send size={13} /> 테스트 발송
      </button>
      {open && (
        <div style={{ position: "absolute", bottom: "calc(100% + 8px)", right: 0, width: 340, maxWidth: "85vw", zIndex: 30, padding: 14, borderRadius: 10,
          background: "var(--surface-container-lowest)", border: "1px solid var(--surface-container-highest)",
          boxShadow: "0 8px 24px color-mix(in srgb, var(--on-surface) 12%, transparent)" }}>
          <p style={{ margin: "0 0 4px", fontSize: 13, fontWeight: 600 }}>테스트 발송</p>
          <p style={{ margin: "0 0 10px", fontSize: 12, color: "var(--on-surface-variant)" }}>지금 미리보기를 이 주소로만 보내요. 발송 이력에는 남지 않아요.</p>
          <div style={{ display: "flex", gap: 6 }}>
            <input type="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder="받을 이메일 주소"
              onKeyDown={(e) => { if (e.key === "Enter") void send(); }}
              style={{ flex: 1, minWidth: 0, height: 32, padding: "0 10px", borderRadius: 6, fontSize: 13, border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-low)", color: "var(--on-surface)" }} />
            <button type="button" onClick={() => void send()} disabled={busy || !!reason || !to.trim()}
              style={{ height: 32, padding: "0 14px", borderRadius: 6, border: "none", fontSize: 13, fontWeight: 600, background: "var(--primary)", color: "var(--color-on-fill)",
                cursor: busy || reason || !to.trim() ? "not-allowed" : "pointer", opacity: busy || reason || !to.trim() ? 0.4 : 1 }}>
              {busy ? "보내는 중…" : "보내기"}
            </button>
          </div>
          {reason && <p style={{ margin: "8px 0 0", fontSize: 12, color: "var(--on-surface-variant)" }}>{reason}</p>}
          {msg && <p role="status" style={{ margin: "8px 0 0", fontSize: 12, color: msg.ok ? "var(--color-success-fg)" : "var(--color-danger-fg)" }}>{msg.text}</p>}
        </div>
      )}
    </div>
  );
}

"use client";

// 설정 탭 — 인사말 박스 아래에 붙는 발신 안내 문구 (예: "* EZ LETTER는 AXDX팀에서 발송되었습니다.")
import { useEffect, useState } from "react";
import SettingsCard from "@/components/admin/SettingsCard";

export default function SenderNoteCard() {
  const [text, setText] = useState("");
  const [saved, setSaved] = useState("");        // 저장된 값(없으면 "")
  const [defaultText, setDefaultText] = useState("");
  const [supported, setSupported] = useState(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const r = await fetch("/api/admin/newsletter/sender-note");
        const j = await r.json();
        if (!alive) return;
        setDefaultText(j.default ?? "");
        setSupported(j.supported !== false);
        setSaved(j.note ?? "");
        setText(j.note ?? j.default ?? "");
      } catch { if (alive) setMsg("불러오지 못했어요"); }
      if (alive) setLoading(false);
    })();
    return () => { alive = false; };
  }, []);

  async function save(next: string | null) {
    setSaving(true); setMsg("");
    try {
      const r = await fetch("/api/admin/newsletter/sender-note", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ note: next }) });
      const j = await r.json();
      if (!r.ok) setMsg(j.error ?? "저장하지 못했어요");
      else { setSaved(j.note ?? ""); setText(j.note ?? defaultText); setMsg(next ? "저장했어요. 다음 미리보기부터 반영돼요." : "기본 문구로 되돌렸어요."); }
    } catch { setMsg("저장 중 오류가 났어요"); }
    setSaving(false);
  }

  const current = saved || defaultText;
  const dirty = text.trim() !== current.trim();
  const btn: React.CSSProperties = { height: 28, padding: "0 12px", borderRadius: 6, fontSize: 12, border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-lowest)", color: "var(--on-surface)" };

  return (
    <SettingsCard title="인사말 아래 안내 문구" summary={loading ? "불러오는 중…" : current}>
      <p style={{ margin: "0 0 10px", fontSize: 12, color: "var(--on-surface-variant)", lineHeight: 1.6 }}>
        메일의 인사말 박스 맨 아래에 작게 붙는 한 줄이에요. 담당 팀이 바뀌면 여기서 고치면 돼요. 비워서 저장하면 기본 문구로 돌아가요.
      </p>
      {!supported && (
        <p style={{ margin: "0 0 10px", fontSize: 12, padding: "8px 10px", borderRadius: 6, background: "var(--color-warning-bg)", color: "var(--color-warning-fg)" }}>
          DB 마이그레이션 전이라 저장할 수 없어요. <code>supabase/migrations/20261201100000_add_sender_note.sql</code>을 먼저 실행해 주세요.
        </p>
      )}
      <input
        type="text" value={text} onChange={(e) => setText(e.target.value)} disabled={loading} maxLength={200}
        style={{ width: "100%", boxSizing: "border-box", height: 34, padding: "0 10px", borderRadius: 6, fontSize: 13, border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-low)", color: "var(--on-surface)" }}
      />
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
        <span style={{ fontSize: 12, color: "var(--on-surface-variant)" }}>{msg || (saved ? "직접 고친 문구를 쓰는 중이에요" : "기본 문구를 쓰는 중이에요")}</span>
        <span style={{ display: "inline-flex", gap: 6 }}>
          <button type="button" disabled={saving || !saved} onClick={() => void save(null)}
            style={{ ...btn, cursor: saving || !saved ? "not-allowed" : "pointer", opacity: saving || !saved ? 0.5 : 1 }}>기본값으로 되돌리기</button>
          <button type="button" disabled={saving || !dirty} onClick={() => void save(text)}
            style={{ ...btn, border: "none", fontWeight: 600, background: "var(--primary)", color: "var(--color-on-fill)", cursor: saving || !dirty ? "not-allowed" : "pointer", opacity: saving || !dirty ? 0.5 : 1 }}>
            {saving ? "저장 중…" : "저장"}
          </button>
        </span>
      </div>
    </SettingsCard>
  );
}

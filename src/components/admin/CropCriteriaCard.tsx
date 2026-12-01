"use client";

// 설정 탭 — 이미지 자르기 기준(AI에게 주는 문장). 응답 형식은 코드에 고정돼 있고 문장만 바꿀 수 있다.
import { useEffect, useState } from "react";

export default function CropCriteriaCard({ embedded = false }: { embedded?: boolean }) {
  const [text, setText] = useState("");
  const [saved, setSaved] = useState("");
  const [defaultText, setDefaultText] = useState("");
  const [supported, setSupported] = useState(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const r = await fetch("/api/admin/event-image/settings");
        const j = await r.json();
        if (!alive) return;
        setDefaultText(j.default ?? "");
        setSupported(j.supported !== false);
        const cur = j.prompt ?? j.default ?? "";
        setText(cur); setSaved(j.prompt ?? "");
      } catch { if (alive) setMsg("불러오지 못했어요"); }
      if (alive) setLoading(false);
    })();
    return () => { alive = false; };
  }, []);

  async function save(next: string | null) {
    setSaving(true); setMsg("");
    try {
      const r = await fetch("/api/admin/event-image/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prompt: next }) });
      const j = await r.json();
      if (!r.ok) { setMsg(j.error ?? "저장하지 못했어요"); }
      else { setSaved(j.prompt ?? ""); setText(j.prompt ?? defaultText); setMsg(next ? "저장했어요. 다음에 고르는 이미지부터 적용돼요." : "기본 기준으로 되돌렸어요."); }
    } catch { setMsg("저장 중 오류가 났어요"); }
    setSaving(false);
  }

  const dirty = text.trim() !== (saved || defaultText).trim();
  return (
    <div style={embedded ? undefined : { border: "1px solid var(--surface-container-highest)", borderRadius: 8, padding: 14, marginTop: 12, background: "var(--surface-container-lowest)" }}>
      <p style={{ margin: "0 0 4px", fontSize: 13, fontWeight: 700 }}>이미지 자르기 기준 <span style={{ fontWeight: 400, color: "var(--on-surface-variant)" }}>(AI)</span></p>
      <p style={{ margin: "0 0 10px", fontSize: 12, color: "var(--on-surface-variant)", lineHeight: 1.6 }}>
        세로 포스터 등을 카드 모양으로 자를 때 AI가 따르는 기준이에요. 문장만 고치면 되고, 응답 형식은 시스템이 알아서 붙여요.
        저장하면 <b>다음에 고르는 이미지부터</b> 적용되고 이미 저장된 위치는 바뀌지 않아요. 직접 옮기신 사례는 참고로 함께 전달돼요.
      </p>
      {!supported && (
        <p style={{ margin: "0 0 10px", fontSize: 12, padding: "8px 10px", borderRadius: 6, background: "var(--color-warning-bg)", color: "var(--color-warning-fg)" }}>
          DB 마이그레이션 전이라 저장할 수 없어요. <code>supabase/migrations/20261130090000_add_event_image_crop.sql</code>을 먼저 실행해 주세요.
        </p>
      )}
      <textarea
        value={text} onChange={(e) => setText(e.target.value)} disabled={loading} rows={5} maxLength={2000}
        style={{ width: "100%", boxSizing: "border-box", padding: 10, borderRadius: 6, fontSize: 12.5, lineHeight: 1.7, border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-lowest)", color: "var(--on-surface)", resize: "vertical", fontFamily: "inherit" }}
      />
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
        <span style={{ fontSize: 12, color: "var(--on-surface-variant)" }}>{msg || (saved ? "직접 수정한 기준을 쓰는 중이에요" : "기본 기준을 쓰는 중이에요")}</span>
        <span style={{ display: "inline-flex", gap: 6 }}>
          <button type="button" disabled={saving || !saved} onClick={() => void save(null)}
            style={{ height: 28, padding: "0 12px", borderRadius: 6, fontSize: 12, border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-lowest)", color: "var(--on-surface)", cursor: saving || !saved ? "not-allowed" : "pointer" }}>
            기본값으로 되돌리기
          </button>
          <button type="button" disabled={saving || !dirty || !text.trim()} onClick={() => void save(text)}
            style={{ height: 28, padding: "0 14px", borderRadius: 6, fontSize: 12, fontWeight: 600, border: "none", background: "var(--primary)", color: "var(--color-on-fill)", cursor: saving || !dirty ? "not-allowed" : "pointer", opacity: saving || !dirty ? 0.5 : 1 }}>
            {saving ? "저장 중…" : "저장"}
          </button>
        </span>
      </div>
    </div>
  );
}

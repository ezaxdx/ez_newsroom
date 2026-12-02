"use client";

// 설정 탭 — 인사말 박스 아래에 붙는 발신 안내 문구 (예: "* EZ LETTER는 AXDX팀에서 발송되었습니다.")
import { useEffect, useState } from "react";
import { Button, Switch } from "@/components/admin/ui";
import SettingsCard from "@/components/admin/SettingsCard";

export default function SenderNoteCard() {
  const [text, setText] = useState("");
  const [saved, setSaved] = useState("");        // 저장된 값(없으면 "")
  const [enabled, setEnabled] = useState(true);
  const [defaultText, setDefaultText] = useState("");
  const [supported, setSupported] = useState(true);
  const [toggleSupported, setToggleSupported] = useState(true);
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
        setToggleSupported(j.toggleSupported !== false);
        setEnabled(j.enabled !== false);
        setSaved(j.note ?? "");
        setText(j.note ?? j.default ?? "");
      } catch { if (alive) setMsg("불러오지 못했어요"); }
      if (alive) setLoading(false);
    })();
    return () => { alive = false; };
  }, []);

  async function put(body: { note?: string | null; enabled?: boolean }, onOk: (j: { note?: string | null; sender_note?: string | null }) => void) {
    setSaving(true); setMsg("");
    try {
      const r = await fetch("/api/admin/newsletter/sender-note", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const j = await r.json();
      if (!r.ok) setMsg(j.error ?? "저장하지 못했어요");
      else onOk(j);
    } catch { setMsg("저장 중 오류가 났어요"); }
    setSaving(false);
  }

  const saveNote = (next: string | null) => put({ note: next }, (j) => {
    const v = (j.sender_note ?? null) as string | null;
    setSaved(v ?? ""); setText(v ?? defaultText);
    setMsg(next ? "저장했어요. 다음 미리보기부터 반영돼요." : "기본 문구로 되돌렸어요.");
  });
  const toggle = () => {
    const next = !enabled;
    void put({ enabled: next }, () => { setEnabled(next); setMsg(next ? "메일에 표시해요. 다음 미리보기부터 반영돼요." : "메일에서 빼요. 다음 미리보기부터 반영돼요."); });
  };

  const current = saved || defaultText;
  const dirty = text.trim() !== current.trim();

  return (
    <SettingsCard title="인사말 아래 안내 문구" summary={loading ? "불러오는 중…" : enabled ? current : "꺼짐 — 메일에 표시하지 않아요"}>
      {(!supported || !toggleSupported) && (
        <p style={{ margin: "0 0 10px", fontSize: "var(--adm-fs-sm)", padding: "8px 10px", borderRadius: 6, background: "var(--color-warning-bg)", color: "var(--color-warning-fg)" }}>
          DB 마이그레이션 전이라 {supported ? "켜기/끄기를" : "저장을"} 쓸 수 없어요. <code>supabase/migrations/20261201110000_sender_note_columns.sql</code>을 먼저 실행해 주세요.
        </p>
      )}
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <input type="text" value={text} onChange={(e) => setText(e.target.value)} disabled={loading || !supported} maxLength={200} className="adm-input" style={{ flex: 1, minWidth: 0, opacity: enabled ? 1 : 0.6 }} />
        <Button size="sm" disabled={saving || !saved} onClick={() => void saveNote(null)} style={{ flexShrink: 0 }}>기본값으로 되돌리기</Button>
        <Button size="sm" variant="primary" disabled={saving || !dirty || !supported} onClick={() => void saveNote(text)} style={{ flexShrink: 0 }}>
          {saving ? "저장 중…" : "저장"}
        </Button>
      </div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginTop: 8 }}>
        <span style={{ fontSize: "var(--adm-fs-sm)", color: "var(--on-surface-variant)" }}>{msg || (saved ? "직접 고친 문구를 쓰는 중이에요" : "기본 문구를 쓰는 중이에요")}</span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
          <Switch checked={enabled} label="안내 문구 켜기/끄기" disabled={saving || loading || !toggleSupported} onChange={() => toggle()} />
          <span style={{ fontSize: "var(--adm-fs-base)", fontWeight: 600 }}>{enabled ? "노출 중" : "꺼짐"}</span>
        </span>
      </div>
      <p style={{ margin: "4px 0 0", fontSize: "var(--adm-fs-sm)", color: "var(--on-surface-variant)", lineHeight: 1.6 }}>
        메일의 인사말 박스 맨 아래에 작게 붙는 한 줄이에요. 비워서 저장하면 기본 문구로 돌아가요.
      </p>
    </SettingsCard>
  );
}

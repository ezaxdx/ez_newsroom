"use client";
import { useEffect, useRef, useState } from "react";
import { CalendarClock, X } from "lucide-react";

type Schedule = {
  id: string; scheduled_at: string; status: string; cursor: number; cancel_requested: boolean; error: string | null;
  newsletter_issues: { vol_number: number; target_count: number; total_sent: number; total_failed: number };
};

const BATCH = 25; // 서버가 한 번에 보내는 인원 (약 1분 간격)
const ACTIVE = ["scheduled", "running", "attention"];
const KST_MS = 9 * 3600000;
const pad = (n: number) => String(n).padStart(2, "0");
const TIMES = Array.from({ length: 48 }, (_, i) => `${pad(Math.floor(i / 2))}:${i % 2 ? "30" : "00"}`);

function kstParts(d: Date) {
  const k = new Date(d.getTime() + KST_MS);
  return { date: k.toISOString().slice(0, 10), h: k.getUTCHours(), m: k.getUTCMinutes(), dow: k.getUTCDay() };
}
function addDays(date: string, n: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const timeLabel = (hhmm: string) => { const h = Number(hhmm.slice(0, 2)); return `${h < 12 ? "오전" : "오후"} ${h % 12 === 0 ? 12 : h % 12}:${hhmm.slice(3)}`; };

const STATUS: Record<string, { label: string; bg: string; fg: string }> = {
  scheduled: { label: "예약 대기", bg: "var(--color-info-bg)", fg: "var(--color-info-fg)" },
  running: { label: "발송 중", bg: "var(--color-info-bg)", fg: "var(--color-info-fg)" },
  attention: { label: "확인 필요", bg: "var(--color-warning-bg)", fg: "var(--color-warning-fg)" },
  completed: { label: "발송 완료", bg: "var(--color-success-bg)", fg: "var(--color-success-fg)" },
  cancelled: { label: "취소·중지", bg: "var(--surface-container-highest)", fg: "var(--on-surface-variant)" },
};

const btn: React.CSSProperties = {
  height: 28, padding: "0 12px", borderRadius: 6, fontSize: 12, cursor: "pointer", whiteSpace: "nowrap",
  border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-lowest)", color: "var(--on-surface)",
};

export default function NewsletterSchedule({ html, vol, subject, editorial, featured, disabled, recipientCount, onOpenHistory }: {
  html: string | null; vol?: number; subject: string; editorial: string; featured?: string[]; disabled: boolean;
  recipientCount?: number; onOpenHistory?: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [date, setDate] = useState("");
  const [time, setTime] = useState("10:30");
  const [jobs, setJobs] = useState<Schedule[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [nowMs, setNowMs] = useState(0); // 렌더 중에 Date.now()를 부르지 않도록, 10초마다 조회할 때 같이 갱신

  useEffect(() => {
    // 기본값: 오늘 10:30 (이미 지났으면 내일 10:30)
    const now = kstParts(new Date());
    const initialDate = now.h > 10 || (now.h === 10 && now.m >= 29) ? addDays(now.date, 1) : now.date;
    let alive = true;
    const load = async () => {
      try {
        const r = await fetch("/api/admin/newsletter/schedule");
        const j = await r.json();
        if (!r.ok) throw new Error(j.error);
        if (alive) { setJobs(j.data ?? []); setDate((previous) => previous || initialDate); setNowMs(Date.now()); }
      } catch (e) { if (alive) setError(e instanceof Error ? e.message : "예약 조회 실패"); }
    };
    void load();
    const timer = setInterval(load, 10000);
    return () => { alive = false; clearInterval(timer); };
  }, []);

  const at = date && time ? `${date}T${time}` : "";
  const startMs = at ? Date.parse(`${at}:00+09:00`) : NaN;
  const isPast = nowMs > 0 && Number.isFinite(startMs) && startMs <= nowMs;
  const active = jobs.some((j) => ACTIVE.includes(j.status));
  const activeJobs = jobs.filter((j) => ACTIVE.includes(j.status));
  const doneJobs = jobs.filter((j) => !ACTIVE.includes(j.status));

  const blockReason = !html || !vol ? "미리보기를 먼저 만들어 주세요."
    : disabled ? "지금은 예약할 수 없어요. 발송 중이거나 미리보기를 갱신하는 중이에요."
    : active ? "이미 진행 중인 예약이 있어요. 끝나거나 취소한 뒤 새로 예약해 주세요."
    : isPast ? "지난 시각은 고를 수 없어요."
    : "";

  const quick = (() => {
    const now = kstParts(new Date());
    const toMonday = ((8 - now.dow) % 7) || 7;
    return [
      { label: "내일 10:30", date: addDays(now.date, 1) },
      { label: "모레 10:30", date: addDays(now.date, 2) },
      { label: "다음 월요일 10:30", date: addDays(now.date, toMonday) },
    ];
  })();

  async function act(id?: string) {
    if (!id && (blockReason || !html || !vol || !at)) return;
    if (!window.confirm(id
      ? "예약을 취소하거나 남은 발송을 중지할까요? 이미 전송 중인 최대 5명과 발송 완료 메일은 회수되지 않습니다."
      : `${at.replace("T", " ")} (한국시간)부터 ${BATCH}명씩 자동 발송합니다. 현재 미리보기·제목·수신 대상을 확정할까요?`)) return;
    setBusy(true); setError("");
    try {
      const r = await fetch("/api/admin/newsletter/schedule", {
        method: id ? "DELETE" : "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(id ? { id } : { at: new Date(`${at}:00+09:00`).toISOString(), html, vol, subject, editorial, featured }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      const refreshed = await fetch("/api/admin/newsletter/schedule");
      const data = await refreshed.json();
      if (!refreshed.ok) throw new Error(data.error);
      setJobs(data.data ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "예약 처리 실패");
    } finally { setBusy(false); }
  }

  const row = (j: Schedule, dim: boolean) => {
    const st = STATUS[j.status] ?? STATUS.cancelled;
    const label = j.status === "scheduled" && j.cursor > 0 ? "다음 회차 대기" : st.label;
    const iss = j.newsletter_issues;
    const canStop = ACTIVE.includes(j.status);
    const stopped = j.cancel_requested && j.status === "running";
    return (
      <div key={j.id} style={{ border: "1px solid var(--surface-container-highest)", borderRadius: 8, padding: "9px 12px", marginBottom: 6, opacity: dim ? 0.7 : 1 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", fontSize: 13 }}>
          <b>Vol.{iss.vol_number}</b>
          <span style={{ padding: "1px 8px", borderRadius: 4, fontSize: 11, fontWeight: 600, background: st.bg, color: st.fg }}>{label}</span>
          <span style={{ color: "var(--on-surface-variant)", fontSize: 12 }}>
            {new Date(j.scheduled_at).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })}
            {" · "}{j.status === "scheduled" && j.cursor === 0 ? `${iss.target_count.toLocaleString()}명` : `성공 ${iss.total_sent.toLocaleString()} / 대상 ${iss.target_count.toLocaleString()}명${iss.total_failed > 0 ? ` · 실패 ${iss.total_failed.toLocaleString()}` : ""}`}
          </span>
          {canStop && (
            <button type="button" disabled={busy || stopped} onClick={() => void act(j.id)} style={{ ...btn, marginLeft: "auto", height: 26, opacity: busy || stopped ? 0.4 : 1, cursor: busy || stopped ? "not-allowed" : "pointer" }}>
              {stopped ? "중지 요청됨" : j.status === "running" ? "남은 발송 중지" : "예약 취소"}
            </button>
          )}
        </div>
        {j.error && <p style={{ margin: "6px 0 0", fontSize: 12, color: "var(--color-danger-fg)" }}>{j.error}</p>}
      </div>
    );
  };

  return <>
    <button type="button" onClick={() => dialogRef.current?.showModal()} aria-haspopup="dialog"
      style={{ display: "flex", alignItems: "center", gap: 6, padding: "8px 18px", borderRadius: 6,
        border: "1px solid var(--primary)", background: "transparent", color: "var(--primary)",
        fontWeight: 600, fontSize: 14, cursor: "pointer", whiteSpace: "nowrap" }}>
      <CalendarClock size={14} /> 예약 발송{active ? " · 진행 중" : ""}
    </button>
    <dialog ref={dialogRef} aria-labelledby="newsletter-schedule-title" className="backdrop:bg-black/40"
      style={{ margin: "auto", width: "min(560px, calc(100vw - 32px))", maxHeight: "85dvh", overflowY: "auto",
        padding: "18px 20px", border: "1px solid var(--surface-container-highest)", borderRadius: 12,
        background: "var(--surface-container-lowest)", color: "var(--on-surface)" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14 }}>
        <style>{`
          .sched-tip { position: relative; display: inline-flex; }
          .sched-tip-body { display: none; position: absolute; left: 0; top: calc(100% + 8px); width: 320px; max-width: calc(100vw - 80px); z-index: 30; padding: 10px 12px; border-radius: 8px; font-size: 12px; line-height: 1.8; font-weight: 400; background: var(--surface-container-lowest); color: var(--on-surface); border: 1px solid var(--surface-container-highest); box-shadow: 0 8px 24px color-mix(in srgb, var(--on-surface) 12%, transparent); }
          .sched-tip:hover .sched-tip-body, .sched-tip:focus-within .sched-tip-body { display: block; }
        `}</style>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <h3 id="newsletter-schedule-title" style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>예약 발송</h3>
          <span className="sched-tip" tabIndex={0} aria-label="예약 발송 안내">
            <span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 20, height: 20, borderRadius: "50%", fontSize: 11, fontWeight: 700, lineHeight: 1, cursor: "help",
              background: "var(--surface-container-high)", color: "var(--on-surface-variant)", border: "1px solid var(--surface-container-highest)" }}>?</span>
            <span className="sched-tip-body" role="tooltip">
              * 1분 간격으로 {BATCH}명씩 끊어서 발송해요.<br />
              * 창을 닫아도 진행돼요.<br />
              * 예약 후 편집은 반영되지 않으니, 바꾸려면 취소하고 다시 예약해 주세요.
            </span>
          </span>
        </div>
        <button type="button" aria-label="예약 발송 닫기" onClick={() => dialogRef.current?.close()} style={{ cursor: "pointer", background: "none", border: "none", padding: 4, color: "var(--on-surface-variant)" }}><X size={18} /></button>
      </div>

      <div style={{ background: "var(--surface-container-low)", borderRadius: 8, padding: "10px 12px", marginBottom: 14, fontSize: 13, lineHeight: 1.7 }}>
        <div><span style={{ color: "var(--on-surface-variant)" }}>호</span> &nbsp; {vol ? `Vol.${vol}` : "—"}</div>
        <div><span style={{ color: "var(--on-surface-variant)" }}>제목</span> &nbsp; {subject || "—"}</div>
        <div>
          <span style={{ color: "var(--on-surface-variant)" }}>수신자</span> &nbsp; {recipientCount !== undefined ? `${recipientCount.toLocaleString()}명` : "—"}
          <span style={{ color: "var(--on-surface-variant)" }}> · 지금 미리보기 기준으로 확정돼요</span>
        </div>
      </div>

      <p style={{ margin: "0 0 6px", fontSize: 12, color: "var(--on-surface-variant)" }}>발송 시각 (한국시간)</p>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 8 }}>
        <input aria-label="예약 발송 날짜" type="date" value={date} onChange={(e) => setDate(e.target.value)}
          style={{ height: 34, padding: "0 10px", borderRadius: 6, fontSize: 13, border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-lowest)", color: "var(--on-surface)" }} />
        <select aria-label="예약 발송 시각" value={time} onChange={(e) => setTime(e.target.value)}
          style={{ height: 34, padding: "0 10px", borderRadius: 6, fontSize: 13, border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-lowest)", color: "var(--on-surface)" }}>
          {TIMES.map((t) => <option key={t} value={t}>{timeLabel(t)}</option>)}
        </select>
      </div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
        {quick.map((q) => (
          <button key={q.label} type="button" onClick={() => { setDate(q.date); setTime("10:30"); }}
            style={{ padding: "3px 11px", borderRadius: 20, fontSize: 12, cursor: "pointer", border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-lowest)", color: "var(--on-surface)" }}>
            {q.label}
          </button>
        ))}
      </div>
      <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 10, marginTop: 14, marginBottom: 14 }}>
        {blockReason && <span style={{ fontSize: 12, color: "var(--on-surface-variant)" }}>{blockReason}</span>}
        <button type="button" disabled={busy || !!blockReason} onClick={() => void act()}
          style={{ height: 34, padding: "0 18px", borderRadius: 6, border: "none", fontSize: 13, fontWeight: 600, background: "var(--primary)", color: "var(--color-on-fill)",
            cursor: busy || blockReason ? "not-allowed" : "pointer", opacity: busy || blockReason ? 0.4 : 1 }}>
          예약 확정
        </button>
      </div>
      {error && <p role="alert" style={{ margin: "0 0 12px", fontSize: 12, color: "var(--color-danger-fg)" }}>{error}</p>}


      <div style={{ borderTop: "1px solid var(--surface-container-high)", paddingTop: 12 }}>
        <p style={{ margin: "0 0 8px", fontSize: 12, fontWeight: 600 }}>예약 현황</p>
        {jobs.length === 0 && <p style={{ margin: 0, fontSize: 12, color: "var(--on-surface-variant)" }}>아직 예약이 없어요.</p>}
        {activeJobs.map((j) => row(j, false))}
        {doneJobs.map((j) => row(j, true))}
        {onOpenHistory && (
          <button type="button" onClick={() => { dialogRef.current?.close(); onOpenHistory(); }}
            style={{ marginTop: 6, background: "none", border: "none", padding: 0, fontSize: 12, cursor: "pointer", color: "var(--on-surface-variant)", textDecoration: "underline" }}>
            지난 예약은 이력 탭에서 볼 수 있어요
          </button>
        )}
      </div>
    </dialog>
  </>;
}

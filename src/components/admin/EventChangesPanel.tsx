"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge, Button, Callout, EmptyState, Tabs } from "@/components/admin/ui";

// 행사 수집 변경 내역 — 수집이 끝나면 관리자가 확인할 것만 모아서 보여주는 검토 대기열
// (일정 변경 의심 · 동일 행사 의심 · 동시개최 묶음 · 값 변경 · 소스에서 사라짐 · 신규) + 자동 제외 내역 + 처리 이력(되돌리기)

type EventLite = {
  id: string; event_name: string; venue: string; start_date: string; end_date: string | null;
  organizer: string | null; website: string | null; is_published: boolean; source: string | null;
};
type Kind = "new" | "date_suspect" | "duplicate_suspect" | "concurrent" | "field_change" | "missing";
type Change = {
  id: string; created_at: string; resolved_at: string | null; kind: Kind;
  status: string; resolution: string | null; event_id: string | null; source: string | null;
  payload: Record<string, unknown>; event: EventLite | null;
};
type Candidate = {
  event_name: string; start_date: string; end_date: string | null; venue: string; organizer: string | null; source: string;
  [k: string]: unknown;
};
type DroppedItem = { name: string; date: string; reason: string; source: string; c?: Candidate };
type ScrapeLogLite = { id: string; created_at: string; source?: string | null; dropped?: DroppedItem[] | null };
type Tab = Kind | "dropped" | "history";

const SOURCE_LABEL: Record<string, string> = { akei: "AKEI", keoa: "KEOA", showala: "쇼알라", manual: "수동", auto: "자동" };
const FIELD_LABEL: Record<string, string> = { end_date: "종료일", organizer: "주최", website: "홈페이지" };
const TAB_LABEL: Record<Tab, string> = {
  date_suspect: "일정 변경 의심", duplicate_suspect: "동일 행사 의심", concurrent: "동시개최 묶음",
  field_change: "값 변경", missing: "소스에서 사라짐", new: "신규", dropped: "자동 제외 내역", history: "처리 내역",
};
const TAB_ORDER: Tab[] = ["date_suspect", "duplicate_suspect", "concurrent", "field_change", "missing", "new", "dropped", "history"];
const PENDING_KINDS: Kind[] = ["date_suspect", "duplicate_suspect", "concurrent", "field_change", "missing", "new"];

const fmtRange = (s?: string | null, e?: string | null) => (s ? `${s.slice(2).replace(/-/g, ".")}${e && e !== s ? ` ~ ${e.slice(2).replace(/-/g, ".")}` : ""}` : "-");
const fmtDay = (iso?: string) => (iso ? new Date(iso).toLocaleDateString("ko-KR", { month: "numeric", day: "numeric" }) : "-");

export default function EventChangesPanel({ onPatch, onAdd, onCount, refreshKey = 0 }: {
  onPatch: (id: string, fields: Record<string, unknown>) => void;
  onAdd: (row: Record<string, unknown>) => void;
  onCount?: (pending: number) => void;
  refreshKey?: number;
}) {
  const [pending, setPending] = useState<Change[]>([]);
  const [history, setHistory] = useState<Change[]>([]);
  const [dropped, setDropped] = useState<(DroppedItem & { key: string })[] | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>("new");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [parentPick, setParentPick] = useState<Record<string, string>>({});   // 동시개최 묶음별로 고른 대표 행사
  const [allowed, setAllowed] = useState<Set<string>>(new Set());
  const [sel, setSel] = useState<Set<string>>(new Set());   // 일괄 처리용 체크된 항목

  const apply = useCallback((json: { pending?: Change[]; history?: Change[]; unavailable?: boolean }, first: boolean) => {
    const p = json.pending ?? [];
    setPending(p);
    setHistory(json.history ?? []);
    setUnavailable(!!json.unavailable);
    setLoaded(true);
    onCount?.(p.length);
    if (first && p.length > 0) {
      // 처리가 필요한 항목이 있는 탭부터 보여줌 (신규는 확인만 하면 되므로 뒤로)
      setTab(PENDING_KINDS.find((k) => p.some((x) => x.kind === k)) ?? "new");
      setOpen(true);
    }
  }, [onCount]);

  const load = useCallback(async () => {
    try { apply(await (await fetch("/api/admin/event-changes")).json(), false); } catch { /* 무시 */ }
  }, [apply]);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const json = await (await fetch("/api/admin/event-changes")).json();
        if (alive) apply(json, true);
      } catch { if (alive) setLoaded(true); }
    })();
    return () => { alive = false; };
  }, [apply]);

  // 수집이 끝나 새로 불러와야 할 때 (부모가 refreshKey 를 올림)
  useEffect(() => {
    if (refreshKey === 0) return;
    let alive = true;
    (async () => {
      try {
        const json = await (await fetch("/api/admin/event-changes")).json();
        if (alive) { apply(json, false); setDropped(null); }
      } catch { /* 무시 */ }
    })();
    return () => { alive = false; };
  }, [refreshKey, apply]);

  // 자동 제외 내역은 용량이 커서 탭을 열 때 한 번만 불러옴 — 소스별 가장 최근 기록 기준
  useEffect(() => {
    if (tab !== "dropped" || dropped !== null) return;
    let alive = true;
    (async () => {
      try {
        const { data } = (await (await fetch("/api/admin/scrape-logs?dropped=1")).json()) as { data?: ScrapeLogLite[] };
        const seen = new Set<string>(); const out: (DroppedItem & { key: string })[] = [];
        for (const l of data ?? []) {
          const s = l.source ?? "all";
          if (seen.has(s)) continue;
          seen.add(s);
          (l.dropped ?? []).forEach((d, i) => out.push({ ...d, key: `${l.id}-${i}` }));
        }
        if (alive) setDropped(out);
      } catch { if (alive) setDropped([]); }
    })();
    return () => { alive = false; };
  }, [tab, dropped]);

  useEffect(() => { setSel(new Set()); if (tab === "history") void load(); }, [tab, load]);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const p of pending) c[p.kind] = (c[p.kind] ?? 0) + 1;
    return c;
  }, [pending]);
  const total = pending.length;
  const list = pending.filter((p) => p.kind === tab);

  // 처리는 화면에서 먼저 빼고(낙관적 갱신) 서버 저장은 뒤에서 — 실패하면 목록을 다시 불러와 되돌림
  function dropLocal(ids: string[]) {
    const gone = new Set(ids);
    setPending((prev) => { const next = prev.filter((x) => !gone.has(x.id)); onCount?.(next.length); return next; });
    setSel((prev) => { const next = new Set(prev); ids.forEach((i) => next.delete(i)); return next; });
  }
  async function post(body: Record<string, unknown>, busyKey: string, removeIds: string[] = []) {
    setError(null);
    if (removeIds.length) dropLocal(removeIds); else setBusy(busyKey);
    try {
      const res = await fetch("/api/admin/event-changes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const json = await res.json();
      if (!res.ok) { setError(json.error ?? "처리 실패"); await load(); return false; }
      if (json.patch) onPatch(json.patch.id, json.patch.fields);
      for (const p of json.patches ?? []) onPatch(p.id, p.fields);
      if (json.added) onAdd(json.added);
      for (const a of json.addedList ?? []) onAdd(a);
      if (json.failed?.length) { setError(`${json.failed.length}건은 처리하지 못했습니다: ${json.failed[0].error}`); await load(); }
      else if (!removeIds.length) await load();
      return true;
    } catch { setError("처리 실패"); await load(); return false; }
    finally { setBusy(null); }
  }
  const act = (id: string, action: string, extra: Record<string, unknown> = {}) => post({ id, action, ...extra }, id, [id]);
  const bulk = (action: string, label: string) => {
    const ids = list.filter((c) => sel.has(c.id)).map((c) => c.id);
    if (!ids.length) return;
    if (!confirm(`선택한 ${ids.length}건을 "${label}" 처리할까요?`)) return;
    void post({ ids, action }, "bulk", ids);
  };
  async function ackAllNew() {
    if (!confirm(`신규 ${counts.new}건을 모두 확인 처리할까요? (행사는 그대로 공개 상태로 남습니다)`)) return;
    await post({ action: "ack_all_new" }, "all");
    await load();
  }

  async function allowDropped(d: DroppedItem & { key: string }) {
    if (!d.c) { setError("이 항목은 후보 정보가 없어 바로 등록할 수 없습니다. 다음 수집 때 다시 확인하세요."); return; }
    setBusy(d.key); setError(null);
    try {
      const res = await fetch("/api/admin/event-exceptions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ candidate: d.c }) });
      const json = await res.json();
      if (!res.ok) { setError(json.error ?? "등록 실패"); return; }
      if (json.added) onAdd(json.added);
      setAllowed((prev) => new Set(prev).add(d.key));
    } finally { setBusy(null); }
  }

  if (!loaded) return null;
  if (unavailable) {
    return (
      <div style={{ marginBottom: 16 }}>
        <Callout>수집 변경 내역을 쓰려면 <b>06_event_changes.sql</b>을 실행해야 합니다.</Callout>
      </div>
    );
  }

  // 처리 버튼 — 주요(primary) / 보통(plain) / 위험(danger)
  const btn = (label: string, onClick: () => void, tone: "primary" | "plain" | "danger", disabled = false) => (
    <Button key={label} size="sm" variant={tone === "primary" ? "primary" : tone === "danger" ? "danger" : "secondary"} onClick={onClick} disabled={disabled}>{label}</Button>
  );
  const sourceBadge = (text: string) => <Badge tone="info">{text}</Badge>;

  return (
    <div id="event-changes-panel" className="adm-card" style={{ marginBottom: 16, overflow: "hidden", borderColor: total ? "var(--primary)" : undefined }}>
      <button type="button" className="adm-acc-head" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <span>
          수집 변경 내역{" "}
          {total > 0
            ? <span style={{ color: "var(--primary)" }}>검토 대기 {total}건</span>
            : <span className="adm-acc-head__sub">검토할 항목 없음</span>}
        </span>
        <span className="adm-acc-head__chev">{open ? "▲" : "▼"}</span>
      </button>

      {open && (
        <div style={{ padding: "4px 16px 16px" }}>
          <Tabs
            className="mb-3"
            value={tab}
            onChange={setTab}
            items={TAB_ORDER.map((k) => {
              const n = k === "history" ? history.length : k === "dropped" ? 0 : (counts[k] ?? 0);
              return { key: k, label: TAB_LABEL[k], badge: n > 0 ? <Badge tone={PENDING_KINDS.includes(k as Kind) && k !== "new" ? "warning" : "neutral"}>{n}</Badge> : undefined };
            })}
          />

          {error && <p className="adm-error">{error}</p>}

          {tab === "date_suspect" && <Callout>{<>이름이 거의 같은데 시작일이 다른 행사입니다. <b>일정 변경</b>은 기존 행사의 일정만 새 값으로 바꾸고(공개 여부·이즈픽·연결 기사 유지), <b>변경 안 함</b>은 기존 일정이 맞을 때 소스 값을 무시하며(같은 값은 다시 묻지 않음), <b>타 행사</b>는 새로 등록하며 다시 묻지 않습니다.</>}</Callout>}
          {tab === "duplicate_suspect" && <Callout>{<>같은 날 같은 주최·장소에 이름이 비슷한 행사가 있습니다. <b>동일 행사</b>는 새로 등록하지 않고 기존 행사의 빈 항목만 채우고, <b>타 행사</b>는 새로 등록하며 다시 묻지 않습니다.</>}</Callout>}
          {tab === "concurrent" && <Callout>{<>같은 주최가 같은 날짜·장소에서 연 행사들입니다. 대표 행사를 고르면 나머지는 <b>동시개최</b>로 연결되어 목록에서 접히고 뉴스레터에서 제외됩니다. 한 번 묶은 그룹에 새로 들어오는 같은 조건의 행사는 자동 연결됩니다.</>}</Callout>}
          {tab === "field_change" && <Callout>{"이미 값이 있는 항목이 소스와 다를 때만 나옵니다. 자동으로 덮어쓰지 않습니다."}</Callout>}
          {tab === "missing" && <Callout>{"이전 수집에서 확인됐지만 이번 수집 목록에는 없는 행사입니다. 취소·삭제됐을 수 있고, 다른 소스에는 아직 있을 수 있습니다."}</Callout>}
          {tab === "dropped" && <Callout>{<>비공개 규칙에 걸려 이번 수집에서 등록되지 않은 행사입니다(소스별 최신 수집 기준). 잘못 걸린 행사는 <b>제외하지 않기</b>를 누르면 바로 공개로 등록하고, 이후 수집에서도 규칙에 걸리지 않습니다.</>}</Callout>}
          {tab === "new" && counts.new > 0 && <div style={{ marginBottom: 8 }}>{btn(`전체 확인 (${counts.new})`, ackAllNew, "plain", busy === "all")}</div>}
          {tab !== "concurrent" && PENDING_KINDS.includes(tab as Kind) && list.length > 0 && (() => {
            const allOn = list.every((c) => sel.has(c.id));
            const BULK: Partial<Record<Kind, [string, string, "primary" | "plain" | "danger"][]>> = {
              new: [["ack", "확인", "plain"], ["hide", "비공개", "danger"]],
              date_suspect: [["date_changed", "일정 변경", "primary"], ["keep_old", "변경 안 함", "plain"], ["separate", "타 행사", "plain"]],
              duplicate_suspect: [["same", "동일 행사", "primary"], ["other", "타 행사", "plain"]],
              field_change: [["apply", "반영", "primary"], ["dismiss", "유지", "plain"]],
              missing: [["hide", "비공개 처리", "danger"], ["keep", "유지", "plain"]],
            };
            return (
              <div className="adm-toolbar">
                <label>
                  <input type="checkbox" checked={allOn} onChange={() => setSel(allOn ? new Set() : new Set(list.map((c) => c.id)))} />
                  전체 선택
                </label>
                <span>{sel.size}건 선택</span>
                {sel.size > 0 && (BULK[tab as Kind] ?? []).map(([a, l, tone]) => btn(`선택 ${l}`, () => bulk(a, l), tone))}
              </div>
            );
          })()}

          <div style={{ maxHeight: 360, overflowY: "auto" }}>
            {PENDING_KINDS.includes(tab as Kind) && list.length === 0 && <EmptyState title="대기 중인 항목이 없습니다" />}
            {tab === "dropped" && dropped === null && <p className="adm-hint">불러오는 중…</p>}
            {tab === "dropped" && dropped?.length === 0 && <EmptyState title="최근 수집에서 규칙으로 제외된 행사가 없습니다" />}
            {tab === "history" && history.length === 0 && <EmptyState title="처리 내역이 없습니다" />}

            {((PENDING_KINDS.includes(tab as Kind) && list.length > 0) || (tab === "dropped" && !!dropped?.length) || (tab === "history" && history.length > 0)) && (
              <div className="adm-rows">
                {PENDING_KINDS.includes(tab as Kind) && list.map((c) => {
                  const e = c.event;
                  const name = e?.event_name ?? "(삭제된 행사)";
                  const src = SOURCE_LABEL[c.source ?? ""] ?? c.source ?? "";
                  const b = busy === c.id;

                  if (c.kind === "concurrent") {
                    const members = (c.payload.members ?? []) as { id: string; name: string }[];
                    const picked = parentPick[c.id];
                    return (
                      <div key={c.id} className="adm-row adm-row--stack">
                        <div className="adm-row__meta" style={{ marginTop: 0 }}>
                          {fmtRange(String(c.payload.start_date ?? ""), String(c.payload.end_date ?? ""))} · {String(c.payload.venue ?? "")} · {String(c.payload.organizer ?? "")} — 대표 행사를 고르세요
                        </div>
                        {members.map((m) => (
                          <label key={m.id} style={{ display: "flex", gap: 8, alignItems: "center", fontSize: "var(--adm-fs-base)", cursor: "pointer" }}>
                            <input type="radio" name={`parent-${c.id}`} checked={picked === m.id} onChange={() => setParentPick((p) => ({ ...p, [c.id]: m.id }))} />
                            {m.name}
                          </label>
                        ))}
                        <div className="adm-row__actions">
                          {btn(`묶기 (${members.length}건)`, () => { if (!picked) { setError("대표 행사를 먼저 선택하세요"); return; } void act(c.id, "group", { parent_id: picked }); }, "primary", b)}
                          {btn("각각 별개 행사", () => act(c.id, "separate"), "plain", b)}
                        </div>
                      </div>
                    );
                  }

                  return (
                    <div key={c.id} className="adm-row">
                      <input type="checkbox" checked={sel.has(c.id)} style={{ flexShrink: 0 }}
                        onChange={() => setSel((prev) => { const n = new Set(prev); if (n.has(c.id)) n.delete(c.id); else n.add(c.id); return n; })} />
                      <div className="adm-row__main">
                        <div className="adm-row__name">{sourceBadge(src)}<b>{name}</b></div>
                        {c.kind === "new" && <div className="adm-row__meta">{fmtRange(e?.start_date, e?.end_date)} · {e?.venue}{!e?.is_published ? " · 비공개" : ""}</div>}
                        {c.kind === "date_suspect" && (() => {
                          const cand = c.payload.candidate as Candidate;
                          const old = c.payload.old as { start_date: string; end_date: string | null };
                          return (
                            <div className="adm-row__meta">
                              기존 {fmtRange(old.start_date, old.end_date)} → 소스 <b>{fmtRange(cand.start_date, cand.end_date)}</b>
                              {cand.event_name !== name && <span> (소스 표기: {cand.event_name})</span>}
                            </div>
                          );
                        })()}
                        {c.kind === "duplicate_suspect" && (() => {
                          const cand = c.payload.candidate as Candidate;
                          return (
                            <div className="adm-row__meta">
                              {fmtRange(e?.start_date, e?.end_date)} · 소스 표기 <b>{cand.event_name}</b>
                              {cand.organizer ? ` · ${cand.organizer}` : ""}
                            </div>
                          );
                        })()}
                        {c.kind === "field_change" && (
                          <div className="adm-row__meta" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {FIELD_LABEL[String(c.payload.field)] ?? String(c.payload.field)}: {String(c.payload.old)} → <b>{String(c.payload.new)}</b>
                          </div>
                        )}
                        {c.kind === "missing" && <div className="adm-row__meta">{fmtRange(e?.start_date, e?.end_date)} · {src}에서 마지막 확인 {fmtDay(String(c.payload.last_seen ?? ""))}</div>}
                      </div>
                      <div className="adm-row__actions">
                        {c.kind === "new" && <>{btn("확인", () => act(c.id, "ack"), "plain", b)}{btn("비공개", () => act(c.id, "hide"), "danger", b)}</>}
                        {c.kind === "date_suspect" && <>{btn("일정 변경", () => act(c.id, "date_changed"), "primary", b)}{btn("변경 안 함", () => act(c.id, "keep_old"), "plain", b)}{btn("타 행사", () => act(c.id, "separate"), "plain", b)}</>}
                        {c.kind === "duplicate_suspect" && <>{btn("동일 행사", () => act(c.id, "same"), "primary", b)}{btn("타 행사", () => act(c.id, "other"), "plain", b)}</>}
                        {c.kind === "field_change" && <>{btn("반영", () => act(c.id, "apply"), "primary", b)}{btn("유지", () => act(c.id, "dismiss"), "plain", b)}</>}
                        {c.kind === "missing" && <>{btn("비공개 처리", () => act(c.id, "hide"), "danger", b)}{btn("유지", () => act(c.id, "keep"), "plain", b)}</>}
                      </div>
                    </div>
                  );
                })}

                {tab === "dropped" && dropped?.map((d) => (
                  <div key={d.key} className="adm-row">
                    <div className="adm-row__main">
                      <div className="adm-row__name">{sourceBadge(SOURCE_LABEL[d.source] ?? d.source)}<b>{d.name}</b></div>
                      <div className="adm-row__meta">{d.date} · 걸린 규칙 <b>{d.reason}</b></div>
                    </div>
                    {allowed.has(d.key)
                      ? <Badge tone="success">등록됨</Badge>
                      : btn("제외하지 않기", () => allowDropped(d), "plain", busy === d.key)}
                  </div>
                ))}

                {tab === "history" && history.map((c) => {
                  const name = c.event?.event_name ?? (c.kind === "concurrent" ? `동시개최 ${(c.payload.members as unknown[] | undefined)?.length ?? 0}건` : "(삭제된 행사)");
                  let what = "";
                  if (c.kind === "date_suspect") {
                    const cand = c.payload.candidate as Candidate;
                    const old = c.payload.old as { start_date: string; end_date: string | null };
                    what = `일정 ${fmtRange(old.start_date, old.end_date)} → ${fmtRange(cand.start_date, cand.end_date)}`;
                  } else if (c.kind === "field_change") {
                    what = `${FIELD_LABEL[String(c.payload.field)] ?? String(c.payload.field)}: ${String(c.payload.old)} → ${String(c.payload.new)}`;
                  } else if (c.kind === "concurrent") {
                    what = "동시개최로 묶음";
                  }
                  const canRevert = c.status === "applied" && (c.kind === "field_change" || c.kind === "concurrent" || c.resolution === "date_changed");
                  return (
                    <div key={c.id} className="adm-row">
                      <div className="adm-row__main">
                        <div className="adm-row__name"><Badge tone={c.status === "reverted" ? "neutral" : "success"}>{c.status === "reverted" ? "되돌림" : "반영"}</Badge><b>{name}</b></div>
                        <div className="adm-row__meta">{what ? `${what} · ` : ""}{fmtDay(c.resolved_at ?? undefined)}</div>
                      </div>
                      {canRevert && btn("되돌리기", () => act(c.id, "revert"), "plain", busy === c.id)}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

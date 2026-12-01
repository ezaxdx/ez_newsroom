"use client";

import { useState, useEffect } from "react";
import { Plus, X, Sparkles, Loader2, ChevronLeft, ChevronRight, Check, ToggleLeft, ToggleRight, Lock } from "lucide-react";
import HelpPanel, { HelpTrigger, Section, Item, Def } from "@/components/admin/HelpPanel";
import SettingsCard from "@/components/admin/SettingsCard";
import { useTabParam } from "@/lib/useTabParam";

type Preset = { label: string; prompt: string };

type CategorySetting = {
  audience: string;
  persona: string;
  keywords: string[];
  presets: Preset[]; // 카테고리별 커스텀 프리셋
};
type SettingsMap = Record<string, CategorySetting>;
type LevelPrompts = { Beginner: string; Intermediate: string; Advanced: string };
type CategoryLevelPrompts = Record<string, LevelPrompts>;
type Schedule = { enabled: boolean; days: number[]; hour: number };
type Thresholds = { auto_publish: number; staging: number };

// 카테고리 순서 바꾸기 — 기능은 만들어 두었고, 개발팀 권한 연동 전까지는 잠가 둔다 (잠금을 풀 때는 이 값만 바꾸면 됨)
const CATEGORY_REORDER_LOCKED = true;

const DEFAULT_LEVEL_PROMPTS: LevelPrompts = {
  Beginner: "배경지식이 없는 독자도 이해할 수 있도록 쉽게 작성하세요. 전문 용어는 반드시 쉬운 말로 풀어서 설명하고, '이것이 무엇인지'부터 설명한 후 시사점을 제시하세요. 문장은 짧고 명확하게 유지하세요.",
  Intermediate: "업계 기본 지식을 갖춘 실무 담당자를 대상으로 작성하세요. 전문 용어를 자연스럽게 사용하되, What보다 Why와 How에 집중해 실행 가능한 시사점을 중심으로 분석하세요.",
  Advanced: "깊은 전문성을 갖춘 전략가와 의사결정자를 위해 작성하세요. 표면적 사실보다 시장 구조 변화, 2차·3차 파급효과, 경쟁 구도 변화를 중심으로 심층 분석하세요. 전문 용어와 데이터를 적극 활용하세요.",
};
const LEVELS = ["Beginner", "Intermediate", "Advanced"] as const;
const DAY_LABELS = ["일", "월", "화", "수", "목", "금", "토"];

// 기존 하드코딩 프리셋 → 마이그레이션 시 사용
const LEGACY_PRESETS: Record<string, Preset[]> = {
  AI: [
    { label: "AI 리서처", prompt: "이 뉴스를 AI 기술 리서처의 관점에서 분석해줘. 기술 실현 가능성, 산업 적용 가능성, 데이터 파이프라인 측면을 중심으로 시사점을 도출해." },
    { label: "AI 스타트업 창업자", prompt: "이 뉴스를 AI 스타트업 창업자의 관점에서 분석해줘. 시장 진입 타이밍, 차별화 포인트, 자본 효율성 측면의 인사이트를 제공해." },
  ],
  MICE: [
    { label: "MICE 기획자", prompt: "이 뉴스를 MICE 행사 기획자의 관점에서 분석해줘. 운영 효율, 참가자 경험, 비용 최적화 측면에서 실질적인 시사점을 도출해." },
    { label: "컨벤션 센터 운영자", prompt: "이 뉴스를 컨벤션 센터 운영자의 관점에서 분석해줘. 공간 활용률, 운영 자동화, 서비스 품질 측면에서 적용 가능한 인사이트를 제공해." },
  ],
  TOURISM: [
    { label: "관광 스타트업 대표", prompt: "이 뉴스를 관광 스타트업 대표의 관점에서 분석해줘. 시장 기회, 경쟁 우위, 투자 유치 가능성 측면을 중심으로 해석해." },
    { label: "지자체 관광 담당자", prompt: "이 뉴스를 지자체 관광 담당자의 관점에서 분석해줘. 방문객 유치 전략, 체류시간 연장, 지역 경제 파급 효과 측면의 시사점을 도출해." },
  ],
};

function makeDefault(cat: string): CategorySetting {
  return {
    audience: `${cat} 업계 종사자`,
    persona: `당신은 ${cat} 전문 에디터입니다. 업계 종사자 관점에서 핵심 시사점을 분석합니다.`,
    keywords: [],
    presets: LEGACY_PRESETS[cat] ?? [],
  };
}

// 자동 큐레이션이 뉴스를 가져오는 구간 — 서버(curate-v2)가 "직전 실행 시각 ~ 이번 실행 시각"으로 정하는 것과 같은 규칙.
// 예) 화·목이면 화요일 실행분은 직전 목요일부터 5일치, 목요일 실행분은 화요일부터 2일치.
function runWindows(days: number[]): { day: number; prev: number; gap: number }[] {
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  return sorted.map((day, i) => {
    const prev = sorted[(i - 1 + sorted.length) % sorted.length];
    return { day, prev, gap: ((day - prev + 7) % 7) || 7 };
  });
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

const inputStyle: React.CSSProperties = {
  height: 34, padding: "0 10px", borderRadius: 6, fontSize: 13, outline: "none",
  border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-low)", color: "var(--on-surface)",
};
const textareaStyle: React.CSSProperties = {
  width: "100%", boxSizing: "border-box", padding: "10px 12px", borderRadius: 6, fontSize: 13, lineHeight: 1.6, resize: "vertical", fontFamily: "inherit", outline: "none",
  border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-low)", color: "var(--on-surface)",
};
const ghostBtn: React.CSSProperties = {
  height: 30, padding: "0 12px", borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap",
  border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-lowest)", color: "var(--on-surface)",
};
const label: React.CSSProperties = { fontSize: 12, fontWeight: 600, color: "var(--on-surface-variant)" };

/** 카드 안 맨 아래의 저장 줄 — 이 카드만 저장한다 */
function SaveRow({ dirty, saving, saved, onSave }: { dirty: boolean; saving: boolean; saved: boolean; onSave: () => void }) {
  return (
    <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 10, marginTop: 14 }}>
      <span style={{ fontSize: 12, color: saved ? "var(--color-success-fg)" : "var(--on-surface-variant)" }}>
        {saved ? "저장했어요" : dirty ? "저장 안 한 변경이 있어요" : ""}
      </span>
      <button type="button" onClick={onSave} disabled={!dirty || saving}
        style={{ height: 32, padding: "0 16px", borderRadius: 6, border: "none", fontSize: 13, fontWeight: 600, background: "var(--primary)", color: "var(--color-on-fill)",
          cursor: !dirty || saving ? "not-allowed" : "pointer", opacity: !dirty || saving ? 0.4 : 1, display: "inline-flex", alignItems: "center", gap: 6 }}>
        {saving && <Loader2 size={13} className="animate-spin" />}
        {saving ? "저장 중..." : "저장"}
      </button>
    </div>
  );
}

export default function SettingsPage() {
  const [helpOpen, setHelpOpen] = useState(false);
  const [loading, setLoading] = useState(true);

  const [navCategories, setNavCategories] = useState<string[]>(["AI", "MICE", "TOURISM"]);
  const [settings, setSettings] = useState<SettingsMap>({});
  const [savedSettings, setSavedSettings] = useState<SettingsMap>({});
  const [levelPrompts, setLevelPrompts] = useState<CategoryLevelPrompts>({});
  const [savedLevelPrompts, setSavedLevelPrompts] = useState<CategoryLevelPrompts>({});
  const [activeTab, setActiveTab] = useTabParam<string>("cat", "AI");
  const [autoSchedule, setAutoSchedule] = useState<Schedule>({ enabled: false, days: [], hour: 9 });
  const [savedSchedule, setSavedSchedule] = useState<Schedule>({ enabled: false, days: [], hour: 9 });
  const [qualityThresholds, setQualityThresholds] = useState<Thresholds>({ auto_publish: 8, staging: 5 });
  const [savedThresholds, setSavedThresholds] = useState<Thresholds>({ auto_publish: 8, staging: 5 });
  const [companyContext, setCompanyContext] = useState("");
  const [savedCompany, setSavedCompany] = useState("");

  const [saving, setSaving] = useState<string | null>(null);   // 지금 저장 중인 카드
  const [justSaved, setJustSaved] = useState<string | null>(null);
  const [error, setError] = useState("");

  const [addOpen, setAddOpen] = useState(false);
  const [newCat, setNewCat] = useState("");
  const [newKeyword, setNewKeyword] = useState("");
  const [levelTab, setLevelTab] = useState<(typeof LEVELS)[number]>("Beginner");

  // 프리셋 추가 폼 상태
  const [addingPreset, setAddingPreset] = useState(false);
  const [newPresetLabel, setNewPresetLabel] = useState("");
  const [newPresetPrompt, setNewPresetPrompt] = useState("");

  /* ── DB 로드 ── */
  useEffect(() => {
    fetch("/api/admin/categories")
      .then((r) => r.json())
      .then((d) => {
        const cats: string[] = d.categories ?? ["AI", "MICE", "TOURISM"];
        setNavCategories(cats);
        setActiveTab(cats[0] ?? "AI");
        const sch: Schedule = d.autoSchedule ?? { enabled: false, days: [], hour: 9 };
        setAutoSchedule(sch); setSavedSchedule(clone(sch));
        const th: Thresholds = d.qualityThresholds ?? { auto_publish: 8, staging: 5 };
        setQualityThresholds(th); setSavedThresholds(clone(th));
        setCompanyContext(d.companyContext ?? ""); setSavedCompany(d.companyContext ?? "");

        const savedMap: SettingsMap = d.categorySettings ?? {};
        const merged: SettingsMap = {};
        // 현재 nav 카테고리 + DB에 설정이 남아있는 숨긴 카테고리 모두 로드 → 숨겨도 설정이 보존되어 재추가 시 복원 가능
        const allCats = Array.from(new Set([...cats, ...Object.keys(savedMap)]));
        for (const cat of allCats) {
          const base = savedMap[cat] ?? makeDefault(cat);
          merged[cat] = { ...base, presets: base.presets ?? LEGACY_PRESETS[cat] ?? [] }; // presets 필드가 없는 구버전 데이터 마이그레이션
        }
        setSettings(merged); setSavedSettings(clone(merged));

        // 레벨 프롬프트 로드 (구버전 전역 형식 마이그레이션)
        const rawLp = d.levelPrompts ?? {};
        let lp: CategoryLevelPrompts;
        if (rawLp["초급"] || rawLp["중급"] || rawLp["고급"] || rawLp["Beginner"] || rawLp["Intermediate"] || rawLp["Advanced"]) {
          lp = {};
          for (const cat of allCats) {
            lp[cat] = {
              Beginner: rawLp["Beginner"] ?? rawLp["초급"] ?? DEFAULT_LEVEL_PROMPTS["Beginner"],
              Intermediate: rawLp["Intermediate"] ?? rawLp["중급"] ?? DEFAULT_LEVEL_PROMPTS["Intermediate"],
              Advanced: rawLp["Advanced"] ?? rawLp["고급"] ?? DEFAULT_LEVEL_PROMPTS["Advanced"],
            };
          }
        } else {
          lp = rawLp as CategoryLevelPrompts;
        }
        setLevelPrompts(lp); setSavedLevelPrompts(clone(lp));
      })
      .catch(console.error)
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const tab = navCategories.includes(activeTab) ? activeTab : (navCategories[0] ?? "");
  const current = settings[tab] ?? makeDefault(tab);
  const savedCur = savedSettings[tab] ?? makeDefault(tab);
  const currentLevels: LevelPrompts = levelPrompts[tab] ?? DEFAULT_LEVEL_PROMPTS;
  const savedLevels: LevelPrompts = savedLevelPrompts[tab] ?? DEFAULT_LEVEL_PROMPTS;

  const dirty = {
    company: companyContext !== savedCompany,
    schedule: !same(autoSchedule, savedSchedule),
    quality: !same(qualityThresholds, savedThresholds),
    persona: current.audience !== savedCur.audience || current.persona !== savedCur.persona || !same(current.presets, savedCur.presets),
    keywords: !same(current.keywords, savedCur.keywords),
    levels: !same(currentLevels, savedLevels),
  };
  // 다른 카테고리에 남아 있는 변경까지 포함 — 탭을 옮겨도 저장 안 한 게 있으면 떠날 때 알려 준다
  const anyDirty = dirty.company || dirty.schedule || dirty.quality || navCategories.some((c) => {
    const cur = settings[c], sv = savedSettings[c];
    if (cur && sv && (!same(cur, sv))) return true;
    return !same(levelPrompts[c] ?? DEFAULT_LEVEL_PROMPTS, savedLevelPrompts[c] ?? DEFAULT_LEVEL_PROMPTS);
  });

  useEffect(() => {
    if (!anyDirty) return;
    const handler = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [anyDirty]);

  /* ── 저장 (카드별) ── */
  async function post(key: string, body: Record<string, unknown>, onOk: () => void) {
    setSaving(key); setError(""); setJustSaved(null);
    try {
      const r = await fetch("/api/admin/categories", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!r.ok) throw new Error(r.status === 401 ? "로그인이 만료됐어요. 다시 로그인해 주세요." : "저장하지 못했어요.");
      onOk();
      setJustSaved(key);
      setTimeout(() => setJustSaved((k) => (k === key ? null : k)), 2000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "저장하지 못했어요.");
    } finally {
      setSaving(null);
    }
  }
  const saveCompany = () => post("company", { companyContext }, () => setSavedCompany(companyContext));
  const saveSchedule = () => post("schedule", { autoSchedule }, () => setSavedSchedule(clone(autoSchedule)));
  const saveQuality = () => post("quality", { qualityThresholds }, () => setSavedThresholds(clone(qualityThresholds)));
  const savePersona = () => post(`persona:${tab}`, { categorySettingsPatch: { [tab]: { audience: current.audience, persona: current.persona, presets: current.presets } } },
    () => setSavedSettings((p) => ({ ...p, [tab]: { ...(p[tab] ?? makeDefault(tab)), audience: current.audience, persona: current.persona, presets: clone(current.presets) } })));
  const saveKeywords = () => post(`keywords:${tab}`, { categorySettingsPatch: { [tab]: { keywords: current.keywords } } },
    () => setSavedSettings((p) => ({ ...p, [tab]: { ...(p[tab] ?? makeDefault(tab)), keywords: [...current.keywords] } })));
  const saveLevels = () => post(`levels:${tab}`, { levelPromptsPatch: { [tab]: currentLevels } },
    () => setSavedLevelPrompts((p) => ({ ...p, [tab]: clone(currentLevels) })));

  /* ── 카테고리 추가·숨기기·순서 — 메뉴에 바로 영향을 주므로 누르면 바로 저장 ── */
  const addCategory = () => {
    const cat = newCat.trim().toUpperCase();
    if (!cat || navCategories.includes(cat)) return;
    const next = [...navCategories, cat];
    const isNew = !savedSettings[cat]; // 이전에 숨긴 카테고리면 저장돼 있던 설정을 그대로 복원
    const body: Record<string, unknown> = { categories: next };
    if (isNew) {
      body.categorySettingsPatch = { [cat]: makeDefault(cat) };
      body.levelPromptsPatch = { [cat]: { ...DEFAULT_LEVEL_PROMPTS } };
    }
    void post("nav", body, () => {
      setNavCategories(next);
      setSettings((p) => ({ ...p, [cat]: p[cat] ?? makeDefault(cat) }));
      setSavedSettings((p) => ({ ...p, [cat]: p[cat] ?? makeDefault(cat) }));
      setLevelPrompts((p) => ({ ...p, [cat]: p[cat] ?? { ...DEFAULT_LEVEL_PROMPTS } }));
      setSavedLevelPrompts((p) => ({ ...p, [cat]: p[cat] ?? { ...DEFAULT_LEVEL_PROMPTS } }));
      setActiveTab(cat); setNewCat(""); setAddOpen(false);
    });
  };
  const hideCategory = (cat: string) => {
    if (navCategories.length <= 1) { alert("카테고리는 최소 1개 필요합니다."); return; }
    if (!confirm(`"${cat}" 카테고리를 뉴스룸 메뉴에서 숨길까요?\n\n지금 바로 메뉴에서 사라져요. 기사와 설정은 그대로 남아 있고,\n같은 이름으로 다시 추가하면 모두 복원돼요.`)) return;
    const next = navCategories.filter((c) => c !== cat);
    void post("nav", { categories: next }, () => { setNavCategories(next); setActiveTab(next[0] ?? ""); });
  };
  const moveCategory = (cat: string, dir: -1 | 1) => {
    if (CATEGORY_REORDER_LOCKED) return;
    const i = navCategories.indexOf(cat), j = i + dir;
    if (i < 0 || j < 0 || j >= navCategories.length) return;
    const next = [...navCategories];
    [next[i], next[j]] = [next[j], next[i]];
    void post("nav", { categories: next }, () => setNavCategories(next));
  };

  /* ── 현재 탭 편집 헬퍼 ── */
  const update = (patch: Partial<CategorySetting>) =>
    setSettings((prev) => ({ ...prev, [tab]: { ...(prev[tab] ?? makeDefault(tab)), ...patch } }));

  const addKeyword = () => {
    const k = newKeyword.trim();
    if (!k || current.keywords.includes(k)) return;
    update({ keywords: [...current.keywords, k] });
    setNewKeyword("");
  };
  const moveKeyword = (idx: number, dir: -1 | 1) => {
    const kws = [...current.keywords];
    const next = idx + dir;
    if (next < 0 || next >= kws.length) return;
    [kws[idx], kws[next]] = [kws[next], kws[idx]];
    update({ keywords: kws });
  };

  const addPreset = () => {
    const l = newPresetLabel.trim();
    const p = newPresetPrompt.trim();
    if (!l || !p) return;
    update({ presets: [...(current.presets ?? []), { label: l, prompt: p }] });
    setNewPresetLabel(""); setNewPresetPrompt(""); setAddingPreset(false);
  };
  const removePreset = (idx: number) => update({ presets: current.presets.filter((_, i) => i !== idx) });

  const updateLevelPrompt = (lv: keyof LevelPrompts, val: string) =>
    setLevelPrompts((prev) => ({ ...prev, [tab]: { ...(prev[tab] ?? DEFAULT_LEVEL_PROMPTS), [lv]: val } }));

  if (loading) {
    return (
      <div className="p-8 flex items-center justify-center">
        <Loader2 size={20} className="animate-spin" style={{ color: "var(--on-surface-variant)" }} />
      </div>
    );
  }

  const idx = navCategories.indexOf(tab);

  return (
    <div className="p-8" style={{ maxWidth: 1280 }}>
      <div style={{ marginBottom: 20 }}>
        <h2 className="text-xl font-bold tracking-tight m-0 flex items-center gap-2">큐레이션 설정 <HelpTrigger onClick={() => setHelpOpen(true)} /></h2>
        <p className="text-sm m-0 mt-0.5" style={{ color: "var(--on-surface-variant)" }}>
          카드마다 따로 저장해요. 카테고리 추가·숨기기는 누르면 바로 뉴스룸 메뉴에 반영돼요.
        </p>
        {error && <p role="alert" style={{ margin: "8px 0 0", fontSize: 13, color: "var(--color-danger-fg)" }}>{error}</p>}
      </div>

      {/* ── 공통 설정 ── */}
      <p style={{ ...label, margin: "0 0 8px" }}>공통</p>

      <SettingsCard title="회사 컨텍스트" dirty={dirty.company}
        summary={companyContext.length > 0 ? `${companyContext.length.toLocaleString()}자 입력됨` : "비어 있음"}>
        <p style={{ margin: "0 0 10px", fontSize: 12, color: "var(--on-surface-variant)", lineHeight: 1.6 }}>
          모든 카테고리에 공통으로 적용되는 회사 시각이에요. AI의 기사 평가 기준과 시사점 작성 방향에 반영돼요. 비어 있으면 회사 컨텍스트 없이 기사를 만들어요.
        </p>
        <textarea value={companyContext} onChange={(e) => setCompanyContext(e.target.value)} rows={12}
          placeholder={"당신은 [회사명]의 뉴스 큐레이션 AI입니다.\n\n【회사 소개】\n...\n\n【사업영역】\n...\n\n【시사점 작성 기준】\n시사점은 반드시 우리 회사 사업 관점에서 작성하세요."}
          style={textareaStyle} />
        <SaveRow dirty={dirty.company} saving={saving === "company"} saved={justSaved === "company"} onSave={saveCompany} />
      </SettingsCard>

      <SettingsCard title="자동 큐레이션 스케줄" dirty={dirty.schedule}
        summary={autoSchedule.enabled
          ? `켜짐 · ${runWindows(autoSchedule.days).map((w) => `${DAY_LABELS[w.day]} ${w.gap}일치`).join(" · ") || "요일 없음"} · ${String(autoSchedule.hour).padStart(2, "0")}:00 기준`
          : "꺼짐"}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
          <button type="button" onClick={() => setAutoSchedule((s) => ({ ...s, enabled: !s.enabled }))}
            style={{ background: "none", border: "none", cursor: "pointer", padding: 0, lineHeight: 0 }} aria-label="자동 큐레이션 켜기/끄기">
            {autoSchedule.enabled ? <ToggleRight size={28} style={{ color: "var(--primary)" }} /> : <ToggleLeft size={28} style={{ color: "var(--on-surface-variant)" }} />}
          </button>
          <span style={{ fontSize: 13, fontWeight: 600 }}>{autoSchedule.enabled ? "켜짐" : "꺼짐"}</span>
          <span style={{ fontSize: 12, color: "var(--on-surface-variant)" }}>
            {autoSchedule.enabled ? "선택한 요일에 자동으로 AI 큐레이션이 실행돼요" : "켜면 선택한 요일에 자동으로 AI 큐레이션이 실행돼요"}
          </span>
        </div>
        {autoSchedule.enabled && (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div>
              <p style={{ ...label, margin: "0 0 6px" }}>실행 요일</p>
              <div style={{ display: "flex", gap: 6 }}>
                {DAY_LABELS.map((l, val) => {
                  const isOn = autoSchedule.days.includes(val);
                  return (
                    <button key={val} type="button"
                      onClick={() => setAutoSchedule((s) => ({ ...s, days: isOn ? s.days.filter((d) => d !== val) : [...s.days, val].sort() }))}
                      style={{ width: 34, height: 34, borderRadius: "50%", fontSize: 12, fontWeight: 700, border: "none", cursor: "pointer",
                        background: isOn ? "var(--primary)" : "var(--surface-container-highest)", color: isOn ? "var(--color-on-fill)" : "var(--on-surface-variant)" }}>
                      {l}
                    </button>
                  );
                })}
              </div>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={label}>기준 시각 (한국시간)</span>
              <select value={autoSchedule.hour} onChange={(e) => setAutoSchedule((s) => ({ ...s, hour: Number(e.target.value) }))} style={inputStyle}>
                {Array.from({ length: 24 }, (_, i) => <option key={i} value={i}>{String(i).padStart(2, "0")}:00</option>)}
              </select>
            </div>
            {autoSchedule.days.length > 0 && (
              <div style={{ background: "var(--surface-container-low)", borderRadius: 8, padding: "10px 12px" }}>
                <p style={{ ...label, margin: "0 0 6px" }}>뉴스를 가져오는 구간 (실행할 때마다 자동 계산)</p>
                {runWindows(autoSchedule.days).map((w) => (
                  <p key={w.day} style={{ margin: 0, fontSize: 13, lineHeight: 1.8 }}>
                    <strong>{DAY_LABELS[w.day]}요일 실행</strong> → {DAY_LABELS[w.prev]}요일 {String(autoSchedule.hour).padStart(2, "0")}:00 ~ {DAY_LABELS[w.day]}요일 {String(autoSchedule.hour).padStart(2, "0")}:00 <span style={{ color: "var(--on-surface-variant)" }}>({w.gap}일치)</span>
                  </p>
                ))}
                <p style={{ margin: "8px 0 0", fontSize: 12, color: "var(--on-surface-variant)", lineHeight: 1.6 }}>
                  구간은 선택한 요일 사이의 간격으로 정해져요. 직접 일수를 정하는 설정은 없어요. 자동 실행은 매일 한국시간 오전 8시쯤(최대 1시간 지연) 확인해서 선택한 요일에만 돌아요.
                </p>
                {autoSchedule.hour > 8 && (
                  <p style={{ margin: "6px 0 0", fontSize: 12, color: "var(--color-warning-fg)", lineHeight: 1.6 }}>
                    기준 시각이 8시보다 늦으면, 실행 시점에는 이번 기준 시각이 아직 오지 않은 것으로 계산돼서 한 회차 전 구간을 가져올 수 있어요. 8시 이하를 권장해요.
                  </p>
                )}
              </div>
            )}
          </div>
        )}
        <SaveRow dirty={dirty.schedule} saving={saving === "schedule"} saved={justSaved === "schedule"} onSave={saveSchedule} />
      </SettingsCard>

      <SettingsCard title="자동 발행 퀄리티 기준" dirty={dirty.quality}
        summary={`${qualityThresholds.auto_publish}점 이상 발행 · ${qualityThresholds.staging}~${qualityThresholds.auto_publish - 1}점 대기 · ${qualityThresholds.staging - 1}점 이하 폐기`}>
        <p style={{ margin: "0 0 12px", fontSize: 12, color: "var(--on-surface-variant)" }}>AI가 생성한 기사의 퀄리티 점수(1~10)에 따라 자동으로 처리돼요.</p>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 10 }}>
          <div style={{ padding: 12, borderRadius: 8, textAlign: "center", background: "var(--surface-container-low)" }}>
            <p style={{ ...label, margin: "0 0 4px" }}>자동 발행</p>
            <p style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>{qualityThresholds.auto_publish}<span style={{ fontSize: 12, fontWeight: 400, color: "var(--on-surface-variant)" }}> 점 이상</span></p>
            <input type="range" min={6} max={10} value={qualityThresholds.auto_publish} style={{ width: "100%", marginTop: 8 }}
              onChange={(e) => setQualityThresholds((t) => ({ ...t, auto_publish: Math.max(Number(e.target.value), t.staging + 1) }))} />
          </div>
          <div style={{ padding: 12, borderRadius: 8, textAlign: "center", background: "var(--surface-container-low)" }}>
            <p style={{ ...label, margin: "0 0 4px" }}>대기열</p>
            <p style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>{qualityThresholds.staging}~{qualityThresholds.auto_publish - 1}<span style={{ fontSize: 12, fontWeight: 400, color: "var(--on-surface-variant)" }}> 점</span></p>
            <input type="range" min={3} max={8} value={qualityThresholds.staging} style={{ width: "100%", marginTop: 8 }}
              onChange={(e) => setQualityThresholds((t) => ({ ...t, staging: Math.min(Number(e.target.value), t.auto_publish - 1) }))} />
          </div>
          <div style={{ padding: 12, borderRadius: 8, textAlign: "center", background: "var(--surface-container-low)" }}>
            <p style={{ ...label, margin: "0 0 4px" }}>자동 폐기</p>
            <p style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>{qualityThresholds.staging - 1}<span style={{ fontSize: 12, fontWeight: 400, color: "var(--on-surface-variant)" }}> 점 이하</span></p>
          </div>
        </div>
        <SaveRow dirty={dirty.quality} saving={saving === "quality"} saved={justSaved === "quality"} onSave={saveQuality} />
      </SettingsCard>

      {/* ── 카테고리 ── */}
      <p style={{ ...label, margin: "20px 0 8px" }}>카테고리 — 뉴스룸 상단 메뉴에 이 순서로 보여요</p>
      <div style={{ background: "var(--surface-container-lowest)", border: "1px solid var(--surface-container-highest)", borderRadius: 10, marginBottom: 12 }}>
        <div style={{ display: "flex", alignItems: "flex-end", gap: 2, padding: "8px 12px 0", borderBottom: "1px solid var(--surface-container-high)", overflowX: "auto" }}>
          {navCategories.map((cat) => (
            <button key={cat} type="button"
              onClick={() => { setActiveTab(cat); setNewKeyword(""); setAddingPreset(false); }}
              style={{ flexShrink: 0, padding: "7px 14px", fontSize: 13, background: "none", border: "none", cursor: "pointer",
                fontWeight: tab === cat ? 600 : 400, color: tab === cat ? "var(--on-surface)" : "var(--on-surface-variant)",
                borderBottom: `2px solid ${tab === cat ? "var(--on-surface)" : "transparent"}` }}>
              {cat}
            </button>
          ))}
          <button type="button" onClick={() => setAddOpen((o) => !o)}
            style={{ ...ghostBtn, marginLeft: "auto", marginBottom: 6, flexShrink: 0, display: "inline-flex", alignItems: "center", gap: 4 }}>
            <Plus size={13} /> 카테고리 추가
          </button>
        </div>

        {addOpen && (
          <div style={{ display: "flex", gap: 8, alignItems: "center", padding: "10px 12px", background: "var(--surface-container-low)", borderBottom: "1px solid var(--surface-container-high)" }}>
            <input value={newCat} onChange={(e) => setNewCat(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addCategory()} autoFocus
              placeholder="새 카테고리 이름" style={{ ...inputStyle, width: 200 }} />
            <button type="button" onClick={addCategory} disabled={!newCat.trim() || saving === "nav"}
              style={{ height: 34, padding: "0 14px", borderRadius: 6, border: "none", fontSize: 13, fontWeight: 600, background: "var(--primary)", color: "var(--color-on-fill)",
                cursor: !newCat.trim() ? "not-allowed" : "pointer", opacity: !newCat.trim() ? 0.4 : 1 }}>추가</button>
            <button type="button" onClick={() => { setAddOpen(false); setNewCat(""); }} style={{ ...ghostBtn, height: 34 }}>취소</button>
            <span style={{ fontSize: 12, color: "var(--on-surface-variant)" }}>누르면 바로 뉴스룸 메뉴에 들어가요</span>
          </div>
        )}

        {navCategories.length > 0 && (
          <div style={{ padding: 14 }}>
            {/* 순서 — 기능은 있고 지금은 잠겨 있음 */}
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 12, fontSize: 12, color: "var(--on-surface-variant)" }}>
              <button type="button" disabled={CATEGORY_REORDER_LOCKED || idx <= 0} onClick={() => moveCategory(tab, -1)} aria-label="앞으로 옮기기"
                style={{ ...ghostBtn, height: 26, padding: "0 8px", opacity: CATEGORY_REORDER_LOCKED || idx <= 0 ? 0.4 : 1, cursor: CATEGORY_REORDER_LOCKED || idx <= 0 ? "not-allowed" : "pointer" }}>
                <ChevronLeft size={13} />
              </button>
              <button type="button" disabled={CATEGORY_REORDER_LOCKED || idx >= navCategories.length - 1} onClick={() => moveCategory(tab, 1)} aria-label="뒤로 옮기기"
                style={{ ...ghostBtn, height: 26, padding: "0 8px", opacity: CATEGORY_REORDER_LOCKED || idx >= navCategories.length - 1 ? 0.4 : 1, cursor: CATEGORY_REORDER_LOCKED || idx >= navCategories.length - 1 ? "not-allowed" : "pointer" }}>
                <ChevronRight size={13} />
              </button>
              <span>메뉴 순서 {idx + 1} / {navCategories.length}</span>
              {CATEGORY_REORDER_LOCKED && (
                <span title="개발팀 권한이 필요해요" style={{ display: "inline-flex", alignItems: "center", gap: 4 }}><Lock size={12} /> 순서 바꾸기는 개발팀 권한이 필요해요</span>
              )}
            </div>

            {/* 타겟 독자 · AI 페르소나 */}
            <SettingsCard title="타겟 독자 · AI 페르소나" defaultOpen dirty={dirty.persona} summary={`프리셋 ${(current.presets ?? []).length}개`}>
              <p style={{ ...label, margin: "0 0 6px" }}>타겟 독자</p>
              <input value={current.audience} onChange={(e) => update({ audience: e.target.value })} style={{ ...inputStyle, width: "100%", boxSizing: "border-box", marginBottom: 14 }} />

              <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
                <Sparkles size={14} style={{ color: "var(--on-surface-variant)" }} />
                <span style={label}>AI 페르소나 프롬프트</span>
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center", marginBottom: 8 }}>
                {(current.presets ?? []).map((preset, i) => {
                  const on = current.persona === preset.prompt;
                  return (
                    <div key={i} style={{ display: "inline-flex", alignItems: "center", borderRadius: 20, overflow: "hidden", background: on ? "var(--primary)" : "var(--surface-container-highest)" }}>
                      <button type="button" onClick={() => update({ persona: preset.prompt })}
                        style={{ padding: "5px 12px", fontSize: 12, fontWeight: 600, background: "transparent", border: "none", cursor: "pointer", color: on ? "var(--color-on-fill)" : "var(--on-surface-variant)" }}>
                        {preset.label}
                      </button>
                      <button type="button" onClick={() => removePreset(i)} title="프리셋 삭제" aria-label={`${preset.label} 프리셋 삭제`}
                        style={{ padding: "0 8px 0 2px", display: "flex", alignItems: "center", background: "transparent", border: "none", cursor: "pointer", opacity: on ? 0.7 : 0.5 }}>
                        <X size={11} style={{ color: on ? "var(--color-on-fill)" : "var(--on-surface-variant)" }} />
                      </button>
                    </div>
                  );
                })}
                {!addingPreset && (
                  <button type="button" onClick={() => setAddingPreset(true)}
                    style={{ ...ghostBtn, height: 28, borderRadius: 20, display: "inline-flex", alignItems: "center", gap: 4 }}>
                    <Plus size={11} /> 프리셋 추가
                  </button>
                )}
              </div>

              {addingPreset && (
                <div style={{ display: "flex", flexDirection: "column", gap: 8, padding: 12, borderRadius: 8, marginBottom: 8, background: "var(--surface-container-low)", border: "1px solid var(--surface-container-highest)" }}>
                  <input value={newPresetLabel} onChange={(e) => setNewPresetLabel(e.target.value)} placeholder="버튼 라벨 (예: MICE 전략가)" autoFocus
                    style={{ ...inputStyle, background: "var(--surface-container-lowest)" }} />
                  <textarea value={newPresetPrompt} onChange={(e) => setNewPresetPrompt(e.target.value)} rows={3}
                    placeholder="이 프리셋을 클릭하면 채워질 페르소나 프롬프트를 작성하세요"
                    style={{ ...textareaStyle, background: "var(--surface-container-lowest)", resize: "none" }} />
                  <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                    <button type="button" onClick={() => { setAddingPreset(false); setNewPresetLabel(""); setNewPresetPrompt(""); }} style={ghostBtn}>취소</button>
                    <button type="button" onClick={addPreset} disabled={!newPresetLabel.trim() || !newPresetPrompt.trim()}
                      style={{ ...ghostBtn, border: "none", background: "var(--primary)", color: "var(--color-on-fill)", display: "inline-flex", alignItems: "center", gap: 4,
                        opacity: !newPresetLabel.trim() || !newPresetPrompt.trim() ? 0.4 : 1 }}>
                      <Check size={11} /> 추가
                    </button>
                  </div>
                </div>
              )}

              <textarea value={current.persona} onChange={(e) => update({ persona: e.target.value })} rows={5} style={textareaStyle} />
              <p style={{ margin: "6px 0 0", fontSize: 12, color: "var(--on-surface-variant)" }}>
                이 프롬프트가 <strong>{tab}</strong> 카테고리 기사의 AI 생성에 쓰여요.
              </p>
              <SaveRow dirty={dirty.persona} saving={saving === `persona:${tab}`} saved={justSaved === `persona:${tab}`} onSave={savePersona} />
            </SettingsCard>

            {/* 강조 키워드 */}
            <SettingsCard title="강조 키워드" dirty={dirty.keywords} summary={`${current.keywords.length}개`}>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
                {current.keywords.length === 0 && <span style={{ fontSize: 12, color: "var(--on-surface-variant)" }}>아직 키워드가 없어요.</span>}
                {current.keywords.map((kw, i) => (
                  <span key={kw} style={{ display: "inline-flex", alignItems: "center", gap: 2, padding: "2px 6px 2px 8px", borderRadius: 20, fontSize: 12, fontWeight: 500, background: "var(--surface-container-highest)", color: "var(--on-surface)" }}>
                    <button type="button" onClick={() => moveKeyword(i, -1)} disabled={i === 0} title="왼쪽으로"
                      style={{ background: "transparent", border: "none", padding: "0 1px", display: "flex", cursor: i === 0 ? "default" : "pointer", opacity: i === 0 ? 0.25 : 0.6 }}><ChevronLeft size={12} /></button>
                    <span style={{ padding: "0 4px" }}>{kw}</span>
                    <button type="button" onClick={() => moveKeyword(i, 1)} disabled={i === current.keywords.length - 1} title="오른쪽으로"
                      style={{ background: "transparent", border: "none", padding: "0 1px", display: "flex", cursor: i === current.keywords.length - 1 ? "default" : "pointer", opacity: i === current.keywords.length - 1 ? 0.25 : 0.6 }}><ChevronRight size={12} /></button>
                    <button type="button" onClick={() => update({ keywords: current.keywords.filter((k) => k !== kw) })} title="삭제"
                      style={{ background: "transparent", border: "none", padding: "0 1px", display: "flex", cursor: "pointer" }}><X size={11} style={{ color: "var(--on-surface-variant)" }} /></button>
                  </span>
                ))}
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <input value={newKeyword} onChange={(e) => setNewKeyword(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addKeyword()}
                  placeholder="키워드 입력 후 Enter" style={{ ...inputStyle, flex: 1 }} />
                <button type="button" onClick={addKeyword} aria-label="키워드 추가"
                  style={{ ...ghostBtn, height: 34, width: 34, padding: 0, display: "inline-flex", alignItems: "center", justifyContent: "center" }}><Plus size={14} /></button>
              </div>
              <SaveRow dirty={dirty.keywords} saving={saving === `keywords:${tab}`} saved={justSaved === `keywords:${tab}`} onSave={saveKeywords} />
            </SettingsCard>

            {/* 레벨별 AI 작성 지침 */}
            <SettingsCard title="레벨별 AI 작성 지침" dirty={dirty.levels} summary="Beginner · Intermediate · Advanced">
              <p style={{ margin: "0 0 10px", fontSize: 12, color: "var(--on-surface-variant)" }}>
                <strong>{tab}</strong> 카테고리 기사를 만들 때 레벨별로 적용되는 문체·관점 지침이에요.
              </p>
              <div style={{ display: "flex", gap: 6, marginBottom: 10 }}>
                {LEVELS.map((lv) => (
                  <button key={lv} type="button" onClick={() => setLevelTab(lv)}
                    style={{ padding: "3px 12px", borderRadius: 20, fontSize: 12, cursor: "pointer",
                      border: `1px solid ${levelTab === lv ? "var(--on-surface)" : "var(--surface-container-highest)"}`,
                      background: levelTab === lv ? "var(--on-surface)" : "var(--surface-container-lowest)",
                      color: levelTab === lv ? "var(--surface-container-lowest)" : "var(--on-surface)" }}>
                    {lv}{currentLevels[lv] !== savedLevels[lv] ? " •" : ""}
                  </button>
                ))}
              </div>
              <textarea value={currentLevels[levelTab]} onChange={(e) => updateLevelPrompt(levelTab, e.target.value)} rows={5} style={textareaStyle} />
              <SaveRow dirty={dirty.levels} saving={saving === `levels:${tab}`} saved={justSaved === `levels:${tab}`} onSave={saveLevels} />
            </SettingsCard>

            <button type="button" onClick={() => hideCategory(tab)}
              style={{ marginTop: 6, background: "none", border: "none", padding: 0, fontSize: 12, cursor: "pointer", color: "var(--on-surface-variant)", textDecoration: "underline" }}>
              이 카테고리를 메뉴에서 숨기기 (기사와 설정은 그대로 남아요)
            </button>
          </div>
        )}
      </div>

      <HelpPanel title="큐레이션 설정 가이드" open={helpOpen} onOpenChange={setHelpOpen}>
        <p style={{ margin: "0 0 16px", fontSize: 13, color: "var(--on-surface-variant)" }}>
          AI 큐레이션의 전체 동작 방식을 설정합니다. 카드마다 따로 저장하며, 저장 후 다음 큐레이션 실행부터 반영됩니다.
        </p>

        <Section n={1} title="카테고리">
          <Def term="추가">새 카테고리를 뉴스룸 메뉴에 바로 반영합니다. 저장 버튼이 따로 없어요.</Def>
          <Def term="숨기기">
            메뉴에서만 사라지며, 기사·설정은 DB에 그대로 보존됩니다.
            같은 이름으로 다시 추가하면 기사와 페르소나·키워드 설정이 모두 복원됩니다.
          </Def>
          <Def term="순서">탭 순서가 곧 뉴스룸 메뉴 순서입니다. 순서 바꾸기는 개발팀 권한이 필요합니다.</Def>
        </Section>

        <Section n={2} title="카테고리별 AI 설정">
          <Def term="타겟 독자">카테고리 독자층 설명입니다(AI 생성 방향에 반영).</Def>
          <Def term="AI 페르소나">기사 작성 스타일 프롬프트입니다. 프리셋 버튼으로 빠르게 전환할 수 있습니다.</Def>
          <Def term="강조 키워드">분석 시 우선 언급할 키워드입니다(순서 조정 가능).</Def>
          <Def term="레벨별 지침">Beginner / Intermediate / Advanced 별 문체·관점 지침입니다.</Def>
        </Section>

        <Section n={3} title="현재 품질 기준 (1~10점)">
          <Def term={`${qualityThresholds.auto_publish}점 이상 → 자동 발행`}>
            관련성·완성도가 높은 기사입니다. 큐레이션 직후 뉴스룸에 즉시 게시됩니다.
          </Def>
          <Def term={`${qualityThresholds.staging}~${qualityThresholds.auto_publish - 1}점 → 대기열 (스테이징)`}>
            DB에 저장되지만 비공개 상태입니다. 큐레이션 보드에서 관리자가 직접 발행 여부를 결정합니다.
          </Def>
          <Def term={`${qualityThresholds.staging - 1}점 이하 → 자동 폐기`}>
            관련성이 낮거나 품질이 미달인 기사입니다. DB에 저장되지 않고 즉시 삭제되므로 복원 불가합니다.
          </Def>
          <p style={{ fontSize: 11, color: "var(--on-surface-variant)", margin: "4px 0 0" }}>
            ※ 점수는 AI가 수집된 원문의 주제 적합성·정보 밀도·독창성을 종합 평가합니다. 슬라이더로 기준을 조정하면 다음 큐레이션부터 적용됩니다.
          </p>
        </Section>

        <Section n={4} title="자동 큐레이션 스케줄">
          <Item text="설정한 요일에 자동으로 AI 큐레이션이 실행됩니다." />
          <Item text="Vercel Hobby 플랜 특성상 실행 시각은 최대 1시간 오차가 있을 수 있습니다." />
          <Item text="스케줄 OFF 시에도 큐레이션 보드에서 수동 실행할 수 있습니다." />
        </Section>
      </HelpPanel>
    </div>
  );
}

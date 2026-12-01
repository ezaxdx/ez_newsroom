"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";

import { Loader2, Sparkles, ExternalLink, CheckCircle2 } from "lucide-react";
import HelpPanel, { HelpTrigger, Section, Item, Def } from "@/components/admin/HelpPanel";
import { useTabParam } from "@/lib/useTabParam";

type Tab = "ai" | "manual";

type ArticleFields = {
  title: string;
  summary_short: string;
  content_long: string;
  implications: string;
  image_url: string;
  original_url: string;
  category: string;
  level: string;
  quality_score?: number | null;
  quality_criteria?: {
    relevance: number;
    specificity: number;
    practicality: number;
    source_quality: number;
  } | null;
};

const EMPTY: ArticleFields = {
  title: "",
  summary_short: "",
  content_long: "",
  implications: "",
  image_url: "",
  original_url: "",
  category: "AI",
  level: "Intermediate",
};

const SUMMARY_MAX = 120;

/* ── 레벨 메타 ── */
const LEVELS = ["Beginner", "Intermediate", "Advanced"] as const;

// curation_seen.reason → 관리자에게 보여줄 말 (자동 큐레이션이 원문을 버린 사유)
const COLLECT_REASON_LABEL: Record<string, string> = {
  too_old: "발행 기간이 지남", too_short: "본문이 너무 짧음", fetch_failed: "원문을 못 읽음",
  low_score: "품질 점수 낮음", low_fit: "적합성 낮음", duplicate: "중복 기사", off_topic: "주제 무관",
  admin_rejected: "관리자가 부적합 표시",
};

const LEVEL_META: Record<string, { audience: string; tone: string; tips: string[] }> = {
  Beginner: {
    audience: "업계 입문자 · 비전공자",
    tone: "쉬운 언어, 짧은 문장, 비유 활용",
    tips: ["전문 용어는 괄호 안에 풀어서 설명", "\"왜 중요한가\"를 일상적인 예시로 설명", "문장은 2줄 이내로, 결론을 먼저"],
  },
  Intermediate: {
    audience: "실무 담당자 · 기본 지식 보유자",
    tone: "업계 용어 사용 가능, 실용적 관점",
    tips: ["현장에서 바로 쓸 수 있는 정보 위주", "수치·사례로 신뢰도 강화", "\"그래서 어떻게 하면 되는가\" 중심으로 마무리"],
  },
  Advanced: {
    audience: "전략·기획자 · 의사결정자",
    tone: "심층 분석, 거시적 시각, 논리적 구조",
    tips: ["산업 구조 변화와 경쟁 구도까지 분석", "인과관계와 데이터 중심으로 작성", "\"다음 스텝은 무엇인가\" 전략 시사점 필수"],
  },
};

const fieldStyle: React.CSSProperties = {
  background: "var(--surface-container-lowest)",
  border: "1px solid var(--surface-container-highest)",
  borderRadius: 6,
  color: "var(--on-surface)",
  padding: "9px 12px",
  fontSize: 14,
  width: "100%",
  outline: "none",
  boxSizing: "border-box",
  fontFamily: "inherit",
};
const labelStyle: React.CSSProperties = { fontSize: 12, fontWeight: 600, color: "var(--on-surface-variant)" };
const cardBox: React.CSSProperties = { background: "var(--surface-container-lowest)", border: "1px solid var(--surface-container-highest)", borderRadius: 12 };

/* ── Main page ── */
export default function NewArticlePage() {
  const router = useRouter();
  const [helpOpen, setHelpOpen] = useState(false);
  const [tab, setTab] = useTabParam<Tab>("tab", "ai");
  const [fields, setFields] = useState<ArticleFields>({ ...EMPTY });
  const [categories, setCategories] = useState<string[]>(["AI", "MICE", "TOURISM"]);

  useEffect(() => {
    fetch("/api/admin/categories")
      .then((r) => r.json())
      .then((d) => setCategories(d.categories ?? ["AI", "MICE", "TOURISM"]))
      .catch(console.error);
  }, []);

  // AI tab state
  const [aiUrl, setAiUrl] = useState("");
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState("");
  const [aiGenerated, setAiGenerated] = useState(false);

  // Save state
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [collect, setCollect] = useState<{ status: "discarded" | "no_source"; reason?: string; host: string } | null>(null);
  const [checkOpen, setCheckOpen] = useState(false);
  const [badImg, setBadImg] = useState<string | null>(null); // 불러오지 못했거나 1×1 추적 픽셀인 이미지 주소

  const update = (partial: Partial<ArticleFields>) =>
    setFields((prev) => ({ ...prev, ...partial }));

  async function handleGenerate() {
    if (!aiUrl.trim()) return;
    setAiLoading(true);
    setAiError("");
    setAiGenerated(false);
    try {
      const res = await fetch("/api/generate-article", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: aiUrl.trim(), category: fields.category, level: fields.level }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail ?? data.error ?? "생성 실패");
      setFields((prev) => ({
        ...prev,
        title: data.title ?? prev.title,
        summary_short: data.summary_short ?? prev.summary_short,
        content_long: data.content_long ?? prev.content_long,
        implications: data.implications ?? prev.implications,
        image_url: data.image_url ?? prev.image_url,
        original_url: data.original_url ?? prev.original_url,
        category: data.category ?? prev.category,
        level: data.level ?? prev.level,
        quality_score: data.quality_score ?? null,
        quality_criteria: data.quality_criteria ?? null,
      }));
      setAiGenerated(true);
    } catch (e: unknown) {
      setAiError(e instanceof Error ? e.message : "오류 발생");
    } finally {
      setAiLoading(false);
    }
  }

  async function handleSave(publish: boolean) {
    if (!fields.title.trim()) { setSaveError("제목을 입력해주세요."); return; }
    setSaving(true);
    setSaveError("");
    try {
      const res = await fetch("/api/save-article", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...fields, is_published: publish }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "저장 실패");
      setSaved(true);
      // 자동 큐레이션이 이 원문을 왜 못 가져왔는지 알려줄 게 있으면 보드로 바로 넘기지 않고 안내를 보여줌
      if (json.collect && json.collect.status !== "has_source") setCollect(json.collect);
      else setTimeout(() => router.push("/admin"), 1200);
    } catch (e: unknown) {
      setSaveError(e instanceof Error ? e.message : "저장 실패");
    } finally {
      setSaving(false);
    }
  }

  // 저장 전 확인 — 비어 있어도 저장은 막지 않고(제목만 필수) 알려 준다
  const summaryLen = fields.summary_short.trim().length;
  const hasImage = !!fields.image_url.trim() && badImg !== fields.image_url;
  const checks = [
    { key: "title", short: "제목", ok: !!fields.title.trim(), label: fields.title.trim() ? "제목이 있어요" : "제목이 비어 있어요 (필수)" },
    { key: "summary", short: "요약", ok: summaryLen > 0 && summaryLen <= SUMMARY_MAX, label: summaryLen === 0 ? "요약이 비어 있어요" : summaryLen > SUMMARY_MAX ? `요약이 ${summaryLen}자예요 (${SUMMARY_MAX}자 이내 권장)` : "요약 길이가 알맞아요" },
    { key: "implications", short: "시사점", ok: !!fields.implications.trim(), label: fields.implications.trim() ? "시사점이 있어요" : "시사점이 비어 있어요" },
    { key: "image", short: "이미지", ok: hasImage, label: hasImage ? "이미지가 연결됐어요" : fields.image_url.trim() ? "이미지를 불러오지 못했어요" : "이미지가 없어요 (선택)" },
  ];
  const okCount = checks.filter((c) => c.ok).length;

  function handlePublish() {
    const missing = checks.filter((c) => !c.ok).map((c) => c.short);
    const msg = `바로 발행하면 뉴스룸에 즉시 공개돼요.${missing.length ? `\n\n확인이 필요한 항목: ${missing.join(", ")}` : ""}\n\n발행할까요?`;
    if (!window.confirm(msg)) return;
    void handleSave(true);
  }

  const showForm = tab === "manual" || aiGenerated || !!fields.title;
  const meta = LEVEL_META[fields.level];

  return (
    <div className="p-8" style={{ maxWidth: 1280 }}>
      <style>{`
        .article-grid { display: grid; grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr); gap: 16px; align-items: start; }
        .article-side { position: sticky; top: 12px; }
        @media (max-width: 1100px) { .article-grid { grid-template-columns: minmax(0, 1fr); } .article-side { position: static; } }
        .level-tip { position: relative; display: inline-flex; }
        .level-tip-body { display: none; position: absolute; left: 0; top: calc(100% + 8px); width: 340px; max-width: 80vw; z-index: 30; padding: 12px 14px; border-radius: 8px; font-size: 12px; line-height: 1.7; background: var(--surface-container-lowest); color: var(--on-surface); border: 1px solid var(--surface-container-highest); box-shadow: 0 8px 24px color-mix(in srgb, var(--on-surface) 12%, transparent); }
        .level-tip:hover .level-tip-body, .level-tip:focus-within .level-tip-body { display: block; }
      `}</style>

      <h1 className="text-xl font-bold tracking-tight m-0 flex items-center gap-2" style={{ marginBottom: 16 }}>기사 작성 <HelpTrigger onClick={() => setHelpOpen(true)} /></h1>

      {/* 탭 */}
      <div style={{ display: "flex", gap: 4, borderBottom: "1px solid var(--surface-container-highest)", marginBottom: 16 }}>
        {(["ai", "manual"] as const).map((t) => (
          <button key={t} type="button" onClick={() => setTab(t)}
            style={{ padding: "8px 14px", fontSize: 14, background: "none", border: "none", cursor: "pointer",
              fontWeight: tab === t ? 600 : 400, color: tab === t ? "var(--on-surface)" : "var(--on-surface-variant)",
              borderBottom: `2px solid ${tab === t ? "var(--on-surface)" : "transparent"}`, marginBottom: -1 }}>
            {t === "ai" ? "AI로 만들기" : "직접 쓰기"}
          </button>
        ))}
      </div>

      {/* 한 줄 설정 바 — 카테고리 · 독자 레벨 · (AI) 원문 URL */}
      <div style={{ ...cardBox, padding: "12px 14px", marginBottom: 16 }}>
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <select aria-label="카테고리" value={fields.category} onChange={(e) => update({ category: e.target.value })} style={{ ...fieldStyle, width: "auto", flexShrink: 0 }}>
            {categories.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>

          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            {LEVELS.map((l) => (
              <button key={l} type="button" onClick={() => update({ level: l })}
                style={{ padding: "5px 12px", borderRadius: 20, fontSize: 12, cursor: "pointer",
                  border: `1px solid ${fields.level === l ? "var(--on-surface)" : "var(--surface-container-highest)"}`,
                  background: fields.level === l ? "var(--on-surface)" : "var(--surface-container-lowest)",
                  color: fields.level === l ? "var(--surface-container-lowest)" : "var(--on-surface)" }}>
                {l}
              </button>
            ))}
            <span className="level-tip" tabIndex={0} aria-label="독자 레벨 안내">
              <span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 20, height: 20, borderRadius: "50%", fontSize: 11, fontWeight: 700, cursor: "help",
                background: "var(--surface-container-high)", color: "var(--on-surface-variant)", border: "1px solid var(--surface-container-highest)" }}>?</span>
              <span className="level-tip-body" role="tooltip">
                {LEVELS.map((l) => (
                  <span key={l} style={{ display: "block", marginBottom: 8, opacity: fields.level === l ? 1 : 0.65 }}>
                    <strong>{l}</strong> · {LEVEL_META[l].audience}<br />
                    <span style={{ color: "var(--on-surface-variant)" }}>{LEVEL_META[l].tone}</span>
                    {fields.level === l && LEVEL_META[l].tips.map((tip) => <span key={tip} style={{ display: "block", color: "var(--on-surface-variant)" }}>· {tip}</span>)}
                  </span>
                ))}
              </span>
            </span>
          </span>

          {tab === "ai" && (
            <>
              <input type="url" value={aiUrl} onChange={(e) => setAiUrl(e.target.value)} onKeyDown={(e) => e.key === "Enter" && handleGenerate()}
                placeholder="원문 URL (https://...) — 입력하면 AI가 원문을 분석해 이 레벨에 맞게 작성해요" aria-label="원문 URL"
                style={{ ...fieldStyle, flex: 1, minWidth: 220, width: "auto" }} />
              <button type="button" onClick={handleGenerate} disabled={aiLoading || !aiUrl.trim()}
                style={{ display: "inline-flex", alignItems: "center", gap: 6, height: 38, padding: "0 16px", borderRadius: 6, border: "none", fontSize: 14, fontWeight: 600, flexShrink: 0,
                  background: "var(--primary)", color: "var(--color-on-fill)", cursor: aiLoading || !aiUrl.trim() ? "not-allowed" : "pointer", opacity: aiLoading || !aiUrl.trim() ? 0.5 : 1 }}>
                {aiLoading ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
                {aiLoading ? "생성 중..." : "AI 생성"}
              </button>
            </>
          )}
        </div>

        {tab === "ai" && aiUrl && (
          <a href={aiUrl} target="_blank" rel="noopener noreferrer" className="hover:underline"
            style={{ display: "inline-flex", alignItems: "center", gap: 4, marginTop: 8, fontSize: 12, color: "var(--on-surface-variant)" }}>
            <ExternalLink size={11} /> 원문 열어 보기
          </a>
        )}
        {aiError && <p role="alert" style={{ margin: "8px 0 0", fontSize: 12, padding: "6px 10px", borderRadius: 6, background: "var(--color-danger-bg)", color: "var(--color-danger-fg)" }}>{aiError}</p>}
        {aiGenerated && (
          <p style={{ margin: "8px 0 0", fontSize: 12, display: "flex", alignItems: "center", gap: 6, color: "var(--color-success-fg)" }}>
            <CheckCircle2 size={13} /> AI 생성 완료 ({fields.level} 수준){fields.quality_score != null ? ` · 품질 점수 ${fields.quality_score}점` : ""} — 아래에서 내용을 검토·수정하세요.
          </p>
        )}
      </div>

      {showForm && (
        <div className="article-grid">
          {/* 입력 폼 */}
          <div style={{ ...cardBox, padding: 16, display: "flex", flexDirection: "column", gap: 14 }}>
            <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <span style={labelStyle}>제목</span>
              <input type="text" value={fields.title} onChange={(e) => update({ title: e.target.value })} placeholder="기사 제목" style={fieldStyle} />
            </label>

            <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <span style={{ ...labelStyle, display: "flex" }}>
                요약
                <span style={{ marginLeft: "auto", fontWeight: 400, color: summaryLen > SUMMARY_MAX ? "var(--color-danger-fg)" : "var(--on-surface-variant)" }}>{summaryLen} / {SUMMARY_MAX}자</span>
              </span>
              <textarea rows={3} value={fields.summary_short} onChange={(e) => update({ summary_short: e.target.value })} placeholder="2~3문장 요약" style={{ ...fieldStyle, resize: "vertical" }} />
            </label>

            <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <span style={labelStyle}>상세 내용</span>
              <textarea rows={9} value={fields.content_long} onChange={(e) => update({ content_long: e.target.value })} placeholder="상세 분석 내용" style={{ ...fieldStyle, resize: "vertical" }} />
            </label>

            <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <span style={labelStyle}>시사점</span>
              <textarea rows={4} value={fields.implications} onChange={(e) => update({ implications: e.target.value })} placeholder="업계 담당자를 위한 실행 가능한 인사이트" style={{ ...fieldStyle, resize: "vertical" }} />
            </label>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 12 }}>
              <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <span style={labelStyle}>원문 URL</span>
                <input type="url" value={fields.original_url} onChange={(e) => update({ original_url: e.target.value })} placeholder="https://..." style={fieldStyle} />
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <span style={labelStyle}>이미지 URL (선택)</span>
                <input type="url" value={fields.image_url} onChange={(e) => update({ image_url: e.target.value })} placeholder="https://..." style={fieldStyle} />
              </label>
            </div>
          </div>

          {/* 미리보기 — 뉴스룸에 이렇게 보여요 */}
          <div className="article-side">
            <div style={{ ...cardBox, padding: 14 }}>
              <p style={{ margin: "0 0 10px", fontSize: 13, fontWeight: 700 }}>
                미리보기 <span style={{ fontWeight: 400, color: "var(--on-surface-variant)" }}>· 뉴스룸에 이렇게 보여요</span>
              </p>
              {hasImage ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  key={fields.image_url} src={fields.image_url} alt=""
                  onError={() => setBadImg(fields.image_url)}
                  onLoad={(e) => { if (e.currentTarget.naturalWidth < 5) setBadImg(fields.image_url); }}
                  style={{ width: "100%", aspectRatio: "16 / 9", objectFit: "cover", borderRadius: 8, display: "block", marginBottom: 10, background: "var(--surface-container-high)" }}
                />
              ) : (
                <div style={{ width: "100%", aspectRatio: "16 / 9", borderRadius: 8, marginBottom: 10, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, background: "var(--surface-container-low)", color: "var(--on-surface-variant)" }}>
                  {fields.image_url.trim() ? "이미지를 불러오지 못했어요" : "이미지 URL을 넣으면 여기에 보여요"}
                </div>
              )}
              <span style={{ display: "inline-block", padding: "1px 8px", borderRadius: 4, fontSize: 11, fontWeight: 600, background: "var(--surface-container-high)", color: "var(--on-surface-variant)" }}>
                {fields.category} · {fields.level}
              </span>
              <p style={{ margin: "8px 0 4px", fontSize: 15, fontWeight: 600, lineHeight: 1.4 }}>{fields.title.trim() || "제목이 여기에 보여요"}</p>
              <p style={{ margin: 0, fontSize: 13, lineHeight: 1.6, color: "var(--on-surface-variant)" }}>{fields.summary_short.trim() || "요약이 여기에 보여요."}</p>
              {meta && <p style={{ margin: "10px 0 0", fontSize: 11, color: "var(--on-surface-variant)" }}>독자: {meta.audience}</p>}
            </div>
          </div>
        </div>
      )}

      {collect && (
        <div className="mt-4 p-4 rounded-lg text-sm" style={{ ...cardBox, borderRadius: 8, color: "var(--on-surface)" }}>
          <p className="m-0 mb-1 font-semibold">{fields.category === "EZPMP" ? "저장됐습니다" : "이 기사는 좋은 기사 예시로 학습됐습니다"}</p>
          <p className="m-0 mb-3 text-xs" style={{ color: "var(--on-surface-variant)" }}>
            {collect.status === "discarded"
              ? `자동 큐레이션이 이 원문을 수집했지만 "${COLLECT_REASON_LABEL[collect.reason ?? ""] ?? collect.reason}" 사유로 버렸습니다. 이번 학습으로 비슷한 기사는 앞으로 덜 버려지게 됩니다.`
              : `이 매체(${collect.host})를 직접 수집하는 소스가 없습니다. 키워드 검색으로 잡히지 않으면 비슷한 기사도 수집되지 않으니, 자주 쓰는 매체라면 소스 관리에서 추가해 주세요.`}
          </p>
          <div className="flex gap-2">
            <button onClick={() => router.push("/admin")} className="h-9 px-4 rounded-md text-xs font-semibold"
              style={{ background: "var(--primary)", color: "var(--color-on-fill)", border: "none", cursor: "pointer" }}>큐레이션 보드로</button>
            {collect.status === "no_source" && (
              <button onClick={() => router.push("/admin/rss")} className="h-9 px-4 rounded-md text-xs font-semibold"
                style={{ background: "var(--surface-container-highest)", color: "var(--on-surface)", border: "none", cursor: "pointer" }}>소스 관리로</button>
            )}
          </div>
        </div>
      )}

      {/* 아래 고정 바 — 저장 전 확인 + 저장 */}
      {showForm && (
        <div style={{ position: "sticky", bottom: 0, zIndex: 20, marginTop: 16, ...cardBox, borderRadius: 10, padding: "10px 14px", display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <div style={{ position: "relative" }}>
            <button type="button" onClick={() => setCheckOpen((o) => !o)} aria-expanded={checkOpen}
              style={{ height: 32, padding: "0 12px", borderRadius: 6, fontSize: 13, fontWeight: 600, cursor: "pointer", border: "1px solid var(--surface-container-highest)",
                background: okCount === checks.length ? "var(--color-success-bg)" : "var(--color-warning-bg)",
                color: okCount === checks.length ? "var(--color-success-fg)" : "var(--color-warning-fg)" }}>
              저장 전 확인 {okCount}/{checks.length} {checkOpen ? "▾" : "▴"}
            </button>
            {checkOpen && (
              <div style={{ position: "absolute", bottom: "calc(100% + 8px)", left: 0, width: 340, maxWidth: "80vw", padding: "6px 12px", borderRadius: 8, background: "var(--surface-container-lowest)", border: "1px solid var(--surface-container-highest)", boxShadow: "0 8px 24px color-mix(in srgb, var(--on-surface) 12%, transparent)" }}>
                {checks.map((c, i) => (
                  <div key={c.key} style={{ padding: "7px 0", borderTop: i === 0 ? "none" : "1px solid var(--surface-container-high)", fontSize: 12, fontWeight: c.ok ? 400 : 600, color: c.ok ? "var(--on-surface-variant)" : "var(--on-surface)" }}>
                    {c.ok ? "✓" : "!"} {c.label}
                  </div>
                ))}
              </div>
            )}
          </div>
          {saveError && <span role="alert" style={{ fontSize: 12, color: "var(--color-danger-fg)" }}>{saveError}</span>}

          <span style={{ marginLeft: "auto", display: "inline-flex", gap: 8 }}>
            <button type="button" onClick={() => handleSave(false)} disabled={saving || saved}
              style={{ height: 36, padding: "0 16px", borderRadius: 6, fontSize: 14, fontWeight: 600, border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-lowest)", color: "var(--on-surface)",
                cursor: saving || saved ? "not-allowed" : "pointer", opacity: saving || saved ? 0.5 : 1 }}>
              대기열에 저장
            </button>
            <button type="button" onClick={handlePublish} disabled={saving || saved}
              style={{ height: 36, padding: "0 18px", borderRadius: 6, fontSize: 14, fontWeight: 600, border: "none", background: "var(--primary)", color: "var(--color-on-fill)",
                cursor: saving || saved ? "not-allowed" : "pointer", opacity: saving || saved ? 0.5 : 1 }}>
              {saving ? "저장 중..." : saved ? "저장 완료 ✓" : "바로 발행"}
            </button>
          </span>
        </div>
      )}

      <HelpPanel title="기사 작성 가이드" open={helpOpen} onOpenChange={setHelpOpen}>
        <p style={{ margin: "0 0 16px", fontSize: 13, color: "var(--on-surface-variant)" }}>
          AI로 만들거나 직접 써서 기사를 개별 등록합니다.
        </p>

        <Section n={1} title="AI로 만들기">
          <Item text="카테고리와 독자 레벨을 고르고 원문 URL을 넣으면 Gemini가 제목·요약·분석·시사점을 자동 생성합니다." />
          <Item text="생성 후 내용을 직접 수정할 수 있고, 오른쪽 미리보기에서 뉴스룸에 보이는 모습을 확인합니다." />
        </Section>

        <Section n={2} title="직접 쓰기">
          <Item text="제목, 요약(120자 이내), 상세 내용, 시사점을 직접 입력합니다." />
          <Item text="이미지 URL, 원문 URL은 선택 입력입니다." />
        </Section>

        <Section n={3} title="저장">
          <Item text="대기열에 저장: 비공개 상태로 저장되고, 큐레이션 보드에서 발행 여부를 정합니다." />
          <Item text="바로 발행: 확인창을 거친 뒤 뉴스룸에 즉시 공개됩니다." />
          <Item text="아래 '저장 전 확인'에서 비어 있는 항목을 볼 수 있습니다. 제목만 필수이고 나머지는 알림이에요." />
        </Section>

        <Section n={4} title="레벨 기준">
          <Def term="Beginner">업계 입문자 대상, 배경지식 없이 이해 가능합니다.</Def>
          <Def term="Intermediate">실무 담당자 대상, 기본 지식 보유자를 가정합니다.</Def>
          <Def term="Advanced">전략·기획자 대상, 심층 분석입니다.</Def>
        </Section>
      </HelpPanel>
    </div>
  );
}

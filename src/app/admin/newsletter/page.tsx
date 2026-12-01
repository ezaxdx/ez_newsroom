"use client";

import React, { useState, useEffect, useRef, useMemo } from "react";
import { Trash2, ToggleLeft, ToggleRight, Plus, Loader2, Sparkles, CheckCircle, XCircle, ExternalLink, Download, Settings } from "lucide-react";
import NewsletterSchedule from "@/components/admin/NewsletterSchedule";
import HelpPanel, { HelpTrigger, Section, Item, Indent, Note } from "@/components/admin/HelpPanel";
import SectionInfoModal from "@/components/admin/SectionInfoModal";
import PickImagePanel from "@/components/admin/PickImagePanel";
import CropCriteriaCard from "@/components/admin/CropCriteriaCard";
import { useTabParam } from "@/lib/useTabParam";
import { extractContacts, type ParsedContact } from "@/lib/subscriber-excel";
import { DEFAULT_EDITORIAL_PROMPT } from "@/lib/editorial-prompt";
import { SITE_URL, newsletterSubject } from "@/lib/config";

// 오픈 트래킹 픽셀은 2026-07-30 발송분부터 심어짐 — 그 이전 호는 오픈수가 0이어도 "안 열어봄"이 아니라 "측정 자체가 안 됨"
const OPEN_TRACKING_SINCE = new Date("2026-07-30T00:00:00+09:00");

const EDITORIAL_HIGHLIGHT_DEFAULT = "#fff59d"; // 형광펜 기본색 (연노랑)

type Subscriber = {
  id: string;
  email: string;
  name: string | null;
  is_active: boolean;
  created_at: string;
  unsubscribed_at: string | null;
};

type Issue = {
  id: string;
  vol_number: number;
  editorial_text: string | null;
  status: "draft" | "sending" | "sent" | "partial" | "failed" | string;
  total_sent: number;
  total_failed: number;
  target_count: number | null;
  html_content: string | null;
  sent_at: string | null;
  created_at: string;
  opened_count: number;
  newsletter_schedules?: { scheduled_at: string; status: string } | { scheduled_at: string; status: string }[] | null;
};

type SendLog = { id: string; email: string; status: string; error_message: string | null; sent_at: string };
type EventForImage = { id: string; event_name: string; start_date: string; end_date: string | null; venue: string | null; image_url: string | null; website: string | null; is_published: boolean };
type CronSettings = { enabled: boolean; send_days: number[]; send_hour: number; default_editorial: string | null };

type Tab = "send" | "history" | "subscribers" | "gmail" | "settings";

const DAY_LABELS = ["일", "월", "화", "수", "목", "금", "토"];

export default function NewsletterPage() {
  const [rawTab, setTab] = useTabParam<Tab>("tab", "send");
  // Gmail 연동은 설정 탭으로 합쳐졌다 — 예전 주소(?tab=gmail)도 설정 탭으로 연다
  const tab: Tab = rawTab === "gmail" ? "settings" : rawTab;

  // ── Send tab state ──
  const [editorialText, setEditorialText] = useState("");
  // 인사말 서식(정렬·글씨크기·글씨체) 툴바 — contentEditable은 React가 매 렌더마다 innerHTML을
  // 덮어쓰면 커서가 튀므로 비제어(uncontrolled)로 두고, 외부에서 값이 바뀔 때만(AI 생성 등) 수동 동기화
  const editorialRef = useRef<HTMLDivElement>(null);
  const editorialOwnValueRef = useRef(""); // 에디터 자신의 입력으로 마지막에 반영된 값 — 이 값과 다를 때만 innerHTML 강제 동기화
  const editorialLastRangeRef = useRef<Range | null>(null); // 툴바(select 등) 클릭으로 포커스가 빠지기 전 선택 영역 캐시
  const [editorialFocused, setEditorialFocused] = useState(false);
  const [skipEzpmp, setSkipEzpmp] = useState(false);
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [previewMeta, setPreviewMeta] = useState<{ vol_number: number; send_date: string; featured_ids: string[] } | null>(null);
  const previewRevision = useRef(0);
  // 미리보기는 입력(인사말·헤더·EZPMP 제외·Pick 이미지)이 바뀌면 자동으로 다시 만든다.
  // 마지막으로 성공한 미리보기가 어떤 입력으로 만들어졌는지(previewDoneKey)와 지금 입력을 비교해 "오래된 미리보기"를 알아낸다.
  const [previewDoneKey, setPreviewDoneKey] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewNonce, setPreviewNonce] = useState(0); // Pick 이미지처럼 서버 쪽 값이 바뀌었을 때 올려서 다시 만들게 함
  const [pickStatus, setPickStatus] = useState<{ loading: boolean; needsCheck: number; yearWarnings: number }>({ loading: true, needsCheck: 0, yearWarnings: 0 });
  const [checkOpen, setCheckOpen] = useState(false);       // 하단 "발송 전 확인" 목록
  const [bigPreview, setBigPreview] = useState(false);     // PC 크기로 크게 보기
  const [contentOpen, setContentOpen] = useState(false);   // 콘텐츠 섹션 펼치기
  const [contentGroups, setContentGroups] = useState<{ news: { key: string; label: string; titles: string[] }[]; picks: string[]; upcoming: { name: string; start: string; end: string | null }[] } | null>(null);
  // 서버 쪽 값(배너·헤더 이미지 목록·행사 이미지 등)이 바뀌었으니 미리보기를 다시 만들어 달라는 신호
  function invalidatePreview() { setPreviewNonce((n) => n + 1); }
  const [subjectOverride, setSubjectOverride] = useState(""); // 비워두면 기본 제목([EZ Letter] Vol.N · 날짜) 그대로 발송
  const [headerImages, setHeaderImages] = useState<{ label: string; url: string; flap_url?: string; box_color?: string }[]>([{ label: "기본", url: "/images/ez-letter-header.png" }]);
  const [headerImageLabel, setHeaderImageLabel] = useState("기본");
  const [newHeaderLabel, setNewHeaderLabel] = useState("");
  const [newHeaderFile, setNewHeaderFile] = useState<File | null>(null);
  const [newHeaderFlapFile, setNewHeaderFlapFile] = useState<File | null>(null);
  const [newHeaderBoxColor, setNewHeaderBoxColor] = useState("");
  const [addingHeaderImage, setAddingHeaderImage] = useState(false);
  const [addHeaderImageError, setAddHeaderImageError] = useState<string | null>(null);
  const selectedHeaderImage = headerImages.find((h) => h.label === headerImageLabel) ?? headerImages[0];
  const previewInputKey = useMemo(
    () => JSON.stringify([editorialText, skipEzpmp, selectedHeaderImage.url, selectedHeaderImage.flap_url ?? "", selectedHeaderImage.box_color ?? "", previewNonce]),
    [editorialText, skipEzpmp, selectedHeaderImage.url, selectedHeaderImage.flap_url, selectedHeaderImage.box_color, previewNonce],
  );
  const previewStale = previewDoneKey !== previewInputKey;
  useEffect(() => {
    if (tab !== "send") return;
    // 인사말을 치는 동안은 서버를 계속 부르지 않도록 잠깐 기다렸다가 만든다(처음 한 번은 바로)
    const t = setTimeout(() => { void refreshPreview(previewInputKey); }, previewDoneKey === null ? 200 : 1800);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, previewInputKey]);
  const [previewing, setPreviewing] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendElapsed, setSendElapsed] = useState(0);
  const sendTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [sendResult, setSendResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [sendProgress, setSendProgress] = useState<{ totalSent: number; targetCount: number; remainingCount: number; round: number } | null>(null);
  const [activeCount, setActiveCount] = useState<number | null>(null);

  // ── 하단 상시 배너 (발송마다 고르는 게 아니라 켜두면 계속 노출되는 단일 설정) ──
  const [bannerOpen, setBannerOpen] = useState(false);
  const [bannerLoaded, setBannerLoaded] = useState(false);
  const [bannerEnabled, setBannerEnabled] = useState(false);
  const [bannerImageUrl, setBannerImageUrl] = useState("");
  const [bannerLinkUrl, setBannerLinkUrl] = useState("");
  const [bannerFile, setBannerFile] = useState<File | null>(null);
  const [bannerUploading, setBannerUploading] = useState(false);
  const [bannerSaving, setBannerSaving] = useState(false);
  const [bannerSaved, setBannerSaved] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);

  // ── Subscribers tab state ──
  const [subscribers, setSubscribers] = useState<Subscriber[]>([]);
  const [subLoading, setSubLoading] = useState(false);
  const [newEmail, setNewEmail] = useState("");
  const [newName, setNewName] = useState("");
  const [addingSubscriber, setAddingSubscriber] = useState(false);
  const [subError, setSubError] = useState<string | null>(null);

  // ── History tab state ──
  const [issues, setIssues] = useState<Issue[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const HISTORY_STATUSES = ["sent", "partial", "sending", "failed", "draft", "scheduled", "cancelled"] as const;
  const HISTORY_STATUS_LABELS: Record<string, string> = { sent: "발송완료", partial: "일부발송", sending: "발송중", failed: "실패", draft: "임시저장", scheduled: "예약대기", cancelled: "취소·중지" };
  const [historyStatusFilter, setHistoryStatusFilter] = useState<Set<string>>(new Set(HISTORY_STATUSES));
  const [historyDateFrom, setHistoryDateFrom] = useState<string>(""); // "YYYY-MM-DD" or ""
  const [historyDateTo, setHistoryDateTo] = useState<string>("");
  const [historyShowAll, setHistoryShowAll] = useState(false); // 날짜 미지정 시 기본 "최근 2주"만 보여줌 → 더보기로 해제
  const [helpOpen, setHelpOpen] = useState(false);
  const [statusDropdownOpen, setStatusDropdownOpen] = useState(false);
  const statusDropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (statusDropdownRef.current && !statusDropdownRef.current.contains(e.target as Node)) {
        setStatusDropdownOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // ── 이력 탭 - 실패 로그 ──
  const [selectedIssue, setSelectedIssue] = useState<Issue | null>(null);
  const [issueLogs, setIssueLogs] = useState<SendLog[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);

  // ── 수신자 탭 - 선택 삭제 ──
  const [selectedSubIds, setSelectedSubIds] = useState<Set<string>>(new Set());
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [bulkDeactivating, setBulkDeactivating] = useState(false);
  const [bulkActivating, setBulkActivating] = useState(false);

  // ── 수신자 탭 - 명단 기록(전체 삭제 시 스냅샷) ──
  type SubscriberSnapshot = { id: string; snapshot_date: string; total_count: number; unsubscribed_count: number };
  const [showSnapshotModal, setShowSnapshotModal] = useState(false);
  const [snapshots, setSnapshots] = useState<SubscriberSnapshot[]>([]);
  const [snapshotsLoading, setSnapshotsLoading] = useState(false);

  // ── 수신자 탭 - 엑셀 업로드 ──
  const excelFileRef = useRef<HTMLInputElement>(null);
  const [excelUploading, setExcelUploading] = useState(false);
  const [excelResult, setExcelResult] = useState<{ inserted: number; skipped: number; duplicates: string[]; deactivated?: number } | null>(null);
  // 엑셀을 올리면 바로 저장하지 않고 인식 결과를 먼저 보여줌 — 사내 연락망처럼 양식이 다른 파일도 그대로 쓸 수 있게
  const [excelPreview, setExcelPreview] = useState<{ fileName: string; contacts: ParsedContact[]; sheets: { name: string; count: number }[]; skipped: string[]; excluded: ParsedContact[]; noEmail?: string[]; duplicates?: string[] } | null>(null);
  const [deactivateMissing, setDeactivateMissing] = useState(false);
  // 정규직만 발송 — 사내 연락망에서 직급 뒤에 ^ 가 붙은 인원(인턴·계약직 등)은 기본으로 제외
  const [excludeCaret, setExcludeCaret] = useState(true);

  // ── AI 인사말 생성 ──
  const [generatingEditorial, setGeneratingEditorial] = useState(false);
  const [editorialError, setEditorialError] = useState<string | null>(null);
  // AI 인사말 프롬프트 설정 (비어 있으면 기본값 사용)
  const [promptOpen, setPromptOpen] = useState(false);
  const [promptText, setPromptText] = useState("");
  const [promptSaving, setPromptSaving] = useState(false);
  const [promptMsg, setPromptMsg] = useState<string | null>(null);
  async function savePrompt(value: string) {
    setPromptSaving(true); setPromptMsg(null);
    try {
      const res = await fetch("/api/admin/newsletter/cron-settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ editorial_prompt: value.trim() || null }) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json.error) setPromptMsg(`저장 실패: ${json.error ?? res.status} (editorial_prompt 컬럼 SQL을 먼저 실행했는지 확인)`);
      else { setPromptText(value.trim() ? value : DEFAULT_EDITORIAL_PROMPT); setPromptMsg(value.trim() ? "저장했어요. 다음 AI 작성부터 적용됩니다." : "기본 프롬프트로 되돌렸어요."); }
    } catch { setPromptMsg("저장 실패"); }
    setPromptSaving(false);
  }
  // 이번 호 콘텐츠 context (뉴스 제목 + 행사명) - 마운트 시 백그라운드 프리페치
  const [editorialCtx, setEditorialCtx] = useState<{ news_titles: string[]; event_names: string[] } | null>(null);

  // ── 자동 발송 설정 ──
  const [cronSettings, setCronSettings] = useState<CronSettings>({ enabled: false, send_days: [2, 4], send_hour: 10, default_editorial: "" });
  const [cronSaving, setCronSaving] = useState(false);
  const [cronSaved, setCronSaved] = useState(false);
  const [cronOpen, setCronOpen] = useState(false);

  // ── Gmail 연동 상태 ──
  const [gmailStatus, setGmailStatus] = useState<"loading" | "connected" | "disconnected">("loading");
  const [gmailUpdatedAt, setGmailUpdatedAt] = useState<string | null>(null);

  // ── 행사 이미지 관리 ──
  const [imageEditorOpen, setImageEditorOpen] = useState(true); // 매일 쓰는 기능이라 기본으로 펼쳐둠
  const [imageEvents, setImageEvents] = useState<EventForImage[]>([]);
  const [imageEventsLoading, setImageEventsLoading] = useState(false);
  const [imageEdits, setImageEdits] = useState<Record<string, string>>({}); // id → url 편집값
  const [imageSaving, setImageSaving] = useState<Set<string>>(new Set());
  const [imageSaved, setImageSaved] = useState<Set<string>>(new Set());
  const [imageAutoFetching, setImageAutoFetching] = useState<Set<string>>(new Set());

  // ── 이력 로그 모드 ──
  const [logMode, setLogMode] = useState<"all" | "failed">("all");

  // ── 미수신자 조회 + 재발송 ──
  type UnsentEntry = { id: string; email: string; name: string | null; error_message: string | null };
  const [unsentPanel, setUnsentPanel]   = useState<string | null>(null);
  const [unsentMap,   setUnsentMap]     = useState<Record<string, UnsentEntry[]>>({});
  const [unsentLoading, setUnsentLoading] = useState<string | null>(null);
  const [checkedEmails, setCheckedEmails] = useState<Record<string, Set<string>>>({});
  const [resendingId,   setResendingId]   = useState<string | null>(null);
  const [resendResult,  setResendResult]  = useState<Record<string, string>>({});
  const [deactivating,  setDeactivating]  = useState<string | null>(null); // subscriber id
  const [recoveringId,  setRecoveringId]  = useState<string | null>(null);

  const iframeRef = useRef<HTMLIFrameElement>(null);

  // Load active count and subscribers on mount
  useEffect(() => {
    fetchSubscribers();
    fetchCronSettings();
    fetchGmailStatus();
    prefetchEditorialContext();
    fetchSendProgress();
    fetchHeaderImages();
    fetchFooterBanner();
    fetchImageEvents(); // 매일 쓰는 Pick 이미지 관리를 기본으로 펼쳐두므로 처음부터 로드
  }, []);

  async function fetchHeaderImages() {
    try {
      const res = await fetch("/api/admin/newsletter/header-images");
      const json = await res.json();
      if (json.data) setHeaderImages(json.data);
    } catch {
      // 기본값 유지
    }
  }

  async function fetchFooterBanner() {
    try {
      const res = await fetch("/api/admin/newsletter/footer-banner");
      const json = await res.json();
      if (json.data) {
        setBannerEnabled(json.data.enabled === true);
        setBannerImageUrl(json.data.image_url ?? "");
        setBannerLinkUrl(json.data.link_url ?? "");
      }
    } catch {
      // 기본값 유지
    } finally {
      setBannerLoaded(true);
    }
  }

  async function handleSaveFooterBanner(next?: { enabled?: boolean }) {
    setBannerSaving(true);
    setBannerError(null);
    setBannerSaved(false);
    try {
      let image_url = bannerImageUrl;
      if (bannerFile) {
        setBannerUploading(true);
        image_url = await uploadImageFile(bannerFile);
        setBannerImageUrl(image_url);
        setBannerFile(null);
        setBannerUploading(false);
      }
      const enabled = next?.enabled ?? bannerEnabled;
      const res = await fetch("/api/admin/newsletter/footer-banner", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image_url, link_url: bannerLinkUrl, enabled }),
      });
      const json = await res.json();
      if (json.data) {
        setBannerEnabled(json.data.enabled === true);
        setBannerImageUrl(json.data.image_url ?? "");
        setBannerLinkUrl(json.data.link_url ?? "");
        setBannerSaved(true);
        invalidatePreview();
        setTimeout(() => setBannerSaved(false), 2000);
      } else {
        setBannerError(json.error ?? "저장 실패");
      }
    } catch (e) {
      setBannerError(e instanceof Error ? e.message : "저장 실패");
    } finally {
      setBannerSaving(false);
      setBannerUploading(false);
    }
  }

  async function uploadImageFile(file: File): Promise<string> {
    const form = new FormData();
    form.append("file", file);
    const res = await fetch("/api/admin/newsletter/upload-image", { method: "POST", body: form });
    const json = await res.json();
    if (!res.ok || !json.url) throw new Error(json.error ?? "업로드 실패");
    return json.url as string;
  }

  async function handleAddHeaderImage() {
    if (!newHeaderLabel.trim() || !newHeaderFile) return;
    setAddingHeaderImage(true);
    setAddHeaderImageError(null);
    try {
      const url = await uploadImageFile(newHeaderFile);
      const flap_url = newHeaderFlapFile ? await uploadImageFile(newHeaderFlapFile) : undefined;
      const box_color = newHeaderBoxColor.trim() || undefined;

      const res = await fetch("/api/admin/newsletter/header-images", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: newHeaderLabel.trim(), url, ...(flap_url ? { flap_url } : {}), ...(box_color ? { box_color } : {}) }),
      });
      const json = await res.json();
      if (json.data) {
        setHeaderImages(json.data);
        invalidatePreview();
        setNewHeaderLabel("");
        setNewHeaderFile(null);
        setNewHeaderFlapFile(null);
        setNewHeaderBoxColor("");
      } else {
        setAddHeaderImageError(json.error ?? "추가 실패");
      }
    } catch (e) {
      setAddHeaderImageError(e instanceof Error ? e.message : "업로드 실패");
    } finally {
      setAddingHeaderImage(false);
    }
  }

  useEffect(() => {
    if (tab === "history") fetchHistory();
  }, [tab]);

  async function fetchSubscribers() {
    setSubLoading(true);
    try {
      const res = await fetch("/api/admin/newsletter/subscribers");
      const json = await res.json();
      const subs: Subscriber[] = json.data ?? [];
      setSubscribers(subs);
      setActiveCount(subs.filter((s) => s.is_active).length);
    } catch {
      setSubError("수신자 목록을 불러오지 못했습니다.");
    } finally {
      setSubLoading(false);
    }
  }

  async function fetchHistory() {
    setHistoryLoading(true);
    try {
      const supaRes = await fetch("/api/admin/newsletter/history");
      if (supaRes.ok) {
        const json = await supaRes.json();
        setIssues(json.data ?? []);
      }
    } catch {
      // ignore
    } finally {
      setHistoryLoading(false);
    }
  }

  async function fetchGmailStatus() {
    try {
      const res = await fetch("/api/gmail/status");
      const data = await res.json();
      setGmailStatus(data.connected ? "connected" : "disconnected");
      setGmailUpdatedAt(data.updated_at ?? null);
    } catch {
      setGmailStatus("disconnected");
    }
  }

  async function fetchCronSettings() {
    try {
      const res = await fetch("/api/admin/newsletter/cron-settings");
      if (res.ok) {
        const json = await res.json();
        if (json.data) {
          // send_days 배열 우선, 없으면 send_day 단일값 fallback
          const rawDays = json.data.send_days;
          const send_days: number[] = Array.isArray(rawDays) && rawDays.length > 0
            ? rawDays
            : [json.data.send_day ?? 2];
          setCronSettings({
            enabled: json.data.enabled ?? false,
            send_days,
            send_hour: json.data.send_hour ?? 10,
            default_editorial: json.data.default_editorial ?? "",
          });
          setPromptText(json.data.editorial_prompt || DEFAULT_EDITORIAL_PROMPT);
        }
      }
    } catch {
      // ignore
    }
  }

  // 오늘 진행 중인 발송 이어하기
  async function fetchSendProgress() {
    try {
      const res = await fetch("/api/admin/newsletter/send-progress");
      if (!res.ok) return;
      const json = await res.json();
      if (json.progress) {
        const { vol_number, totalSent, targetCount, remainingCount, round } = json.progress;
        setSendProgress({ totalSent, targetCount, remainingCount, round });
        setSendResult({
          ok: true,
          message: remainingCount === 0
            ? `✅ Vol.${vol_number} 발송 완료`
            : `Vol.${vol_number} 발송 중 — ${totalSent}명 완료, 잔여 ${remainingCount}명. 버튼을 눌러 이어서 발송하세요.`,
        });
      }
    } catch {
      // 무시
    }
  }

  // 이번 호 콘텐츠(뉴스 제목 + 행사명)를 미리 가져와 state에 저장
  async function prefetchEditorialContext() {
    try {
      const res = await fetch("/api/admin/newsletter/content");
      if (!res.ok) return;
      const json = await res.json();
      const allNews = [
        ...(json.mice_news ?? []),
        ...(json.tourism_news ?? []),
        ...(json.ezpmp_news ?? []),
        ...(json.ai_news ?? []),
      ] as Array<{ title: string }>;
      const newsTitles = allNews.map((n) => n.title).filter(Boolean);
      const eventNames = (json.featured_events ?? []).map((e: { name: string }) => e.name).filter(Boolean);
      setEditorialCtx({ news_titles: newsTitles, event_names: eventNames });
      const titlesOf = (rows: unknown) => ((rows ?? []) as Array<{ title: string }>).map((n) => n.title).filter(Boolean);
      setContentGroups({
        news: [
          { key: "mice", label: "MICE", titles: titlesOf(json.mice_news) },
          { key: "tourism", label: "관광", titles: titlesOf(json.tourism_news) },
          { key: "ai", label: "AI", titles: titlesOf(json.ai_news) },
          { key: "ezpmp", label: "EZPMP", titles: titlesOf(json.ezpmp_news) },
        ],
        picks: eventNames,
        upcoming: ((json.upcoming_events ?? []) as Array<{ name: string; start_date: string; end_date?: string | null }>).map((e) => ({ name: e.name, start: e.start_date, end: e.end_date ?? null })),
      });
    } catch {
      // 실패해도 fallback(DB 직접 조회)으로 진행됨
    }
  }

  async function handleGenerateEditorial() {
    setGeneratingEditorial(true);
    setEditorialError(null);
    try {
      const res = await fetch("/api/admin/newsletter/generate-editorial", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ context: editorialCtx ?? undefined }),
      });
      const json = await res.json();
      if (res.ok && json.editorial) {
        // AI는 일반 텍스트(줄바꿈 \n)로 응답 — 서식 에디터(HTML)에 줄바꿈이 보이도록 <br>로 변환
        const escaped = (json.editorial as string)
          .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
        setEditorialText(escaped.replace(/\n/g, "<br>"));
        invalidatePreview();
      } else {
        setEditorialError(json.error ?? "AI 생성 실패");
      }
    } catch {
      setEditorialError("네트워크 오류");
    } finally {
      setGeneratingEditorial(false);
    }
  }

  // 인사말 contentEditable은 비제어라 React state와 값이 어긋날 수 있음 — AI 생성 등
  // "에디터 밖에서" editorialText가 바뀐 경우에만 innerHTML을 강제로 덮어써서 동기화.
  // (사용자가 직접 타이핑한 경우는 onInput이 이미 최신값이라 여기서 덮어쓰면 커서가 튐)
  useEffect(() => {
    const el = editorialRef.current;
    if (!el) return;
    if (editorialText !== editorialOwnValueRef.current) {
      el.innerHTML = editorialText;
      editorialOwnValueRef.current = editorialText;
    }
  }, [editorialText]);

  function handleEditorialInput() {
    const el = editorialRef.current;
    if (!el) return;
    editorialOwnValueRef.current = el.innerHTML;
    setEditorialText(el.innerHTML);
    invalidatePreview();
  }

  // 툴바(select 등)를 클릭하면 포커스가 에디터 밖으로 빠지면서 선택 영역이 사라지므로,
  // 에디터 안에서 마지막으로 잡힌 선택 영역을 캐시해뒀다가 서식 적용 직전에 복원
  function captureEditorialSelection() {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || !editorialRef.current) return;
    const range = sel.getRangeAt(0);
    if (editorialRef.current.contains(range.commonAncestorContainer)) {
      editorialLastRangeRef.current = range.cloneRange();
    }
  }

  function restoreEditorialSelection(): Selection | null {
    const el = editorialRef.current;
    const range = editorialLastRangeRef.current;
    if (!el) return null;
    el.focus();
    const sel = window.getSelection();
    if (sel && range) {
      sel.removeAllRanges();
      sel.addRange(range);
    }
    return sel;
  }

  // 선택한 구간을 span으로 감싸 인라인 스타일(글씨크기·글씨체·굵기·하이라이트) 적용.
  // extractContents로 기존 내용(과 그 안의 다른 서식 span들)을 그대로 떼어내 새 span 안에 넣으므로,
  // 굵게 → 기울임처럼 서로 다른 서식을 순서대로 적용해도 앞서 적용한 서식이 사라지지 않고 겹쳐 쌓인다.
  function applyEditorialInlineStyle(style: Partial<CSSStyleDeclaration>) {
    const sel = restoreEditorialSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return;
    const range = sel.getRangeAt(0);
    const span = document.createElement("span");
    Object.assign(span.style, style);
    span.appendChild(range.extractContents());
    range.insertNode(span);
    sel.removeAllRanges();
    const after = document.createRange();
    after.setStartAfter(span);
    after.collapse(true);
    sel.addRange(after);
    handleEditorialInput();
  }

  // 선택한 문구(예: 참여하기)에 링크 삽입 — 주소는 화면에 노출되지 않고 문구 클릭 시 해당 주소로 이동
  function applyEditorialLink() {
    const sel = restoreEditorialSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
      alert("링크를 걸 문구를 먼저 드래그로 선택해주세요.");
      return;
    }
    const input = window.prompt("이동할 주소(URL)를 입력하세요", "https://");
    if (input === null) return;
    // https:// 없이 붙여넣어도 동작하도록 보정, 주소에 섞인 공백·줄바꿈은 제거
    let url = input.replace(/\s+/g, "");
    if (url && !/^https?:\/\//i.test(url)) url = `https://${url}`;
    if (!/^https?:\/\/[^/]+\.[^/]+/i.test(url)) {
      alert("올바른 주소가 아닙니다. 예: https://ezpmp.com/event");
      return;
    }
    const range = sel.getRangeAt(0);
    const a = document.createElement("a");
    a.href = url;
    a.target = "_blank";
    a.appendChild(range.extractContents());
    range.insertNode(a);
    sel.removeAllRanges();
    const after = document.createRange();
    after.setStartAfter(a);
    after.collapse(true);
    sel.addRange(after);
    handleEditorialInput();
  }

  // 선택 구간 안에 이미 하이라이트(배경색)가 있는지 — 시작 지점 기준으로 상위 요소를 훑어 판단
  function isEditorialHighlighted(sel: Selection): boolean {
    const root = editorialRef.current;
    let node: Node | null = sel.getRangeAt(0).startContainer;
    while (node && node !== root) {
      if (node instanceof HTMLElement && node.style.backgroundColor && node.style.backgroundColor !== "transparent") {
        return true;
      }
      node = node.parentNode;
    }
    return false;
  }

  // 선택 구간 안의 모든 요소에서 배경색만 지움(서식 자체는 유지) — 형광펜 두 번째 클릭 시 사용
  function removeEditorialHighlight(sel: Selection) {
    const range = sel.getRangeAt(0);
    const span = document.createElement("span");
    const fragment = range.extractContents();
    const clearBg = (node: Node) => {
      if (node instanceof HTMLElement) node.style.backgroundColor = "";
      node.childNodes.forEach(clearBg);
    };
    clearBg(fragment);
    span.appendChild(fragment);
    range.insertNode(span);

    // 선택 범위가 어떤 서식 span의 내용 전체와 정확히 겹치면, extractContents는 그 span의 텍스트만
    // 뽑아가고 이제 자식이 우리가 넣은 새 span뿐인 빈 조상 span은 배경색을 그대로 지닌 채 남는다
    // (브라우저가 insertNode 과정에서 빈 텍스트 노드를 형제로 남겨둘 수 있어 childNodes.length만으론 판단 못 함).
    // 다른 내용(형제 텍스트 등)이 남아있는 조상은 절대 건드리지 않고, 온전히 비어버린 조상만 위로 올라가며 지운다.
    const hasOnlyEmptySiblings = (el: HTMLElement, keep: Node) =>
      Array.from(el.childNodes).every((n) => n === keep || (n.nodeType === Node.TEXT_NODE && n.textContent === ""));
    const root = editorialRef.current;
    let prev: Node = span;
    let ancestor: Node | null = span.parentNode;
    while (ancestor && ancestor !== root && ancestor instanceof HTMLElement && hasOnlyEmptySiblings(ancestor, prev)) {
      ancestor.style.backgroundColor = "";
      prev = ancestor;
      ancestor = ancestor.parentNode;
    }

    sel.removeAllRanges();
    const after = document.createRange();
    after.setStartAfter(span);
    after.collapse(true);
    sel.addRange(after);
    handleEditorialInput();
  }

  // 형광펜 버튼: 이미 하이라이트된 선택이면 지우고, 아니면 칠한다 (한 번 누르면 칠하고 두 번 누르면 지워짐)
  function toggleEditorialHighlight() {
    const sel = restoreEditorialSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return;
    if (isEditorialHighlighted(sel)) {
      removeEditorialHighlight(sel);
    } else {
      applyEditorialInlineStyle({ backgroundColor: EDITORIAL_HIGHLIGHT_DEFAULT });
    }
  }

  // 정렬은 글자가 아니라 커서가 있는 줄(블록) 전체에 적용
  // root의 자식들을 "줄" 단위로 묶는다 — 엔터는 <br>만 남기게 했으므로(아래 onKeyDown 참고), 보통은
  // <br>로 구분된 "풀린" 텍스트 구간이 한 줄이고, 그중 정렬을 적용한 줄만 자기만의 <div>로 승격됨
  type EditorialLineGroup = { kind: "block"; el: HTMLElement } | { kind: "br"; el: HTMLElement } | { kind: "loose"; nodes: ChildNode[] };
  function getEditorialLineGroups(root: HTMLElement): EditorialLineGroup[] {
    const groups: EditorialLineGroup[] = [];
    let loose: ChildNode[] = [];
    const flushLoose = () => { if (loose.length) { groups.push({ kind: "loose", nodes: loose }); loose = []; } };
    for (const child of Array.from(root.childNodes)) {
      if (child instanceof HTMLElement && child.tagName === "DIV") {
        flushLoose();
        groups.push({ kind: "block", el: child });
      } else if (child instanceof HTMLElement && child.tagName === "BR") {
        flushLoose();
        groups.push({ kind: "br", el: child });
      } else {
        loose.push(child);
      }
    }
    flushLoose();
    return groups;
  }

  // 드래그로 여러 줄에 걸쳐 선택했으면, 그 선택 범위가 걸쳐있는 모든 줄에 정렬을 적용
  // (커서만 있는 경우엔 그 줄 하나에만 적용돼 기존과 동일하게 동작)
  function applyEditorialAlign(align: "left" | "center" | "right") {
    const sel = restoreEditorialSelection();
    const root = editorialRef.current;
    if (!sel || sel.rangeCount === 0 || !root) return;
    const range = sel.getRangeAt(0);
    const groups = getEditorialLineGroups(root);
    let touchedAny = false;
    const brsToRemove = new Set<HTMLElement>();
    groups.forEach((g, i) => {
      if (g.kind === "block") {
        if (range.intersectsNode(g.el)) { g.el.style.textAlign = align; touchedAny = true; }
      } else if (g.kind === "loose" && g.nodes.some((n) => range.intersectsNode(n))) {
        const wrapper = document.createElement("div");
        wrapper.style.textAlign = align;
        root.insertBefore(wrapper, g.nodes[0]);
        g.nodes.forEach((n) => wrapper.appendChild(n));
        touchedAny = true;
        // 새 div 자체가 줄바꿈 역할을 하므로, 원래 그 역할이던 양옆 <br>은 남기면 빈 줄이 생김 — 제거
        const prev = groups[i - 1];
        const next = groups[i + 1];
        if (prev?.kind === "br") brsToRemove.add(prev.el);
        if (next?.kind === "br") brsToRemove.add(next.el);
      }
    });
    brsToRemove.forEach((br) => br.remove());
    if (!touchedAny) root.style.textAlign = align;
    handleEditorialInput();
  }

  // 미리보기를 서버에서 새로 만든다. key = 이 미리보기를 만드는 시점의 입력(previewInputKey).
  // 만드는 동안 더 새로운 요청이 시작되면 이 응답은 버려서, 오래된 내용이 미리보기·발송에 쓰이지 않게 한다.
  async function refreshPreview(key: string) {
    const revision = ++previewRevision.current;
    setPreviewing(true);
    setPreviewError(null);
    try {
      const res = await fetch("/api/admin/newsletter/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          editorial_text: editorialText, dry_run: true, skip_ezpmp: skipEzpmp,
          header_image_url: selectedHeaderImage.url,
          ...(selectedHeaderImage.flap_url ? { editorial_flap_url: selectedHeaderImage.flap_url } : {}),
          ...(selectedHeaderImage.box_color ? { editorial_box_color: selectedHeaderImage.box_color } : {}),
        }),
      });
      const json = await res.json();
      if (revision !== previewRevision.current) return;
      if (res.ok && json.html) {
        setPreviewHtml(json.html);
        setPreviewMeta({ vol_number: json.vol_number, send_date: json.send_date, featured_ids: json.featured_ids ?? [] });
        setPreviewDoneKey(key);
      } else {
        setPreviewError(json.error ?? "미리보기를 만들지 못했어요");
      }
    } catch {
      if (revision === previewRevision.current) setPreviewError("네트워크 오류로 미리보기를 만들지 못했어요");
    } finally {
      if (revision === previewRevision.current) setPreviewing(false);
    }
  }

  // [새로고침] 버튼 — 자동 갱신과 같은 동작을 바로 실행
  async function handlePreview() {
    setSendResult(null);
    await refreshPreview(previewInputKey);
  }

  function goToSection(id: string) {
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
    setCheckOpen(false);
  }

  const BATCH_SIZE = 25; // 서버 BATCH_LIMIT과 동일하게 유지

  async function handleSend() {
    if (previewing) {
      setSendResult({ ok: false, message: "미리보기를 갱신하는 중이에요. 끝난 뒤에 다시 눌러 주세요." });
      return;
    }
    if (!activeCount) {
      setSendResult({ ok: false, message: activeCount === null ? "수신자 수를 불러오는 중입니다. 잠시 후 다시 시도하세요." : "활성 수신자가 없습니다." });
      return;
    }
    // 첫 발송만 confirm
    if (!sendProgress) {
      const totalBatches = Math.ceil(activeCount / BATCH_SIZE);
      const confirmed = window.confirm(
        `${activeCount}명에게 ${BATCH_SIZE}명씩 총 ${totalBatches}회 발송합니다.\n지금 1/${totalBatches}회차를 시작합니다.`
      );
      if (!confirmed) return;
    }

    setSending(true);
    setSendElapsed(0);
    setSendResult(null);
    sendTimerRef.current = setInterval(() => setSendElapsed(s => s + 1), 1000);
    try {
      const res = await fetch("/api/admin/newsletter/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          editorial_text: editorialText,
          dry_run: false,
          skip_ezpmp: skipEzpmp,
          ...(subjectOverride.trim() ? { subject_override: subjectOverride.trim() } : {}),
          header_image_url: selectedHeaderImage.url,
          ...(selectedHeaderImage.flap_url ? { editorial_flap_url: selectedHeaderImage.flap_url } : {}),
          ...(selectedHeaderImage.box_color ? { editorial_box_color: selectedHeaderImage.box_color } : {}),
          // 입력이 바뀐 뒤의 오래된 미리보기(previewStale)는 쓰지 않는다 — 서버가 지금 입력으로 새로 만든다
          ...(previewHtml && previewMeta && !previewStale ? {
            cached_html: previewHtml,
            cached_vol: previewMeta.vol_number,
            cached_send_date: previewMeta.send_date,
            cached_featured_ids: previewMeta.featured_ids,
          } : {}),
        }),
      });
      const json = await res.json();
      if (res.ok) {
        const thisBatchSent = json.this_batch_sent ?? json.total_sent ?? 0;
        const newTotalSent = json.total_sent ?? 0;
        const targetCount = json.target_count ?? activeCount ?? 0;
        const remainingCount = json.remaining_count ?? 0;
        const round = (sendProgress?.round ?? 0) + 1;
        setSendProgress({ totalSent: newTotalSent, targetCount, remainingCount, round });
        const isDone = remainingCount === 0;
        const failedNote = json.total_failed > 0 ? ` (실패 ${json.total_failed}명 — 이력 탭에서 재발송)` : "";
        setSendResult({
          ok: true,
          message: isDone && thisBatchSent === 0
            ? `✅ Vol.${json.vol_number} 이미 전체 발송 완료된 호입니다.`
            : isDone
            ? `✅ Vol.${json.vol_number} 발송 완료 (${thisBatchSent}명)${failedNote}`
            : `${round}회차 완료 (${thisBatchSent}명 발송, 잔여 ${remainingCount}명). 버튼을 눌러 다음 회차를 발송하세요.`,
        });
      } else {
        setSendResult({ ok: false, message: json.error ?? "발송 실패" });
      }
    } catch {
      // 연결이 끊겨도 서버는 발송을 계속했을 수 있음 → 실제 진행상황 조회로 복구
      setSendResult({ ok: false, message: "연결이 끊겼습니다. 실제 발송 상황을 확인하는 중..." });
      await fetchSendProgress();
    } finally {
      if (sendTimerRef.current) { clearInterval(sendTimerRef.current); sendTimerRef.current = null; }
      setSending(false);
    }
  }

  async function handleAddSubscriber(e: React.FormEvent) {
    e.preventDefault();
    if (!newEmail.trim()) return;
    setAddingSubscriber(true);
    setSubError(null);
    try {
      const res = await fetch("/api/admin/newsletter/subscribers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: newEmail.trim(), name: newName.trim() || undefined }),
      });
      const json = await res.json();
      if (res.ok) {
        setNewEmail("");
        setNewName("");
        await fetchSubscribers();
      } else {
        setSubError(json.error ?? "추가 실패");
      }
    } catch {
      setSubError("네트워크 오류");
    } finally {
      setAddingSubscriber(false);
    }
  }

  async function handleToggle(sub: Subscriber) {
    try {
      const res = await fetch(`/api/admin/newsletter/subscribers/${sub.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ is_active: !sub.is_active }),
      });
      if (res.ok) {
        setSubscribers((prev) =>
          prev.map((s) => (s.id === sub.id ? { ...s, is_active: !s.is_active } : s))
        );
        setActiveCount((prev) =>
          prev !== null ? prev + (sub.is_active ? -1 : 1) : null
        );
      }
    } catch {
      // ignore
    }
  }

  async function handleDelete(id: string) {
    if (!window.confirm("이 수신자를 삭제하시겠습니까?")) return;
    try {
      const res = await fetch(`/api/admin/newsletter/subscribers/${id}`, { method: "DELETE" });
      if (res.ok) {
        const deleted = subscribers.find((s) => s.id === id);
        setSubscribers((prev) => prev.filter((s) => s.id !== id));
        setSelectedSubIds((prev) => { const s = new Set(prev); s.delete(id); return s; });
        if (deleted?.is_active) {
          setActiveCount((prev) => (prev !== null ? prev - 1 : null));
        }
      }
    } catch {
      // ignore
    }
  }

  async function handleBulkActivate() {
    if (selectedSubIds.size === 0) return;
    if (!window.confirm(`선택한 ${selectedSubIds.size}명을 활성화하시겠습니까?`)) return;
    setBulkActivating(true);
    try {
      const ids = Array.from(selectedSubIds);
      await Promise.all(ids.map((id) => fetch(`/api/admin/newsletter/subscribers/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ is_active: true }),
      })));
      setSubscribers((prev) => prev.map((s) => ids.includes(s.id) ? { ...s, is_active: true } : s));
      setActiveCount((prev) => prev !== null ? prev + ids.filter(id => !subscribers.find(s => s.id === id)?.is_active).length : null);
      setSelectedSubIds(new Set());
    } catch {
      // ignore
    } finally {
      setBulkActivating(false);
    }
  }

  async function handleBulkDeactivate() {
    if (selectedSubIds.size === 0) return;
    if (!window.confirm(`선택한 ${selectedSubIds.size}명을 비활성화하시겠습니까?`)) return;
    setBulkDeactivating(true);
    try {
      const ids = Array.from(selectedSubIds);
      await Promise.all(ids.map((id) => fetch(`/api/admin/newsletter/subscribers/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ is_active: false }),
      })));
      setSubscribers((prev) => prev.map((s) => ids.includes(s.id) ? { ...s, is_active: false } : s));
      setActiveCount((prev) => prev !== null ? prev - ids.filter(id => subscribers.find(s => s.id === id)?.is_active).length : null);
      setSelectedSubIds(new Set());
    } catch {
      // ignore
    } finally {
      setBulkDeactivating(false);
    }
  }

  async function handleBulkDelete() {
    if (selectedSubIds.size === 0) return;
    if (!window.confirm(`선택한 ${selectedSubIds.size}명을 삭제하시겠습니까?`)) return;
    setBulkDeleting(true);
    try {
      const ids = Array.from(selectedSubIds);
      // 명단 전체 삭제(월별 재업로드 직전)로 판단되면, 삭제 전 총원/수신거부 인원을 스냅샷으로 남김
      const isFullWipe = ids.length === subscribers.length && subscribers.length > 0;
      if (isFullWipe) {
        await fetch("/api/admin/newsletter/subscriber-snapshots", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            total_count: subscribers.length,
            unsubscribed_count: subscribers.filter((s) => s.unsubscribed_at).length,
            unsubscribed_emails: subscribers
              .filter((s) => s.unsubscribed_at)
              .map((s) => ({ email: s.email, name: s.name, unsubscribed_at: s.unsubscribed_at })),
          }),
        }).catch(() => {});
      }
      await Promise.all(ids.map((id) => fetch(`/api/admin/newsletter/subscribers/${id}`, { method: "DELETE" })));
      const deletedActive = subscribers.filter((s) => ids.includes(s.id) && s.is_active).length;
      setSubscribers((prev) => prev.filter((s) => !ids.includes(s.id)));
      setActiveCount((prev) => (prev !== null ? prev - deletedActive : null));
      setSelectedSubIds(new Set());
    } catch {
      // ignore
    } finally {
      setBulkDeleting(false);
    }
  }

  async function openSnapshotModal() {
    setShowSnapshotModal(true);
    setSnapshotsLoading(true);
    try {
      const res = await fetch("/api/admin/newsletter/subscriber-snapshots");
      const json = await res.json();
      setSnapshots(json.data ?? []);
    } finally {
      setSnapshotsLoading(false);
    }
  }

  // 엑셀 읽기 — 시트·열 위치와 상관없이 이메일을 찾아 미리보기를 보여줌 (저장은 "반영" 버튼에서)
  async function handleExcelUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setExcelUploading(true);
    setExcelResult(null);
    setExcelPreview(null);
    setSubError(null);
    try {
      const XLSX = await import("xlsx");
      const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
      const parsed = extractContacts(XLSX, wb);
      if (parsed.contacts.length === 0) {
        setSubError(`이메일을 찾지 못했어요. (확인한 시트: ${wb.SheetNames.join(", ")})`);
      } else {
        setExcelPreview({ fileName: file.name, ...parsed });
        setDeactivateMissing(false);
        setExcludeCaret(true);
      }
    } catch {
      setSubError("파일 파싱 오류");
    } finally {
      setExcelUploading(false);
      e.target.value = "";
    }
  }

  // 미리보기 내용 계산 — 신규 / 이미 등록 / 파일에 없는 기존 수신자(같은 도메인)
  function excelPlan() {
    if (!excelPreview) return null;
    // ^ 표시 인원을 제외하면 "파일에 없는 사람"으로 취급 — 이미 등록돼 있다면 아래 비활성화 대상에 들어감
    const active = excelPreview.contacts.filter((c) => !(excludeCaret && c.excluded));
    const existing = new Map(subscribers.map((s) => [s.email.toLowerCase(), s]));
    const inFile = new Set(active.map((c) => c.email));
    const fresh = active.filter((c) => !existing.has(c.email));
    const domains = new Set(excelPreview.contacts.map((c) => c.email.split("@")[1]));
    const missing = subscribers.filter((s) => s.is_active && !inFile.has(s.email.toLowerCase()) && domains.has(s.email.split("@")[1]?.toLowerCase() ?? ""));
    return { fresh, already: active.length - fresh.length, missing, domains: [...domains], activeCount: active.length };
  }

  async function applyExcelImport() {
    const plan = excelPlan();
    if (!plan || !excelPreview) return;
    setExcelUploading(true);
    setSubError(null);
    try {
      let inserted = 0, skipped = 0, duplicates: string[] = [];
      if (plan.fresh.length > 0) {
        const res = await fetch("/api/admin/newsletter/subscribers/bulk", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ subscribers: plan.fresh.map((c) => ({ email: c.email, name: c.name })) }),
        });
        const json = await res.json();
        if (!res.ok) { setSubError(json.error ?? "업로드 실패"); return; }
        inserted = json.inserted ?? 0; skipped = json.skipped ?? 0; duplicates = json.duplicates ?? [];
      }
      let deactivated = 0;
      if (deactivateMissing && plan.missing.length > 0) {
        await Promise.all(plan.missing.map((s) => fetch(`/api/admin/newsletter/subscribers/${s.id}`, {
          method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ is_active: false }),
        })));
        deactivated = plan.missing.length;
      }
      setExcelResult({ inserted, skipped: skipped + plan.already, duplicates, deactivated });
      setExcelPreview(null);
      await fetchSubscribers();
    } catch {
      setSubError("반영 중 오류가 발생했어요");
    } finally {
      setExcelUploading(false);
    }
  }
  async function autoFetchOgImage(ev: EventForImage) {
    setImageAutoFetching((prev) => new Set(prev).add(ev.id));
    try {
      // 네이버 이미지 검색 우선 + og:image fallback
      const params = new URLSearchParams({ query: ev.event_name });
      if (ev.website) params.set("url", ev.website);
      const res = await fetch(`/api/og-image?${params.toString()}`);
      const data = await res.json();
      if (data.image && !data.image.includes("ez-fallback")) {
        setImageEdits((prev) => ({ ...prev, [ev.id]: data.image }));
      } else {
        alert("이미지를 찾지 못했어요. 직접 URL을 입력해주세요.");
      }
    } catch {
      alert("이미지 자동 수집 실패");
    } finally {
      setImageAutoFetching((prev) => { const s = new Set(prev); s.delete(ev.id); return s; });
    }
  }

  async function fetchIssueLogs(issue: Issue, mode: "all" | "failed") {
    // 이미 같은 이슈 + 같은 모드면 닫기
    if (selectedIssue?.id === issue.id && logMode === mode) {
      setSelectedIssue(null);
      setIssueLogs([]);
      return;
    }
    setSelectedIssue(issue);
    setLogMode(mode);
    setLogsLoading(true);
    try {
      const url = mode === "failed"
        ? `/api/admin/newsletter/logs?issue_id=${issue.id}&status=failed`
        : `/api/admin/newsletter/logs?issue_id=${issue.id}`;
      const res = await fetch(url);
      const json = await res.json();
      setIssueLogs(json.data ?? []);
    } catch {
      setIssueLogs([]);
    } finally {
      setLogsLoading(false);
    }
  }

  // 미수신자 패널 토글 + 조회
  async function toggleUnsentPanel(issue: Issue) {
    if (unsentPanel === issue.id) { setUnsentPanel(null); return; }
    setUnsentPanel(issue.id);
    if (unsentMap[issue.id]) return; // 이미 로드됨
    setUnsentLoading(issue.id);
    try {
      const res = await fetch(`/api/admin/newsletter/resend?issue_id=${issue.id}`);
      const json = await res.json();
      if (res.ok) {
        setUnsentMap(prev => ({ ...prev, [issue.id]: json.unsent ?? [] }));
        // 기본으로 전체 체크
        setCheckedEmails(prev => ({
          ...prev,
          [issue.id]: new Set((json.unsent ?? []).map((u: { email: string }) => u.email)),
        }));
      }
    } catch { /* ignore */ }
    finally { setUnsentLoading(null); }
  }

  function toggleCheck(issueId: string, email: string) {
    setCheckedEmails(prev => {
      const s = new Set(prev[issueId] ?? []);
      if (s.has(email)) {
        s.delete(email);
      } else {
        s.add(email);
      }
      return { ...prev, [issueId]: s };
    });
  }

  function toggleAllCheck(issueId: string, allEmails: string[]) {
    setCheckedEmails(prev => {
      const s = prev[issueId] ?? new Set<string>();
      const allChecked = allEmails.every(e => s.has(e));
      return { ...prev, [issueId]: allChecked ? new Set() : new Set(allEmails) };
    });
  }

  async function handleDeactivate(issueId: string, subscriberId: string, email: string) {
    if (!window.confirm(`${email} 구독자를 비활성화합니다. 계속하시겠습니까?`)) return;
    setDeactivating(subscriberId);
    try {
      const res = await fetch(`/api/admin/newsletter/subscribers/${subscriberId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ is_active: false }),
      });
      if (res.ok) {
        setUnsentMap(prev => ({
          ...prev,
          [issueId]: (prev[issueId] ?? []).filter(u => u.id !== subscriberId),
        }));
        setCheckedEmails(prev => {
          const s = new Set(prev[issueId] ?? []);
          s.delete(email);
          return { ...prev, [issueId]: s };
        });
      }
    } catch { /* ignore */ }
    finally { setDeactivating(null); }
  }

  async function handleResend(issue: Issue) {
    const emails = Array.from(checkedEmails[issue.id] ?? []);
    if (emails.length === 0) { alert("발송할 수신자를 선택해주세요."); return; }
    const confirmed = window.confirm(`Vol.${issue.vol_number} — 선택한 ${emails.length}명에게 재발송합니다.\n계속하시겠습니까?`);
    if (!confirmed) return;

    setResendingId(issue.id);
    setResendResult(prev => ({ ...prev, [issue.id]: "" }));
    try {
      const res = await fetch("/api/admin/newsletter/resend", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ issue_id: issue.id, emails }),
      });
      const json = await res.json();
      if (res.ok) {
        setResendResult(prev => ({
          ...prev,
          [issue.id]: `✅ 재발송 시작 (${json.target_count}명). 잠시 후 이력을 새로고침하세요.`,
        }));
        // 패널 데이터 갱신
        setUnsentMap(prev => { const n = { ...prev }; delete n[issue.id]; return n; });
        setCheckedEmails(prev => { const n = { ...prev }; delete n[issue.id]; return n; });
        await fetchHistory();
      } else {
        setResendResult(prev => ({ ...prev, [issue.id]: `❌ ${json.error ?? "재발송 실패"}` }));
      }
    } catch {
      setResendResult(prev => ({ ...prev, [issue.id]: "❌ 네트워크 오류" }));
    } finally {
      setResendingId(null);
    }
  }

  async function handleRecoverStatus(issue: Issue) {
    if (!window.confirm(`Vol.${issue.vol_number} — 실제 발송 로그 기준으로 상태를 복구합니다. 계속하시겠습니까?`)) return;
    setRecoveringId(issue.id);
    try {
      const res = await fetch("/api/admin/newsletter/recover-status", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ issue_id: issue.id }),
      });
      const json = await res.json();
      if (res.ok) {
        await fetchHistory();
      } else {
        alert(json.error ?? "복구 실패");
      }
    } catch {
      alert("네트워크 오류");
    } finally {
      setRecoveringId(null);
    }
  }

  async function fetchImageEvents() {
    setImageEventsLoading(true);
    try {
      // KST 기준 오늘 날짜
      const todayKST = new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().split("T")[0];
      const ninetyDays = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString().split("T")[0];

      // 최근 2호 featured_event_ids 조회 (이미 발송된 행사 제외용)
      const [eventsRes, historyRes] = await Promise.all([
        fetch(`/api/admin/events?from=${todayKST}&to=${ninetyDays}`),
        fetch("/api/admin/newsletter/history"),
      ]);
      const eventsJson = await eventsRes.json();
      const historyJson = await historyRes.json();

      const sentIssues: Array<{ status: string; featured_event_ids: string[] | null }> =
        (historyJson.data ?? []).filter((i: { status: string }) =>
          i.status === "sent" || i.status === "partial"
        );
      const recentlyFeatured = new Set<string>(
        sentIssues.flatMap(i => i.featured_event_ids ?? [])
      );

      const events: EventForImage[] = (eventsJson.data ?? [])
        .filter((e: EventForImage) => e.is_published && !recentlyFeatured.has(e.id));

      setImageEvents(events);
      const edits: Record<string, string> = {};
      for (const e of events) edits[e.id] = e.image_url ?? "";
      setImageEdits(edits);
    } catch {
      // ignore
    } finally {
      setImageEventsLoading(false);
    }
  }

  async function saveImageUrl(id: string) {
    setImageSaving((prev) => new Set(prev).add(id));
    setImageSaved((prev) => { const s = new Set(prev); s.delete(id); return s; });
    try {
      const res = await fetch("/api/admin/events", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, image_url: imageEdits[id] || null }),
      });
      if (!res.ok) throw new Error("이미지 저장에 실패했습니다. 다시 시도해 주세요.");
      invalidatePreview();
      setImageEvents((prev) => prev.map((e) => e.id === id ? { ...e, image_url: imageEdits[id] || null } : e));
      setImageSaved((prev) => new Set(prev).add(id));
      setTimeout(() => setImageSaved((prev) => { const s = new Set(prev); s.delete(id); return s; }), 2000);
    } catch (err) {
      setSendResult({ ok: false, message: err instanceof Error ? err.message : "이미지 저장 실패" });
    } finally {
      setImageSaving((prev) => { const s = new Set(prev); s.delete(id); return s; });
    }
  }

  async function handleSaveCronSettings() {
    setCronSaving(true);
    setCronSaved(false);
    try {
      const res = await fetch("/api/admin/newsletter/cron-settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled: cronSettings.enabled,
          send_days: cronSettings.send_days,
          send_hour: cronSettings.send_hour,
          default_editorial: cronSettings.default_editorial || null,
        }),
      });
      if (res.ok) {
        setCronSaved(true);
        setTimeout(() => setCronSaved(false), 2000);
      } else {
        const json = await res.json().catch(() => ({}));
        alert(`설정 저장 실패: ${json.error ?? res.status}`);
      }
    } catch {
      alert("설정 저장 중 네트워크 오류가 발생했습니다.");
    } finally {
      setCronSaving(false);
    }
  }

  const tabStyle = (t: Tab): React.CSSProperties => ({
    padding: "8px 16px",
    borderRadius: "6px 6px 0 0",
    border: "none",
    cursor: "pointer",
    fontWeight: tab === t ? 700 : 400,
    fontSize: "14px",
    whiteSpace: "nowrap",
    flexShrink: 0,
    background: tab === t ? "var(--surface-container)" : "transparent",
    color: tab === t ? "var(--on-surface)" : "var(--on-surface-variant)",
    borderBottom: tab === t ? "2px solid var(--primary)" : "2px solid transparent",
    transition: "all 0.15s",
  });

  const cardStyle: React.CSSProperties = {
    background: "var(--surface-container-lowest)",
    border: "1px solid var(--surface-container-highest)",
    borderRadius: "10px",
    padding: "20px",
    marginBottom: "16px",
  };

  // ── 이력 탭 필터 (계속 쌓이는 목록이라 상태 다중선택/날짜범위로 좁혀볼 수 있게) ──
  // 명시적 날짜 필터가 없으면 기본으로 최근 2주만 — "더보기"로 전체 확장
  const twoWeeksAgoStr = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const effectiveDateFrom = historyDateFrom || (historyShowAll ? "" : twoWeeksAgoStr);
  const filteredIssues = issues.filter((i) => {
    // 상태를 전부 해제했으면 "아무것도 안 보임"보다 "필터 없음"으로 취급
    if (historyStatusFilter.size > 0 && !historyStatusFilter.has(i.status)) return false;
    const d = (i.sent_at ?? i.created_at).slice(0, 10);
    if (effectiveDateFrom && d < effectiveDateFrom) return false;
    if (historyDateTo && d > historyDateTo) return false;
    return true;
  });
  const hiddenByDefaultRange = !historyDateFrom && !historyShowAll
    && issues.some((i) => (i.sent_at ?? i.created_at).slice(0, 10) < twoWeeksAgoStr);

  return (
    <div className="px-4 sm:px-8" style={{ paddingTop: 28, paddingBottom: 28, maxWidth: 1280 }}>
      <h1 className="text-xl font-bold tracking-tight m-0 flex items-center gap-2" style={{ marginBottom: 24 }}>
        뉴스레터 관리
        <HelpTrigger onClick={() => setHelpOpen(true)} />
      </h1>

      {/* Tabs (좁은 화면에서 가로 스크롤) */}
      <div style={{ display: "flex", gap: 4, marginBottom: 0, borderBottom: "1px solid var(--surface-container-highest)", overflowX: "auto" }}>
        <button style={tabStyle("send")} onClick={() => setTab("send")}>이번 호 만들기</button>
        <button style={tabStyle("history")} onClick={() => setTab("history")}>이력</button>
        <button style={tabStyle("subscribers")} onClick={() => setTab("subscribers")}>수신자</button>
        <button style={tabStyle("settings")} onClick={() => setTab("settings")}>
          설정
          {gmailStatus === "disconnected" && (
            <span title="Gmail 연동이 필요해요" style={{ marginLeft: 5, display: "inline-block", width: 6, height: 6, borderRadius: "50%", background: "var(--color-danger)", verticalAlign: "middle" }} />
          )}
        </button>
      </div>

      <div style={{ paddingTop: 20 }}>
        {/* ── SEND TAB (이번 호 만들기) ── */}
        {tab === "send" && (
          <div>
            <style>{`
              .issue-grid { display: grid; grid-template-columns: minmax(0, 1fr) 640px; gap: 16px; align-items: start; }
              .issue-side { position: sticky; top: 12px; }
              @media (max-width: 1400px) { .issue-grid { grid-template-columns: minmax(0, 1fr); } .issue-side { position: static; } }
            `}</style>

            <p style={{ margin: "0 0 12px", fontSize: 13, color: "var(--on-surface-variant)" }}>
              {previewMeta ? `Vol.${previewMeta.vol_number} · ${previewMeta.send_date}` : "이번 호"}
              {activeCount !== null && ` · 수신자 ${activeCount}명`}
            </p>

            {sending && (
              <div style={{
                padding: "10px 14px", borderRadius: 6, marginBottom: 16,
                background: "var(--color-info-bg)", color: "var(--color-info-fg)",
                fontSize: 13, fontWeight: 500,
                display: "flex", alignItems: "center", gap: 10,
              }}>
                <Loader2 size={14} style={{ animation: "spin 1s linear infinite", flexShrink: 0 }} />
                <span>
                  발송 중... {sendElapsed}초 경과
                  {activeCount && activeCount > 0 && (
                    <span style={{ marginLeft: 6, fontWeight: 400, color: "var(--color-info-fg)", opacity: 0.8 }}>
                      (예상 소요: {Math.ceil(activeCount * 0.4)}초)
                    </span>
                  )}
                  <span style={{ display: "block", fontSize: 11, marginTop: 2, fontWeight: 400 }}>
                    창을 닫지 마세요. 발송이 완료되면 자동으로 결과가 표시됩니다.
                  </span>
                </span>
              </div>
            )}

            {sendResult && (
              <div style={{
                padding: "10px 14px", borderRadius: 6, marginBottom: 16,
                background: sendResult.ok ? "var(--color-success-bg)" : "var(--color-danger-bg)",
                color: sendResult.ok ? "var(--color-success-fg)" : "var(--color-danger-fg)",
                fontSize: 13, fontWeight: 500,
              }}>
                {sendResult.message}
              </div>
            )}

            <div className="issue-grid">
              <div style={{ minWidth: 0 }}>

                {/* ① 콘텐츠 — 한 줄 요약 + EZPMP 제외 토글, 펼치면 메일 섹션 순서대로 번호 목록 */}
                {(() => {
                  const g = contentGroups;
                  const newsGroups = (g?.news ?? []).filter((x) => !(skipEzpmp && x.key === "ezpmp"));
                  const newsTotal = newsGroups.reduce((n, x) => n + x.titles.length, 0);
                  const sectionLabel = (text: string, count: number) => (
                    <p style={{ margin: "12px 0 4px", fontSize: 12, fontWeight: 700, color: "var(--on-surface)" }}>
                      {text} <span style={{ fontWeight: 400, color: "var(--on-surface-variant)" }}>{count}</span>
                    </p>
                  );
                  const row = (n: number, text: string, right?: string) => (
                    <div key={n + text} style={{ display: "flex", gap: 8, alignItems: "baseline", padding: "2px 0", fontSize: 12, color: "var(--on-surface-variant)" }}>
                      <span style={{ width: 16, flexShrink: 0, textAlign: "right", fontVariantNumeric: "tabular-nums", opacity: 0.7 }}>{n}</span>
                      <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "var(--on-surface)" }} title={text}>{text}</span>
                      {right && <span style={{ flexShrink: 0, fontVariantNumeric: "tabular-nums" }}>{right}</span>}
                    </div>
                  );
                  const fmtDate = (d: string) => (d ? d.slice(5).replace("-", ".") : "");
                  return (
                    <div id="sec-content" style={cardStyle}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                        <p style={{ margin: 0, fontSize: 13, fontWeight: 700 }}>
                          콘텐츠{" "}
                          <span style={{ fontWeight: 400, color: "var(--on-surface-variant)", marginLeft: 6 }}>
                            {g ? `뉴스 ${newsTotal} · Pick ${g.picks.length} · 행사 ${g.upcoming.length}` : "불러오는 중…"}
                          </span>
                        </p>
                        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, cursor: "pointer", userSelect: "none" }}>
                            <input type="checkbox" checked={skipEzpmp} onChange={(e) => setSkipEzpmp(e.target.checked)} />
                            <span style={{ color: skipEzpmp ? "var(--color-danger)" : "var(--on-surface-variant)" }}>EZPMP 섹션 제외</span>
                          </label>
                          <button
                            type="button"
                            onClick={() => setContentOpen((o) => !o)}
                            style={{ background: "none", border: "none", padding: 0, fontSize: 12, color: "var(--on-surface-variant)", cursor: "pointer" }}
                          >
                            {contentOpen ? "접기 ▴" : "자세히 ▾"}
                          </button>
                        </div>
                      </div>
                      {contentOpen && g && (
                        <div style={{ marginTop: 4, maxHeight: 360, overflowY: "auto", paddingRight: 4 }}>
                          {newsGroups.map((x) => (
                            <div key={x.key}>
                              {sectionLabel(`뉴스 · ${x.label}`, x.titles.length)}
                              {x.titles.length === 0
                                ? <p style={{ margin: 0, fontSize: 12, color: "var(--on-surface-variant)" }}>이번 호에 들어갈 기사가 없어요</p>
                                : x.titles.map((t, i) => row(i + 1, t))}
                            </div>
                          ))}
                          {skipEzpmp && <p style={{ margin: "12px 0 0", fontSize: 12, color: "var(--on-surface-variant)" }}>EZPMP 뉴스는 이번 호에서 제외돼요</p>}
                          {sectionLabel("Pick 행사", g.picks.length)}
                          {g.picks.map((t, i) => row(i + 1, t))}
                          {sectionLabel("이번 주 행사", g.upcoming.length)}
                          {g.upcoming.length === 0
                            ? <p style={{ margin: 0, fontSize: 12, color: "var(--on-surface-variant)" }}>이번 주 행사가 없어요</p>
                            : g.upcoming.map((e, i) => row(i + 1, e.name, e.end && e.end !== e.start ? `${fmtDate(e.start)} ~ ${fmtDate(e.end)}` : fmtDate(e.start)))}
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* ② 인사말 */}
                <div id="sec-editorial">
            <div style={cardStyle}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
                <label style={{ fontSize: 13, fontWeight: 600, color: "var(--on-surface-variant)" }}>
                  에디터 인사말
                </label>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <button
                  onClick={handleGenerateEditorial}
                  disabled={generatingEditorial}
                  style={{
                    display: "flex", alignItems: "center", gap: 5,
                    padding: "5px 12px", borderRadius: 6,
                    border: "1px solid var(--color-chart-2)",
                    background: generatingEditorial ? "var(--surface-container)" : "color-mix(in srgb, var(--color-chart-1) 14%, white)",
                    color: "var(--color-chart-2)", fontWeight: 600, fontSize: 12,
                    cursor: generatingEditorial ? "not-allowed" : "pointer",
                    opacity: generatingEditorial ? 0.7 : 1, transition: "all 0.15s",
                  }}
                >
                  {generatingEditorial
                    ? <Loader2 size={12} style={{ animation: "spin 1s linear infinite" }} />
                    : <Sparkles size={12} />}
                  {generatingEditorial ? "생성 중..." : "AI로 작성"}
                </button>
                <button
                  onClick={() => { setPromptOpen((o) => !o); setPromptMsg(null); }}
                  title="AI 인사말 프롬프트 설정"
                  style={{ display: "flex", alignItems: "center", gap: 4, padding: "5px 10px", borderRadius: 6, border: "1px solid var(--surface-container-highest)", background: "var(--surface-container)", color: "var(--on-surface-variant)", fontWeight: 600, fontSize: 12, cursor: "pointer" }}
                >
                  <Settings size={12} /> 설정
                </button>
                </div>
              </div>
              {promptOpen && (
                <div style={{ marginBottom: 10, padding: "12px 14px", borderRadius: 8, background: "var(--surface-container)", border: "1px solid var(--surface-container-highest)" }}>
                  <p style={{ margin: "0 0 6px", fontSize: 12, color: "var(--on-surface-variant)", lineHeight: 1.6 }}>
                    AI가 인사말을 쓸 때 쓰는 지시문입니다. <code>{"{{월}}"}</code> <code>{"{{일}}"}</code> <code>{"{{뉴스}}"}</code>(이번 호 뉴스 제목) <code>{"{{행사}}"}</code>(주목할 행사, 없으면 빈칸)는 발송 시점에 자동으로 채워져요.
                  </p>
                  <textarea value={promptText} onChange={(e) => setPromptText(e.target.value)} rows={14}
                    style={{ width: "100%", boxSizing: "border-box", padding: 10, borderRadius: 6, border: "1px solid var(--surface-container-highest)", fontSize: 12, lineHeight: 1.6, fontFamily: "inherit", resize: "vertical", background: "var(--surface)", color: "var(--on-surface)" }} />
                  <div style={{ display: "flex", gap: 8, marginTop: 8, alignItems: "center", flexWrap: "wrap" }}>
                    <button onClick={() => savePrompt(promptText === DEFAULT_EDITORIAL_PROMPT ? "" : promptText)} disabled={promptSaving}
                      style={{ padding: "6px 14px", borderRadius: 6, border: "none", background: "var(--primary)", color: "var(--color-on-fill)", fontWeight: 600, fontSize: 12, cursor: "pointer", opacity: promptSaving ? 0.6 : 1 }}>
                      {promptSaving ? "저장 중..." : "저장"}
                    </button>
                    <button onClick={() => { if (confirm("기본 프롬프트로 되돌릴까요?")) savePrompt(""); }} disabled={promptSaving}
                      style={{ padding: "6px 12px", borderRadius: 6, border: "1px solid var(--surface-container-highest)", background: "transparent", color: "var(--on-surface-variant)", fontSize: 12, cursor: "pointer" }}>
                      기본값으로 되돌리기
                    </button>
                    {promptMsg && <span style={{ fontSize: 12, color: "var(--on-surface-variant)" }}>{promptMsg}</span>}
                  </div>
                </div>
              )}
              {editorialError && (
                <p style={{ margin: "0 0 8px", fontSize: 12, color: "var(--color-danger)" }}>{editorialError}</p>
              )}
              {/* 서식 툴바 — 정렬/글씨크기/글씨체는 선택한 영역(또는 커서가 있는 줄)에 적용됨 */}
              <div style={{
                display: "flex", alignItems: "center", gap: 6, marginBottom: 6, flexWrap: "wrap",
                padding: "6px 8px", borderRadius: "6px 6px 0 0",
                background: "var(--surface-container-low)",
                border: "1px solid var(--surface-container-highest)", borderBottom: "none",
              }}>
                {([
                  { key: "left", label: "◀︎ 왼쪽" },
                  { key: "center", label: "▬ 가운데" },
                  { key: "right", label: "오른쪽 ▶︎" },
                ] as const).map(({ key, label }) => (
                  <button key={key}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => applyEditorialAlign(key)}
                    style={{ padding: "4px 8px", borderRadius: 4, border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-lowest)", fontSize: 11, cursor: "pointer", color: "var(--on-surface)" }}
                  >{label}</button>
                ))}
                <button
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => applyEditorialInlineStyle({ fontWeight: "700" })}
                  style={{ padding: "4px 10px", borderRadius: 4, border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-lowest)", fontSize: 11, fontWeight: 700, cursor: "pointer", color: "var(--on-surface)" }}
                >B 굵게</button>
                <button
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => applyEditorialInlineStyle({ fontStyle: "italic" })}
                  style={{ padding: "4px 10px", borderRadius: 4, border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-lowest)", fontSize: 11, fontStyle: "italic", cursor: "pointer", color: "var(--on-surface)" }}
                >I 기울임</button>
                <button
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={toggleEditorialHighlight}
                  title="한 번 누르면 칠하고, 이미 칠한 곳을 선택해 다시 누르면 지워집니다"
                  style={{ padding: "4px 10px", borderRadius: 4, border: "1px solid var(--surface-container-highest)", background: EDITORIAL_HIGHLIGHT_DEFAULT, fontSize: 11, cursor: "pointer", color: "#3a3a3a" }}
                >형광펜</button>
                <button
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={applyEditorialLink}
                  title="문구를 선택한 뒤 누르면 주소를 입력해 링크를 걸 수 있습니다"
                  style={{ padding: "4px 10px", borderRadius: 4, border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-lowest)", fontSize: 11, textDecoration: "underline", cursor: "pointer", color: "var(--on-surface)" }}
                >🔗 링크</button>
                <input
                  type="color"
                  defaultValue={EDITORIAL_HIGHLIGHT_DEFAULT}
                  onMouseDown={captureEditorialSelection}
                  onChange={(e) => applyEditorialInlineStyle({ backgroundColor: e.target.value })}
                  title="하이라이트 색상 직접 선택"
                  style={{ width: 28, height: 26, padding: 0, borderRadius: 4, border: "1px solid var(--surface-container-highest)", background: "none", cursor: "pointer" }}
                />
                <select
                  defaultValue=""
                  onMouseDown={captureEditorialSelection}
                  onChange={(e) => { if (e.target.value) applyEditorialInlineStyle({ fontSize: `${e.target.value}px` }); e.target.value = ""; }}
                  style={{ padding: "4px 6px", borderRadius: 4, border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-lowest)", fontSize: 11, color: "var(--on-surface)", cursor: "pointer" }}
                >
                  <option value="" disabled>글씨 크기</option>
                  <option value="12">작게 (12px)</option>
                  <option value="14">기본 (14px)</option>
                  <option value="18">크게 (18px)</option>
                  <option value="22">아주 크게 (22px)</option>
                </select>
                <select
                  defaultValue=""
                  onMouseDown={captureEditorialSelection}
                  onChange={(e) => { if (e.target.value) applyEditorialInlineStyle({ fontFamily: e.target.value }); e.target.value = ""; }}
                  style={{ padding: "4px 6px", borderRadius: 4, border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-lowest)", fontSize: 11, color: "var(--on-surface)", cursor: "pointer" }}
                >
                  <option value="" disabled>글씨체</option>
                  <option value="'Pretendard', 'Apple SD Gothic Neo', sans-serif">기본 (고딕)</option>
                  <option value="Georgia, 'Playfair Display', serif">세리프</option>
                </select>
              </div>
              <div style={{ position: "relative" }}>
                {editorialText === "" && !editorialFocused && (
                  <span style={{
                    position: "absolute", top: 10, left: 12, fontSize: 14, color: "var(--on-surface-variant)",
                    pointerEvents: "none",
                  }}>
                    이번 호 에디터 인사말을 입력하거나 AI로 생성하세요...
                  </span>
                )}
                <div
                  ref={editorialRef}
                  contentEditable
                  suppressContentEditableWarning
                  onInput={handleEditorialInput}
                  onKeyDown={(e) => {
                    // 엔터가 새 <div>(문단)를 만들면 줄마다 여백이 생겨 "한 칸만 띄웠는데 크게 벌어짐" 문제가 생김 —
                    // 항상 <br>만 삽입해 한 줄 띄우기를 원래 기대(딱 그만큼만)대로 유지
                    if (e.key === "Enter") {
                      e.preventDefault();
                      document.execCommand("insertLineBreak");
                      handleEditorialInput();
                    }
                  }}
                  onPaste={(e) => {
                    // 워드·노션·구글독스 등에서 붙여넣으면 원본의 글머리 기호(<li>)·문단 여백(<p>)이
                    // 그대로 딸려 들어와 "친 적 없는 점"·"과한 줄간격"의 원인이 됨 — 서식 다 버리고 줄바꿈만 유지한 순수 텍스트로 붙여넣기
                    e.preventDefault();
                    const text = e.clipboardData.getData("text/plain");
                    const sel = window.getSelection();
                    if (!sel || sel.rangeCount === 0) return;
                    const range = sel.getRangeAt(0);
                    range.deleteContents();
                    const frag = document.createDocumentFragment();
                    const lines = text.split(/\r\n|\r|\n/);
                    lines.forEach((line, i) => {
                      if (i > 0) frag.appendChild(document.createElement("br"));
                      if (line) frag.appendChild(document.createTextNode(line));
                    });
                    const lastNode = frag.lastChild;
                    range.insertNode(frag);
                    if (lastNode) {
                      const after = document.createRange();
                      after.setStartAfter(lastNode);
                      after.collapse(true);
                      sel.removeAllRanges();
                      sel.addRange(after);
                    }
                    handleEditorialInput();
                  }}
                  onMouseUp={captureEditorialSelection}
                  onKeyUp={captureEditorialSelection}
                  onFocus={() => setEditorialFocused(true)}
                  onBlur={() => setEditorialFocused(false)}
                  style={{
                    width: "100%",
                    minHeight: 110,
                    padding: "10px 12px",
                    borderRadius: "0 0 6px 6px",
                    border: "1px solid var(--surface-container-highest)",
                    background: "var(--surface-container-low)",
                    color: "var(--on-surface)",
                    fontSize: 14,
                    lineHeight: 1.6,
                    boxSizing: "border-box",
                    outline: "none",
                    overflowY: "auto",
                  }}
                />
              </div>
            </div>

                  <div style={cardStyle}>
                    <p style={{ margin: "0 0 6px", fontSize: 13, fontWeight: 600, color: "var(--on-surface-variant)" }}>
                      메일 제목 <span style={{ fontWeight: 400 }}>(비워두면 기본 제목으로 발송)</span>
                    </p>
                    <input
                      type="text"
                      value={subjectOverride}
                      onChange={(e) => setSubjectOverride(e.target.value)}
                      placeholder={previewMeta ? newsletterSubject(previewMeta.vol_number, previewMeta.send_date) : newsletterSubject("N", "발송일")}
                      style={{
                        width: "100%", padding: "8px 12px", borderRadius: 6,
                        border: "1px solid var(--surface-container-highest)",
                        background: "var(--surface-container-low)", color: "var(--on-surface)",
                        fontSize: 14, boxSizing: "border-box",
                      }}
                    />
                  </div>
                </div>

                {/* ③ 이미지 — 헤더 선택 + 이번 호 Pick 4칸 */}
                <div id="sec-images">
                  <div style={cardStyle}>
                    <p style={{ margin: "0 0 10px", fontSize: 13, fontWeight: 700 }}>이미지</p>
                    <p style={{ margin: "0 0 6px", fontSize: 12, color: "var(--on-surface-variant)" }}>헤더</p>
                    <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={selectedHeaderImage.url}
                        alt=""
                        style={{ width: 96, height: 56, objectFit: "cover", borderRadius: 4, background: "var(--surface-container-high)", border: "1px solid var(--surface-container-highest)" }}
                      />
                      <select
                        value={headerImageLabel}
                        onChange={(e) => setHeaderImageLabel(e.target.value)}
                        style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-low)", color: "var(--on-surface)", fontSize: 13 }}
                      >
                        {headerImages.map((h) => (
                          <option key={h.label} value={h.label}>{h.label}</option>
                        ))}
                      </select>
                      <span style={{ fontSize: 11, color: "var(--on-surface-variant)" }}>
                        새 헤더 이미지는 &quot;설정&quot; 탭에서 등록해요.
                      </span>
                    </div>
                  </div>

            {/* ── 이번 호 Pick 이미지: 카드 모양 미리보기·판정·끌어서 자르기·후보 고르기 ── */}
            <div style={{ ...cardStyle, marginTop: 8 }}>
              <PickImagePanel onStatus={setPickStatus} onChanged={() => setPreviewNonce((n) => n + 1)} />
            </div>

            {/* ── 행사 이미지 관리 (기존: 90일 이내 모든 후보 행사의 주소 직접 입력) ── */}
            <div style={{ ...cardStyle, marginTop: 8 }}>
              <button
                onClick={() => {
                  const next = !imageEditorOpen;
                  setImageEditorOpen(next);
                  if (next && imageEvents.length === 0) fetchImageEvents();
                }}
                style={{
                  display: "flex", alignItems: "center", gap: 6,
                  width: "100%", background: "none", border: "none", cursor: "pointer",
                  fontSize: 13, fontWeight: 600, color: "var(--on-surface)", padding: 0,
                }}
              >
                <span style={{ display: "inline-block", transform: imageEditorOpen ? "rotate(90deg)" : "none", transition: "transform 0.15s" }}>▸</span>
                <span>다른 행사 이미지 관리 (주소 직접 입력)</span>
              </button>

              {imageEditorOpen && (
                <div style={{ marginTop: 16 }}>
                  {imageEventsLoading ? (
                    <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--on-surface-variant)", fontSize: 13 }}>
                      <Loader2 size={14} style={{ animation: "spin 1s linear infinite" }} />불러오는 중...
                    </div>
                  ) : imageEvents.length === 0 ? (
                    <p style={{ fontSize: 13, color: "var(--on-surface-variant)" }}>90일 이내 발행된 행사가 없습니다.</p>
                  ) : (
                    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                      <p style={{ margin: "0 0 4px", fontSize: 12, color: "var(--on-surface-variant)" }}>
                        이미지 URL을 직접 입력하거나 비워두면 웹사이트 대표 이미지를 자동 사용합니다.
                      </p>
                      {imageEvents.map((ev) => (
                        <div key={ev.id} style={{
                          display: "grid", gridTemplateColumns: "auto 1fr auto auto", gap: 10, alignItems: "center",
                          padding: "10px 12px", borderRadius: 8,
                          background: "var(--surface-container-low)",
                        }}>
                          {/* 썸네일 */}
                          <div style={{ width: 48, height: 32, borderRadius: 4, overflow: "hidden", background: "var(--surface-container-highest)", flexShrink: 0 }}>
                            {(imageEdits[ev.id] || ev.image_url) ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={imageEdits[ev.id] || ev.image_url || ""}
                                alt=""
                                style={{ width: "100%", height: "100%", objectFit: "cover" }}
                                onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }}
                              />
                            ) : (
                              <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 16 }}>🖼</div>
                            )}
                          </div>
                          {/* 행사 정보 + URL 입력 */}
                          <div style={{ minWidth: 0 }}>
                            <p style={{ margin: "0 0 4px", fontSize: 12, fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                              {ev.event_name}
                              <span style={{ marginLeft: 6, fontSize: 11, fontWeight: 400, color: "var(--on-surface-variant)" }}>
                                {ev.start_date}{ev.end_date && ev.end_date !== ev.start_date ? ` ~ ${ev.end_date}` : ""}
                              </span>
                            </p>
                            <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                              <input
                                type="text"
                                value={imageEdits[ev.id] ?? ""}
                                onChange={(e) => setImageEdits((prev) => ({ ...prev, [ev.id]: e.target.value }))}
                                placeholder="이미지 직접 URL (.jpg/.png)"
                                style={{
                                  flex: 1, height: 28, padding: "0 8px", borderRadius: 4, fontSize: 11,
                                  border: "1px solid var(--surface-container-highest)",
                                  background: "var(--surface-container-lowest)",
                                  color: "var(--on-surface)", outline: "none", boxSizing: "border-box",
                                }}
                                onKeyDown={(e) => e.key === "Enter" && saveImageUrl(ev.id)}
                              />
                              {ev.website && (
                                <button
                                  onClick={() => autoFetchOgImage(ev)}
                                  disabled={imageAutoFetching.has(ev.id)}
                                  style={{
                                    height: 28, padding: "0 8px", borderRadius: 4, border: "1px solid var(--surface-container-highest)",
                                    background: "var(--surface-container-low)", fontSize: 11, cursor: imageAutoFetching.has(ev.id) ? "not-allowed" : "pointer",
                                    whiteSpace: "nowrap", color: "var(--on-surface-variant)",
                                  }}
                                  title="홈페이지에서 대표 이미지 자동 수집"
                                >
                                  {imageAutoFetching.has(ev.id) ? "..." : "🔄 자동"}
                                </button>
                              )}
                            </div>
                          </div>
                          {/* 저장 버튼 */}
                          <button
                            onClick={() => saveImageUrl(ev.id)}
                            disabled={imageSaving.has(ev.id)}
                            style={{
                              height: 28, padding: "0 10px", borderRadius: 4, border: "none",
                              background: imageSaved.has(ev.id) ? "var(--color-success-bg)" : "var(--primary)",
                              color: imageSaved.has(ev.id) ? "var(--color-success-fg)" : "var(--color-on-fill)",
                              fontSize: 12, fontWeight: 600, cursor: imageSaving.has(ev.id) ? "not-allowed" : "pointer",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {imageSaving.has(ev.id) ? "..." : imageSaved.has(ev.id) ? "저장됨 ✓" : "저장"}
                          </button>
                          {/* 삭제(비우기) 버튼 */}
                          {(imageEdits[ev.id] || ev.image_url) && (
                            <button
                              onClick={() => setImageEdits((prev) => ({ ...prev, [ev.id]: "" }))}
                              style={{ height: 28, padding: "0 8px", borderRadius: 4, border: "none", background: "transparent", color: "var(--on-surface-variant)", fontSize: 13, cursor: "pointer" }}
                              title="URL 지우기"
                            >×</button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
                </div>
              </div>

              {/* 미리보기 — 항상 오른쪽에 고정, 입력이 바뀌면 자동으로 갱신 */}
              <div className="issue-side">
                <div style={{ ...cardStyle, marginBottom: 0, padding: 14 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 8, flexWrap: "wrap" }}>
                    <p style={{ margin: 0, fontSize: 13, fontWeight: 700 }}>미리보기</p>
                    <span style={{ fontSize: 11, display: "inline-flex", alignItems: "center", gap: 4, color: previewError ? "var(--color-danger-fg)" : "var(--on-surface-variant)" }}>
                      {previewing ? (
                        <><Loader2 size={11} style={{ animation: "spin 1s linear infinite" }} />갱신 중…</>
                      ) : previewError ? "만들지 못했어요" : previewStale ? "변경됨 — 곧 갱신돼요" : "최신"}
                    </span>
                  </div>
                  <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
                    <button
                      type="button" disabled={!previewHtml} onClick={() => setBigPreview(true)}
                      style={{ height: 26, padding: "0 10px", borderRadius: 6, fontSize: 12, border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-lowest)", color: "var(--on-surface)", cursor: previewHtml ? "pointer" : "not-allowed" }}
                    >
                      PC 크기로 보기
                    </button>
                    <button
                      type="button" disabled={previewing} onClick={handlePreview}
                      style={{ height: 26, padding: "0 10px", borderRadius: 6, fontSize: 12, border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-lowest)", color: "var(--on-surface)", cursor: previewing ? "not-allowed" : "pointer" }}
                    >
                      새로고침
                    </button>
                  </div>
                  {previewError && (
                    <p role="status" style={{ margin: "0 0 8px", fontSize: 12, color: "var(--color-danger-fg)" }}>{previewError}</p>
                  )}
                  {previewHtml?.includes("<!--IMG_FALLBACK:") && (
                    <p role="status" style={{ margin: "0 0 8px", fontSize: 12, color: "var(--color-warning-fg)" }}>
                      이미지 {(previewHtml.match(/<!--IMG_FALLBACK:/g) ?? []).length}건의 확보·저장을 확인하지 못했어요. 열람 시 다시 불러오며, 실패하면 기본 이미지가 보여요.
                    </p>
                  )}
                  {previewHtml ? (
                    <iframe
                      ref={iframeRef}
                      srcDoc={previewHtml}
                      title="뉴스레터 미리보기"
                      style={{ width: "100%", height: "calc(100vh - 230px)", minHeight: 560, border: "1px solid var(--surface-container-highest)", borderRadius: 6, opacity: previewStale ? 0.6 : 1, transition: "opacity 0.15s", background: "var(--surface-container-lowest)" }}
                    />
                  ) : (
                    <div style={{ height: 320, display: "flex", alignItems: "center", justifyContent: "center", gap: 8, fontSize: 13, color: "var(--on-surface-variant)", border: "1px dashed var(--outline-variant)", borderRadius: 6 }}>
                      {previewing ? <><Loader2 size={14} style={{ animation: "spin 1s linear infinite" }} />미리보기를 만드는 중…</> : "미리보기가 아직 없어요"}
                    </div>
                  )}
                  <p style={{ margin: "8px 0 0", fontSize: 11, color: "var(--on-surface-variant)" }}>
                    인사말·헤더·이미지를 바꾸면 자동으로 다시 만들어져요. 발송은 이 미리보기와 같은 내용으로 나가요.
                  </p>
                </div>
              </div>
            </div>

            {/* 아래 고정 바 — 발송 전 확인 목록 + 다운로드·예약·발송 */}
            {(() => {
              const plainEditorial = editorialText.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").trim();
              const checks: { key: string; ok: boolean; label: string; action?: { text: string; run: () => void } }[] = [
                previewHtml && !previewError
                  ? { key: "content", ok: true, label: "콘텐츠가 자동으로 골라졌어요" }
                  : { key: "content", ok: false, label: "미리보기를 만드는 중이에요" },
                plainEditorial.length > 0
                  ? { key: "editorial", ok: true, label: "인사말이 작성됐어요" }
                  : { key: "editorial", ok: false, label: "인사말이 비어 있어요", action: { text: "이동", run: () => goToSection("sec-editorial") } },
                pickStatus.loading
                  ? { key: "images", ok: false, label: "Pick 이미지를 확인하는 중이에요" }
                  : pickStatus.needsCheck > 0
                    ? { key: "images", ok: false, label: `이미지 ${pickStatus.needsCheck}개 확인이 필요해요`, action: { text: "이동", run: () => goToSection("sec-images") } }
                    : { key: "images", ok: true, label: "Pick 이미지가 모두 적합해요" },
                pickStatus.yearWarnings > 0
                  ? { key: "years", ok: false, label: `이미지 속 연도 경고 ${pickStatus.yearWarnings}개 (발송은 막지 않아요)`, action: { text: "이동", run: () => goToSection("sec-images") } }
                  : { key: "years", ok: true, label: "이미지 속 연도에 문제가 없어요" },
                previewError
                  ? { key: "fresh", ok: false, label: "미리보기를 만들지 못했어요 — 발송하면 서버가 새로 만들어요", action: { text: "다시 시도", run: () => void handlePreview() } }
                  : previewing || previewStale
                    ? { key: "fresh", ok: false, label: "미리보기를 갱신하는 중이에요 — 끝나면 발송할 수 있어요" }
                    : { key: "fresh", ok: true, label: "미리보기가 최신이에요" },
              ];
              const okCount = checks.filter((c) => c.ok).length;
              const blockedByPreview = previewing || (previewStale && !previewError);
              const isDone = !!sendProgress && sendProgress.remainingCount === 0;
              const round = sendProgress?.round ?? 0;
              const sendLabel = isDone ? "발송 완료" : sendProgress ? `발송 (${round + 1}회차)` : "발송 (1회차)";
              return (
                <div style={{
                  position: "sticky", bottom: 0, zIndex: 20, marginTop: 8,
                  background: "var(--surface-container-lowest)", border: "1px solid var(--surface-container-highest)", borderRadius: 10,
                  padding: "10px 14px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap",
                }}>
                  <div style={{ position: "relative" }}>
                    <button
                      type="button" onClick={() => setCheckOpen((o) => !o)}
                      style={{ height: 32, padding: "0 12px", borderRadius: 6, fontSize: 13, fontWeight: 600, cursor: "pointer", border: "1px solid var(--surface-container-highest)", background: okCount === checks.length ? "var(--color-success-bg)" : "var(--color-warning-bg)", color: okCount === checks.length ? "var(--color-success-fg)" : "var(--color-warning-fg)" }}
                    >
                      발송 전 확인 {okCount}/{checks.length} {checkOpen ? "▾" : "▴"}
                    </button>
                    {checkOpen && (
                      <div style={{ position: "absolute", bottom: "calc(100% + 8px)", left: 0, width: 380, maxWidth: "80vw", background: "var(--surface-container-lowest)", border: "1px solid var(--surface-container-highest)", borderRadius: 8, padding: "6px 12px", boxShadow: "0 8px 24px color-mix(in srgb, var(--on-surface) 12%, transparent)" }}>
                        {checks.map((c, i) => (
                          <div key={c.key} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, padding: "7px 0", borderTop: i === 0 ? "none" : "1px solid var(--surface-container-high)", fontSize: 12, fontWeight: c.ok ? 400 : 600, color: c.ok ? "var(--on-surface-variant)" : "var(--on-surface)" }}>
                            <span>{c.ok ? "✓" : "!"} {c.label}</span>
                            {c.action && (
                              <button type="button" onClick={c.action.run} style={{ height: 24, padding: "0 10px", borderRadius: 6, fontSize: 12, cursor: "pointer", whiteSpace: "nowrap", border: "1px solid var(--on-surface)", background: "var(--surface-container-lowest)", color: "var(--on-surface)" }}>
                                {c.action.text}
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
              {previewHtml && (
                <button
                  onClick={async () => {
                    const prodUrl = SITE_URL;
                    const fixed = previewHtml.replace(/https?:\/\/localhost:\d+/g, prodUrl);
                    const blob = new Blob([fixed], { type: "text/html;charset=utf-8" });
                    const a = document.createElement("a");
                    a.href = URL.createObjectURL(blob);
                    a.download = `ez-letter-vol${previewMeta?.vol_number ?? ""}.html`;
                    a.click();
                    URL.revokeObjectURL(a.href);
                    // Vol 번호 + 발송일 DB 기록
                    if (previewMeta?.vol_number && previewMeta?.send_date) {
                      await fetch("/api/admin/newsletter/record-download", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          vol_number: previewMeta.vol_number,
                          send_date: previewMeta.send_date,
                          editorial_text: editorialText,
                        }),
                      });
                    }
                  }}
                  style={{
                    display: "flex", alignItems: "center", gap: 6,
                    padding: "8px 18px", borderRadius: 6,
                    border: "1px solid var(--on-surface-variant)",
                    background: "transparent", color: "var(--on-surface-variant)", fontWeight: 600,
                    fontSize: 14, cursor: "pointer",
                  }}
                >
                  <Download size={14} />
                  HTML 다운로드
                </button>
              )}
                    <NewsletterSchedule
                      html={previewStale ? null : previewHtml}
                      vol={previewMeta?.vol_number}
                      subject={subjectOverride.trim() || (previewMeta ? newsletterSubject(previewMeta.vol_number, previewMeta.send_date) : "")}
                      editorial={editorialText}
                      featured={previewMeta?.featured_ids}
                      disabled={sending || !!sendProgress || blockedByPreview}
                    />
                    <button
                      onClick={handleSend}
                      disabled={sending || isDone || blockedByPreview}
                      title={blockedByPreview ? "미리보기를 갱신하는 중이에요" : undefined}
                      style={{
                        display: "flex", alignItems: "center", gap: 6, height: 34,
                        padding: "0 18px", borderRadius: 6, border: "none",
                        background: isDone ? "var(--color-success)" : "var(--primary)",
                        color: "var(--color-on-fill)", fontWeight: 600, fontSize: 14,
                        cursor: (sending || isDone || blockedByPreview) ? "not-allowed" : "pointer",
                        opacity: (sending || isDone || blockedByPreview) ? 0.6 : 1,
                      }}
                    >
                      {sending && <Loader2 size={14} style={{ animation: "spin 1s linear infinite" }} />}
                      {sendLabel}
                    </button>
                  </div>
                </div>
              );
            })()}

            {/* PC 크기로 크게 보기 */}
            {bigPreview && previewHtml && (
              <div
                onClick={() => setBigPreview(false)}
                style={{ position: "fixed", inset: 0, zIndex: 60, background: "color-mix(in srgb, var(--on-surface) 55%, transparent)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}
              >
                <div
                  onClick={(e) => e.stopPropagation()}
                  style={{ background: "var(--surface-container-lowest)", borderRadius: 10, padding: 12, width: "min(720px, 100%)", maxHeight: "100%", display: "flex", flexDirection: "column", gap: 8 }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span style={{ fontSize: 13, fontWeight: 700 }}>미리보기 (PC 크기)</span>
                    <button type="button" onClick={() => setBigPreview(false)} style={{ height: 26, padding: "0 10px", borderRadius: 6, fontSize: 12, cursor: "pointer", border: "1px solid var(--surface-container-highest)", background: "var(--surface-container-lowest)", color: "var(--on-surface)" }}>닫기</button>
                  </div>
                  <iframe srcDoc={previewHtml} title="뉴스레터 미리보기(크게)" style={{ width: "100%", height: "82vh", border: "1px solid var(--surface-container-highest)", borderRadius: 6, background: "var(--surface-container-lowest)" }} />
                </div>
              </div>
            )}
          </div>
        )}

        {/* ── SETTINGS TAB (가끔 쓰는 설정 — 헤더/이벤트 이미지 추가, 하단 상시배너, 자동발송) ── */}
        {tab === "settings" && (
          <div>
            <div style={cardStyle}>
              <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 12 }}>
                <p style={{ margin: 0, fontSize: 13, fontWeight: 700, color: "var(--on-surface)" }}>
                  헤더/이벤트 이미지 추가
                </p>
                <SectionInfoModal title="이미지 커스터마이징 안내">
                  <p style={{ margin: "0 0 10px" }}>
                    <b>제목</b> — 발송 이메일의 제목(subject). 비워두면 기본 제목([EZ Letter] Vol.N · 발송일) 그대로 발송됩니다.
                  </p>
                  <p style={{ margin: "0 0 4px" }}>
                    <b>헤더 이미지</b> — 뉴스레터 맨 위에 나오는 배경 이미지 전체. 로고·태그라인 등이 전부 이 이미지 한 장 안에 포함돼 있어서, 로고만 따로 바꾸는 기능은 없고 이미지 전체를 새로 만들어 교체해야 함.
                  </p>
                  <p style={{ margin: "0 0 10px", color: "var(--on-surface-variant)" }}>
                    권장 사이즈: 600×440px (레티나 대비 1200×880px), PNG/JPG
                  </p>
                  <p style={{ margin: "0 0 4px" }}>
                    <b>인사말 장식 이미지</b> — 인사말(에디토리얼) 박스 위쪽에 얹히는 장식 그림(예: 삼각형 모양). 선택사항이라 안 넣으면 장식 없이 기본 박스만 표시됨.
                  </p>
                  <p style={{ margin: 0, color: "var(--on-surface-variant)" }}>
                    권장 사이즈: 폭 560~600px, 투명 배경 PNG. 그림 좌우에 흰 여백을 많이 두고 내보내면 실제 박스 폭보다 좁아 보이므로, 여백을 최소화해서 그림이 폭 전체에 가깝게 차도록 내보낼 것.
                  </p>
                </SectionInfoModal>
              </div>
              <p style={{ margin: "0 0 12px", fontSize: 12, color: "var(--on-surface-variant)", lineHeight: 1.6 }}>
                여기서 등록해두면 &quot;발송&quot; 탭의 헤더 이미지 드롭다운에서 바로 선택해 쓸 수 있습니다.
              </p>
              <div style={{ display: "flex", flexDirection: "column", gap: 10, maxWidth: 460 }}>
                <input
                  type="text" placeholder="이름 (예: 8/4 이벤트)"
                  value={newHeaderLabel} onChange={(e) => setNewHeaderLabel(e.target.value)}
                  style={{ padding: "8px 10px", borderRadius: 6, border: "1px solid var(--surface-container-highest)",
                    background: "var(--surface-container-lowest)", color: "var(--on-surface)", fontSize: 13 }}
                />
                <label style={{
                  display: "block", padding: "10px 12px", borderRadius: 6,
                  border: `1px dashed ${newHeaderFile ? "var(--primary)" : "var(--surface-container-highest)"}`,
                  background: "var(--surface-container-lowest)", cursor: "pointer",
                }}>
                  <span style={{ fontSize: 13, fontWeight: 600, color: "var(--on-surface)" }}>
                    📎 헤더 이미지 {newHeaderFile ? `선택됨: ${newHeaderFile.name}` : "선택하기"}
                  </span>
                  <span style={{ display: "block", marginTop: 2, fontSize: 11, color: "var(--on-surface-variant)" }}>
                    PNG/JPG, 600×440px 권장 (뉴스레터 맨 위 배경 전체 — 로고 포함)
                  </span>
                  <input
                    type="file" accept="image/png,image/jpeg,image/webp"
                    onChange={(e) => setNewHeaderFile(e.target.files?.[0] ?? null)}
                    style={{ display: "none" }}
                  />
                </label>
                <label style={{
                  display: "block", padding: "10px 12px", borderRadius: 6,
                  border: `1px dashed ${newHeaderFlapFile ? "var(--primary)" : "var(--surface-container-highest)"}`,
                  background: "var(--surface-container-lowest)", cursor: "pointer",
                }}>
                  <span style={{ fontSize: 13, fontWeight: 600, color: "var(--on-surface)" }}>
                    📎 인사말 장식 이미지 {newHeaderFlapFile ? `선택됨: ${newHeaderFlapFile.name}` : "선택하기 (선택사항)"}
                  </span>
                  <span style={{ display: "block", marginTop: 2, fontSize: 11, color: "var(--on-surface-variant)" }}>
                    투명 배경 PNG, 폭 560~600px 권장 (인사말 박스 위에 얹히는 장식 — 좌우 여백 최소화해서 내보내기)
                  </span>
                  <input
                    type="file" accept="image/png,image/jpeg,image/webp"
                    onChange={(e) => setNewHeaderFlapFile(e.target.files?.[0] ?? null)}
                    style={{ display: "none" }}
                  />
                </label>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <input
                    type="text" placeholder="테두리 박스 색상 hex (예: B1D482, 선택사항)"
                    value={newHeaderBoxColor} onChange={(e) => setNewHeaderBoxColor(e.target.value)}
                    style={{ flex: 1, padding: "8px 10px", borderRadius: 6, border: "1px solid var(--surface-container-highest)",
                      background: "var(--surface-container-lowest)", color: "var(--on-surface)", fontSize: 13 }}
                  />
                  {newHeaderBoxColor.trim() && (
                    <span style={{
                      display: "inline-block", width: 24, height: 24, borderRadius: 5,
                      border: "1px solid var(--surface-container-highest)",
                      background: newHeaderBoxColor.trim().startsWith("#") ? newHeaderBoxColor.trim() : `#${newHeaderBoxColor.trim()}`,
                    }} />
                  )}
                </div>
                {addHeaderImageError && (
                  <p style={{ margin: 0, fontSize: 12, color: "var(--color-danger)" }}>{addHeaderImageError}</p>
                )}
                <button
                  onClick={handleAddHeaderImage}
                  disabled={addingHeaderImage || !newHeaderLabel.trim() || !newHeaderFile}
                  style={{ padding: "8px 16px", borderRadius: 6, border: "1px solid var(--primary)",
                    background: addingHeaderImage ? "var(--surface-container-highest)" : "var(--primary)",
                    color: addingHeaderImage ? "var(--on-surface-variant)" : "var(--color-on-fill)", fontWeight: 600, fontSize: 13,
                    cursor: addingHeaderImage ? "not-allowed" : "pointer", width: "fit-content" }}
                >
                  {addingHeaderImage ? "업로드 중..." : "추가"}
                </button>
              </div>
            </div>

            {/* ── 하단 상시 배너 아코디언 (발송마다 고르는 게 아니라 켜두면 계속 노출) ── */}
            <div style={{ ...cardStyle, marginTop: 8 }}>
              <button
                onClick={() => {
                  const next = !bannerOpen;
                  setBannerOpen(next);
                  if (next && !bannerLoaded) fetchFooterBanner();
                }}
                style={{
                  display: "flex", alignItems: "center", gap: 6,
                  width: "100%", background: "none", border: "none", cursor: "pointer",
                  fontSize: 13, fontWeight: 600, color: "var(--on-surface)", padding: 0,
                }}
              >
                <span style={{ display: "inline-block", transform: bannerOpen ? "rotate(90deg)" : "none", transition: "transform 0.15s" }}>▸</span>
                <span>하단 상시 배너</span>
              </button>

              {bannerOpen && (
                <div style={{ marginTop: 16, display: "flex", flexDirection: "column", gap: 10, maxWidth: 460 }}>
                  <p style={{ margin: 0, fontSize: 12, color: "var(--on-surface-variant)", lineHeight: 1.6 }}>
                    발송마다 고르는 게 아니라, 켜두면 다음 발송부터 계속 노출됩니다. 시즌마다 이미지만 교체하면 됩니다.
                    권장 사이즈: 가로 560px, 세로는 자유(보통 120~160px), PNG/JPG.
                  </p>

                  <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", userSelect: "none", width: "fit-content" }}
                    onClick={() => { const next = !bannerEnabled; setBannerEnabled(next); handleSaveFooterBanner({ enabled: next }); }}>
                    {bannerEnabled ? <ToggleRight size={22} color="var(--primary)" /> : <ToggleLeft size={22} color="var(--on-surface-variant)" />}
                    <span style={{ fontSize: 13, fontWeight: 600 }}>{bannerEnabled ? "노출 중" : "꺼짐"}</span>
                  </label>

                  {bannerImageUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={bannerImageUrl} alt="" style={{ width: "100%", maxWidth: 300, borderRadius: 6, border: "1px solid var(--surface-container-highest)" }} />
                  )}

                  <label style={{
                    display: "block", padding: "10px 12px", borderRadius: 6,
                    border: `1px dashed ${bannerFile ? "var(--primary)" : "var(--surface-container-highest)"}`,
                    background: "var(--surface-container-lowest)", cursor: "pointer",
                  }}>
                    <span style={{ fontSize: 13, fontWeight: 600, color: "var(--on-surface)" }}>
                      📎 배너 이미지 {bannerFile ? `선택됨: ${bannerFile.name}` : "교체하기"}
                    </span>
                    <input
                      type="file" accept="image/png,image/jpeg,image/webp"
                      onChange={(e) => setBannerFile(e.target.files?.[0] ?? null)}
                      style={{ display: "none" }}
                    />
                  </label>

                  <input
                    type="text" placeholder="클릭 시 이동할 링크 (선택사항)"
                    value={bannerLinkUrl} onChange={(e) => setBannerLinkUrl(e.target.value)}
                    style={{ padding: "8px 10px", borderRadius: 6, border: "1px solid var(--surface-container-highest)",
                      background: "var(--surface-container-lowest)", color: "var(--on-surface)", fontSize: 13 }}
                  />

                  {bannerError && <p style={{ margin: 0, fontSize: 12, color: "var(--color-danger)" }}>{bannerError}</p>}

                  <button
                    onClick={() => handleSaveFooterBanner()}
                    disabled={bannerSaving}
                    style={{ padding: "8px 16px", borderRadius: 6, border: "1px solid var(--primary)",
                      background: bannerSaving ? "var(--surface-container-highest)" : (bannerSaved ? "var(--color-success-bg)" : "var(--primary)"),
                      color: bannerSaving ? "var(--on-surface-variant)" : (bannerSaved ? "var(--color-success-fg)" : "var(--color-on-fill)"),
                      fontWeight: 600, fontSize: 13, cursor: bannerSaving ? "not-allowed" : "pointer", width: "fit-content" }}
                  >
                    {bannerUploading ? "업로드 중..." : bannerSaving ? "저장 중..." : bannerSaved ? "저장됨 ✓" : "저장"}
                  </button>
                </div>
              )}
            </div>

            {/* ── 이미지 자르기 기준(AI) ── */}
            <CropCriteriaCard />

            {/* ── 자동 발송 설정 아코디언 ── */}
            <div style={{ ...cardStyle, marginTop: 8 }}>
              <button
                onClick={() => setCronOpen(o => !o)}
                style={{
                  display: "flex", alignItems: "center", gap: 6,
                  width: "100%", background: "none", border: "none", cursor: "pointer",
                  fontSize: 13, fontWeight: 600, color: "var(--on-surface)", padding: 0,
                }}
              >
                <span style={{ display: "inline-block", transform: cronOpen ? "rotate(90deg)" : "none", transition: "transform 0.15s" }}>▸</span>
                <span>자동 발송 설정</span>
              </button>

              {cronOpen && (
                <div style={{ marginTop: 16 }}>
                  {/* enabled 토글 */}
                  <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
                    <label style={{ fontSize: 13, fontWeight: 600, color: "var(--on-surface-variant)", minWidth: 80 }}>자동 발송</label>
                    <button
                      onClick={() => setCronSettings(s => ({ ...s, enabled: !s.enabled }))}
                      style={{ background: "none", border: "none", cursor: "pointer", padding: 0, lineHeight: 0 }}
                      title={cronSettings.enabled ? "비활성화" : "활성화"}
                    >
                      {cronSettings.enabled ? (
                        <ToggleRight size={28} color="var(--primary)" />
                      ) : (
                        <ToggleLeft size={28} color="var(--on-surface-variant)" />
                      )}
                    </button>
                    <span style={{ fontSize: 12, color: "var(--on-surface-variant)" }}>
                      {cronSettings.enabled ? "활성화됨" : "비활성화됨"}
                    </span>
                  </div>

                  {/* send_days 다중 선택 */}
                  <div style={{ display: "flex", alignItems: "flex-start", gap: 10, marginBottom: 14 }}>
                    <label style={{ fontSize: 13, fontWeight: 600, color: "var(--on-surface-variant)", minWidth: 80, paddingTop: 4 }}>발송 요일</label>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      {DAY_LABELS.map((label, idx) => {
                        const checked = cronSettings.send_days.includes(idx);
                        return (
                          <label key={idx} style={{
                            display: "flex", alignItems: "center", gap: 4,
                            padding: "5px 10px", borderRadius: 6, cursor: "pointer",
                            border: `1px solid ${checked ? "var(--primary)" : "var(--surface-container-highest)"}`,
                            background: checked ? "color-mix(in srgb, var(--primary) 12%, transparent)" : "var(--surface-container-low)",
                            fontSize: 13, fontWeight: checked ? 600 : 400,
                            color: checked ? "var(--primary)" : "var(--on-surface)",
                            userSelect: "none",
                          }}>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => {
                                setCronSettings(s => ({
                                  ...s,
                                  send_days: checked
                                    ? s.send_days.filter(d => d !== idx)
                                    : [...s.send_days, idx].sort(),
                                }));
                              }}
                              style={{ display: "none" }}
                            />
                            {label}
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  {/* send_hour 선택 (KST) */}
                  <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
                    <label style={{ fontSize: 13, fontWeight: 600, color: "var(--on-surface-variant)", minWidth: 80 }}>발송 시간</label>
                    <select
                      value={cronSettings.send_hour}
                      onChange={(e) => setCronSettings(s => ({ ...s, send_hour: Number(e.target.value) }))}
                      style={{
                        padding: "7px 12px", borderRadius: 6,
                        border: "1px solid var(--surface-container-highest)",
                        background: "var(--surface-container-low)",
                        color: "var(--on-surface)", fontSize: 13,
                      }}
                    >
                      {Array.from({ length: 24 }, (_, h) => (
                        <option key={h} value={h}>
                          {h < 12
                            ? `오전 ${h === 0 ? 12 : h}시 (${String(h).padStart(2,"0")}:00 KST)`
                            : `오후 ${h === 12 ? 12 : h - 12}시 (${String(h).padStart(2,"0")}:00 KST)`}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* default_editorial */}
                  <div style={{ marginBottom: 14 }}>
                    <label style={{ display: "block", fontSize: 13, fontWeight: 600, marginBottom: 6, color: "var(--on-surface-variant)" }}>
                      기본 인사말 (자동 발송 시 사용)
                    </label>
                    <textarea
                      value={cronSettings.default_editorial ?? ""}
                      onChange={(e) => setCronSettings(s => ({ ...s, default_editorial: e.target.value }))}
                      placeholder="자동 발송 시 사용할 기본 인사말..."
                      rows={3}
                      style={{
                        width: "100%",
                        resize: "vertical",
                        padding: "10px 12px",
                        borderRadius: 6,
                        border: "1px solid var(--surface-container-highest)",
                        background: "var(--surface-container-low)",
                        color: "var(--on-surface)",
                        fontSize: 13,
                        lineHeight: 1.6,
                        boxSizing: "border-box",
                      }}
                    />
                  </div>

                  <button
                    onClick={handleSaveCronSettings}
                    disabled={cronSaving}
                    style={{
                      padding: "8px 18px", borderRadius: 6, border: "none",
                      background: "var(--primary)", color: "var(--color-on-fill)", fontWeight: 600,
                      fontSize: 13, cursor: cronSaving ? "not-allowed" : "pointer",
                      opacity: cronSaving ? 0.6 : 1,
                    }}
                  >
                    {cronSaving ? "저장 중..." : cronSaved ? "저장됨 ✓" : "설정 저장"}
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── SUBSCRIBERS TAB ── */}
        {tab === "subscribers" && (
          <div>
            <div style={cardStyle}>
              <form onSubmit={handleAddSubscriber} style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <input
                  type="email"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  placeholder="이메일 주소"
                  required
                  style={{
                    flex: "1 1 200px", padding: "8px 12px", borderRadius: 6,
                    border: "1px solid var(--surface-container-highest)",
                    background: "var(--surface-container-low)",
                    color: "var(--on-surface)", fontSize: 14,
                  }}
                />
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="이름 (선택)"
                  style={{
                    flex: "1 1 140px", padding: "8px 12px", borderRadius: 6,
                    border: "1px solid var(--surface-container-highest)",
                    background: "var(--surface-container-low)",
                    color: "var(--on-surface)", fontSize: 14,
                  }}
                />
                <button
                  type="submit"
                  disabled={addingSubscriber}
                  style={{
                    display: "flex", alignItems: "center", gap: 5,
                    padding: "8px 14px", borderRadius: 6, border: "none",
                    background: "var(--primary)", color: "var(--color-on-fill)",
                    fontWeight: 600, fontSize: 14,
                    cursor: addingSubscriber ? "not-allowed" : "pointer",
                    opacity: addingSubscriber ? 0.6 : 1,
                  }}
                >
                  <Plus size={14} />
                  추가
                </button>
              </form>

              {/* 엑셀 업로드 */}
              <div style={{ marginTop: 12, paddingTop: 12, borderTop: "1px solid var(--surface-container-highest)" }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
                  <p style={{ margin: 0, fontSize: 13, fontWeight: 600, color: "var(--on-surface-variant)" }}>
                    엑셀 일괄 업로드
                  </p>
                  <a
                    href="/api/admin/newsletter/subscribers/template"
                    download="subscribers_template.xlsx"
                    style={{
                      display: "inline-flex", alignItems: "center", gap: 4,
                      padding: "4px 10px", borderRadius: 6,
                      border: "1px solid var(--primary)",
                      background: "transparent", color: "var(--primary)",
                      fontSize: 12, fontWeight: 500, textDecoration: "none",
                      cursor: "pointer",
                    }}
                  >
                    ⬇ 템플릿 다운로드
                  </a>
                </div>
                <p style={{ margin: "0 0 8px", fontSize: 12, color: "var(--on-surface-variant)" }}>
                  <strong>사내 연락망을 업로드해주세요.</strong> 직급(A열, G열), 이름(B열, H열), 이메일(E열, K열)에 맞춰 필요 정보를 찾고 이메일이 없거나 계약직(직급에 ^)인 경우 제외하고 발송합니다.<br />엑셀 업로드 시 발송 대상 확인을 요청하니 내용을 확인해주세요.<br />연락망 형식이 아닌 엑셀은 시트·열 위치와 상관없이 이메일을 자동으로 찾고, 템플릿(name · email 열)도 그대로 쓸 수 있습니다.
                </p>
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <button
                    onClick={() => excelFileRef.current?.click()}
                    disabled={excelUploading}
                    style={{
                      padding: "7px 14px", borderRadius: 6,
                      border: "1px solid var(--surface-container-highest)",
                      background: "var(--surface-container)", color: "var(--on-surface)",
                      fontSize: 13, cursor: excelUploading ? "not-allowed" : "pointer",
                      fontWeight: 500, opacity: excelUploading ? 0.6 : 1,
                    }}
                  >
                    {excelUploading ? "업로드 중..." : "파일 선택"}
                  </button>
                  {excelResult && (
                    <div style={{ fontSize: 12, color: "var(--on-surface-variant)" }}>
                      <span>✅ 추가 {excelResult.inserted}명 / 중복 스킵 {excelResult.skipped}명{excelResult.deactivated ? ` / 비활성화 ${excelResult.deactivated}명` : ""}</span>
                      {excelResult.duplicates.length > 0 && (
                        <div style={{ marginTop: 6, padding: "8px 10px", borderRadius: 6, background: "var(--color-warning-bg)", color: "var(--color-warning-fg)", lineHeight: 1.6 }}>
                          <strong>이미 등록된 이메일 ({excelResult.duplicates.length}명):</strong><br />
                          {excelResult.duplicates.join(", ")}
                        </div>
                      )}
                    </div>
                  )}
                </div>
                {excelPreview && (() => {
                  const plan = excelPlan();
                  if (!plan) return null;
                  const noName = excelPreview.contacts.filter((c) => !c.name && !(excludeCaret && c.excluded)).length;
                  const nothingToDo = plan.fresh.length === 0 && !(deactivateMissing && plan.missing.length > 0);
                  return (
                    <div style={{ marginTop: 10, padding: "12px 14px", borderRadius: 8, background: "var(--surface-container)", border: "1px solid var(--surface-container-highest)", fontSize: 13, lineHeight: 1.7 }}>
                      <p style={{ margin: 0, fontWeight: 700 }}>{excelPreview.fileName}</p>
                      <p style={{ margin: "2px 0 0", color: "var(--on-surface-variant)" }}>
                        이메일 <strong>{excelPreview.contacts.length}명</strong> 인식{excludeCaret && excelPreview.excluded.length > 0 ? <> → 발송 대상 <strong>{plan.activeCount}명</strong></> : null}
                        {excelPreview.sheets.map((s) => ` · 시트 "${s.name}" ${s.count}명`).join("")}
                        {excelPreview.skipped.length > 0 && ` · 이메일이 없어 건너뛴 시트: ${excelPreview.skipped.join(", ")}`}
                        {noName > 0 && ` · 이름을 못 찾은 ${noName}명은 이름 없이 등록`}
                      </p>
                      {((excelPreview.noEmail?.length ?? 0) > 0 || (excelPreview.duplicates?.length ?? 0) > 0) && (
                        <p style={{ margin: "4px 0 0", color: "var(--on-surface-variant)" }}>
                          {(excelPreview.noEmail?.length ?? 0) > 0 && <>이메일 없음 제외 {excelPreview.noEmail!.length}명 ({excelPreview.noEmail!.join(", ")})</>}
                          {(excelPreview.duplicates?.length ?? 0) > 0 && <> · 중복 1명으로 합침 {excelPreview.duplicates!.length}명 ({excelPreview.duplicates!.join(", ")})</>}
                        </p>
                      )}
                      {excelPreview.excluded.length > 0 && (
                        <label style={{ display: "flex", alignItems: "flex-start", gap: 6, marginTop: 6, cursor: "pointer" }}>
                          <input type="checkbox" checked={excludeCaret} onChange={(ev) => setExcludeCaret(ev.target.checked)} style={{ marginTop: 4 }} />
                          <span>직급에 <strong>^</strong>가 붙은 인원 {excelPreview.excluded.length}명 제외 <span style={{ color: "var(--on-surface-variant)" }}>(정규직만 발송 · {excelPreview.excluded.map((c) => c.name ?? c.email).join(", ")})</span></span>
                        </label>
                      )}
                      <p style={{ margin: "6px 0 0" }}>
                        신규 등록 <strong style={{ color: "var(--color-success)" }}>{plan.fresh.length}명</strong> · 이미 등록 {plan.already}명
                        {plan.missing.length > 0 && <> · 파일에 없는 기존 수신자({plan.domains.join(", ")}) <strong style={{ color: "var(--color-warning)" }}>{plan.missing.length}명</strong></>}
                      </p>
                      {plan.missing.length > 0 && (
                        <>
                          <label style={{ display: "flex", alignItems: "flex-start", gap: 6, marginTop: 6, cursor: "pointer" }}>
                            <input type="checkbox" checked={deactivateMissing} onChange={(ev) => setDeactivateMissing(ev.target.checked)} style={{ marginTop: 4 }} />
                            <span>파일에 없는 기존 수신자 {plan.missing.length}명을 비활성화 <span style={{ color: "var(--on-surface-variant)" }}>(퇴사자 정리용 — 삭제가 아니라 비활성화라 목록에서 다시 켤 수 있어요)</span></span>
                          </label>
                          <p style={{ margin: "2px 0 0 22px", fontSize: 12, color: "var(--on-surface-variant)" }}>
                            대상: {plan.missing.slice(0, 8).map((s) => s.name ?? s.email).join(", ")}{plan.missing.length > 8 ? ` 외 ${plan.missing.length - 8}명` : ""}
                          </p>
                        </>
                      )}
                      <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                        <button onClick={applyExcelImport} disabled={excelUploading || nothingToDo}
                          style={{ padding: "7px 16px", borderRadius: 6, border: "none", background: "var(--primary)", color: "var(--color-on-fill)", fontWeight: 600, fontSize: 13, cursor: "pointer", opacity: excelUploading || nothingToDo ? 0.5 : 1 }}>
                          {excelUploading ? "반영 중..." : "반영"}
                        </button>
                        <button onClick={() => setExcelPreview(null)} style={{ padding: "7px 14px", borderRadius: 6, border: "1px solid var(--surface-container-highest)", background: "transparent", color: "var(--on-surface)", fontSize: 13, cursor: "pointer" }}>취소</button>
                      </div>
                    </div>
                  );
                })()}
                <input
                  ref={excelFileRef}
                  type="file"
                  accept=".xlsx,.xls"
                  style={{ display: "none" }}
                  onChange={handleExcelUpload}
                />
              </div>

              {subError && (
                <p style={{ margin: "8px 0 0", fontSize: 13, color: "var(--color-danger)" }}>{subError}</p>
              )}
            </div>

            {/* 수신거부 현황 */}
            {(() => {
              const totalSubs = subscribers.length;
              const unsubbed = subscribers.filter((s) => s.unsubscribed_at);
              const unsubRate = totalSubs ? Math.round((unsubbed.length / totalSubs) * 100) : 0;
              const recentUnsub = [...unsubbed].sort((a, b) =>
                (b.unsubscribed_at ?? "").localeCompare(a.unsubscribed_at ?? "")
              ).slice(0, 10);
              // 명단이 매달 통째로 교체되므로, 지금 명단이 언제 업로드된 것인지(=가장 오래된 추가일) 기준으로 표시
              const listMonth = subscribers.length > 0
                ? subscribers.reduce((min, s) => (s.created_at < min ? s.created_at : min), subscribers[0].created_at).slice(0, 7)
                : new Date().toISOString().slice(0, 7);

              return (
                <>
                  <div style={cardStyle}>
                    <p style={{ margin: "0 0 4px", fontSize: 12, fontWeight: 600, color: "var(--on-surface-variant)" }}>
                      수신거부 현황 ({listMonth} 명단 기준)
                    </p>
                    <p style={{ margin: 0, fontSize: 28, fontWeight: 700 }}>{unsubRate}%</p>
                    <p style={{ margin: "2px 0 0", fontSize: 13, color: "var(--on-surface-variant)" }}>
                      {unsubbed.length.toLocaleString()} / {totalSubs.toLocaleString()}명 · 발송 대상에서는 제외되지 않고 집계만 됨
                    </p>
                  </div>

                  {recentUnsub.length > 0 && (
                    <div style={{ ...cardStyle, padding: 0, overflow: "hidden" }}>
                      <p style={{ margin: 0, padding: "14px 16px 8px", fontSize: 12, fontWeight: 600, color: "var(--on-surface-variant)" }}>
                        최근 수신거부 (최대 10건)
                      </p>
                      <div style={{ overflowX: "auto" }}>
                        <table style={{ width: "100%", minWidth: 420, borderCollapse: "collapse", fontSize: 13 }}>
                          <thead>
                            <tr style={{ background: "var(--surface-container-high)" }}>
                              <th style={thStyle}>이메일</th>
                              <th style={thStyle}>이름</th>
                              <th style={thStyle}>수신거부일</th>
                            </tr>
                          </thead>
                          <tbody>
                            {recentUnsub.map((s) => (
                              <tr key={s.id} style={{ borderTop: "1px solid var(--surface-container-highest)" }}>
                                <td style={tdStyle}>{s.email}</td>
                                <td style={tdStyle}>{s.name ?? "-"}</td>
                                <td style={tdStyle}>{new Date(s.unsubscribed_at!).toLocaleDateString("ko-KR")}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </>
              );
            })()}

            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
              <span style={{ fontSize: 13, color: "var(--on-surface-variant)" }}>
                총 <strong>{subscribers.length}명</strong> / 활성 <strong>{subscribers.filter((s) => s.is_active).length}명</strong>
                <button
                  onClick={openSnapshotModal}
                  style={{
                    marginLeft: 10, padding: "3px 10px", borderRadius: 20, fontSize: 12,
                    border: "1px solid var(--surface-container-highest)",
                    background: "var(--surface-container)", color: "var(--on-surface-variant)",
                    cursor: "pointer", fontWeight: 500,
                  }}
                >
                  지난 명단 기록
                </button>
              </span>
              {selectedSubIds.size > 0 && (
                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    onClick={handleBulkActivate}
                    disabled={bulkActivating}
                    style={{
                      display: "flex", alignItems: "center", gap: 5,
                      padding: "6px 14px", borderRadius: 6, border: "none",
                      background: "var(--color-success)", color: "var(--color-on-fill)",
                      fontWeight: 600, fontSize: 13,
                      cursor: bulkActivating ? "not-allowed" : "pointer",
                      opacity: bulkActivating ? 0.6 : 1,
                    }}
                  >
                    {bulkActivating ? "처리 중..." : `선택 ${selectedSubIds.size}명 활성화`}
                  </button>
                  <button
                    onClick={handleBulkDeactivate}
                    disabled={bulkDeactivating}
                    style={{
                      display: "flex", alignItems: "center", gap: 5,
                      padding: "6px 14px", borderRadius: 6, border: "none",
                      background: "var(--color-warning)", color: "var(--color-on-fill)",
                      fontWeight: 600, fontSize: 13,
                      cursor: bulkDeactivating ? "not-allowed" : "pointer",
                      opacity: bulkDeactivating ? 0.6 : 1,
                    }}
                  >
                    {bulkDeactivating ? "처리 중..." : `선택 ${selectedSubIds.size}명 비활성화`}
                  </button>
                  <button
                    onClick={handleBulkDelete}
                    disabled={bulkDeleting}
                    style={{
                      display: "flex", alignItems: "center", gap: 5,
                      padding: "6px 14px", borderRadius: 6, border: "none",
                      background: "var(--color-danger)", color: "var(--color-on-fill)",
                      fontWeight: 600, fontSize: 13,
                      cursor: bulkDeleting ? "not-allowed" : "pointer",
                      opacity: bulkDeleting ? 0.6 : 1,
                    }}
                  >
                    <Trash2 size={13} />
                    {bulkDeleting ? "삭제 중..." : `선택 ${selectedSubIds.size}명 삭제`}
                  </button>
                </div>
              )}
            </div>

            {subLoading ? (
              <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--on-surface-variant)", fontSize: 14 }}>
                <Loader2 size={16} style={{ animation: "spin 1s linear infinite" }} />
                불러오는 중...
              </div>
            ) : (
              <div style={{ ...cardStyle, padding: 0, overflowX: "auto" }}>
                <table style={{ width: "100%", minWidth: 640, borderCollapse: "collapse", fontSize: 13 }}>
                  <thead>
                    <tr style={{ background: "var(--surface-container-high)" }}>
                      <th style={{ ...thStyle, textAlign: "center", width: 36 }}>
                        <input
                          type="checkbox"
                          checked={subscribers.length > 0 && subscribers.every((s) => selectedSubIds.has(s.id))}
                          onChange={() => {
                            const allSelected = subscribers.every((s) => selectedSubIds.has(s.id));
                            setSelectedSubIds(allSelected ? new Set() : new Set(subscribers.map((s) => s.id)));
                          }}
                          style={{ width: 14, height: 14, cursor: "pointer" }}
                        />
                      </th>
                      <th style={thStyle}>이름</th>
                      <th style={thStyle}>이메일</th>
                      <th style={{ ...thStyle, textAlign: "center" }}>활성</th>
                      <th style={thStyle}>추가일</th>
                      <th style={thStyle}>수신거부일</th>
                      <th style={{ ...thStyle, textAlign: "center" }}>삭제</th>
                    </tr>
                  </thead>
                  <tbody>
                    {subscribers.length === 0 ? (
                      <tr>
                        <td colSpan={7} style={{ padding: "20px", textAlign: "center", color: "var(--on-surface-variant)" }}>
                          등록된 수신자가 없습니다.
                        </td>
                      </tr>
                    ) : (
                      subscribers.map((sub) => (
                        <tr key={sub.id} style={{
                          borderTop: "1px solid var(--surface-container-highest)",
                          background: selectedSubIds.has(sub.id) ? "color-mix(in srgb, #dc2626 6%, transparent)" : undefined,
                        }}>
                          <td style={{ ...tdStyle, textAlign: "center" }}>
                            <input
                              type="checkbox"
                              checked={selectedSubIds.has(sub.id)}
                              onChange={() => {
                                setSelectedSubIds((prev) => {
                                  const s = new Set(prev);
                                  if (s.has(sub.id)) {
                                    s.delete(sub.id);
                                  } else {
                                    s.add(sub.id);
                                  }
                                  return s;
                                });
                              }}
                              style={{ width: 14, height: 14, cursor: "pointer" }}
                            />
                          </td>
                          <td style={tdStyle}>{sub.name ?? "-"}</td>
                          <td style={tdStyle}>{sub.email}</td>
                          <td style={{ ...tdStyle, textAlign: "center" }}>
                            <button
                              onClick={() => handleToggle(sub)}
                              style={{ background: "none", border: "none", cursor: "pointer", padding: 0, lineHeight: 0 }}
                              title={sub.is_active ? "비활성화" : "활성화"}
                            >
                              {sub.is_active ? (
                                <ToggleRight size={22} color="var(--primary)" />
                              ) : (
                                <ToggleLeft size={22} color="var(--on-surface-variant)" />
                              )}
                            </button>
                          </td>
                          <td style={tdStyle}>
                            {new Date(sub.created_at).toLocaleDateString("ko-KR")}
                          </td>
                          <td style={tdStyle}>
                            {sub.unsubscribed_at
                              ? <span style={{ color: "var(--color-danger)" }}>{new Date(sub.unsubscribed_at).toLocaleDateString("ko-KR")} (본인 신청)</span>
                              : "-"}
                          </td>
                          <td style={{ ...tdStyle, textAlign: "center" }}>
                            <button
                              onClick={() => handleDelete(sub.id)}
                              style={{ background: "none", border: "none", cursor: "pointer", padding: 0, lineHeight: 0, color: "var(--color-danger)" }}
                              title="삭제"
                            >
                              <Trash2 size={15} />
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* ── HISTORY TAB ── */}
        {tab === "history" && (
          <div>
            {historyLoading ? (
              <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--on-surface-variant)", fontSize: 14 }}>
                <Loader2 size={16} style={{ animation: "spin 1s linear infinite" }} />
                불러오는 중...
              </div>
            ) : (
              <>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 14, marginBottom: 8, alignItems: "center" }}>
                  <div ref={statusDropdownRef} style={{ position: "relative" }}>
                    <button
                      onClick={() => setStatusDropdownOpen((o) => !o)}
                      style={{
                        padding: "6px 10px", borderRadius: 6, border: "1px solid var(--surface-container-highest)",
                        fontSize: 13, background: "var(--surface-container)", color: "var(--on-surface)",
                        cursor: "pointer", display: "flex", alignItems: "center", gap: 6,
                      }}
                    >
                      {historyStatusFilter.size === HISTORY_STATUSES.length
                        ? "전체 상태"
                        : historyStatusFilter.size === 0
                          ? "상태 선택 안 함"
                          : HISTORY_STATUSES.filter((s) => historyStatusFilter.has(s)).map((s) => HISTORY_STATUS_LABELS[s]).join(", ")}
                      <span style={{ fontSize: 10, color: "var(--on-surface-variant)" }}>▾</span>
                    </button>
                    {statusDropdownOpen && (
                      <div style={{
                        position: "absolute", top: "calc(100% + 4px)", left: 0, zIndex: 1000, minWidth: 140,
                        background: "var(--surface-container-lowest)", border: "1px solid var(--surface-container-highest)", opacity: 1,
                        borderRadius: 8, padding: 6, boxShadow: "0 4px 20px rgba(0,0,0,0.25)",
                      }}>
                        {HISTORY_STATUSES.map((s) => {
                          const checked = historyStatusFilter.has(s);
                          return (
                            <label key={s} style={{
                              display: "flex", alignItems: "center", gap: 8, padding: "5px 8px",
                              fontSize: 13, cursor: "pointer", borderRadius: 5, whiteSpace: "nowrap",
                              color: "var(--on-surface)", background: "var(--surface-container-lowest)",
                            }}>
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => {
                                  setHistoryStatusFilter((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(s)) {
                                      next.delete(s);
                                    } else {
                                      next.add(s);
                                    }
                                    return next;
                                  });
                                }}
                                style={{ width: 13, height: 13, cursor: "pointer" }}
                              />
                              {HISTORY_STATUS_LABELS[s]}
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                  <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    <input
                      type="date"
                      value={historyDateFrom}
                      onChange={(e) => setHistoryDateFrom(e.target.value)}
                      style={{ padding: "5px 8px", borderRadius: 6, border: "1px solid var(--surface-container-highest)", fontSize: 12, background: "var(--surface-container)", color: "var(--on-surface)" }}
                    />
                    <span style={{ fontSize: 12, color: "var(--on-surface-variant)" }}>~</span>
                    <input
                      type="date"
                      value={historyDateTo}
                      onChange={(e) => setHistoryDateTo(e.target.value)}
                      style={{ padding: "5px 8px", borderRadius: 6, border: "1px solid var(--surface-container-highest)", fontSize: 12, background: "var(--surface-container)", color: "var(--on-surface)" }}
                    />
                    {(historyDateFrom || historyDateTo) && (
                      <button
                        onClick={() => { setHistoryDateFrom(""); setHistoryDateTo(""); }}
                        style={{ background: "none", border: "none", cursor: "pointer", fontSize: 12, color: "var(--primary)", textDecoration: "underline" }}
                      >
                        초기화
                      </button>
                    )}
                  </div>
                  <span style={{ fontSize: 12, color: "var(--on-surface-variant)" }}>
                    {filteredIssues.length}건 표시 중 (전체 {issues.length}건)
                  </span>
                </div>
                <div style={{ ...cardStyle, padding: 0, overflowX: "auto" }}>
                  <table style={{ width: "100%", minWidth: 560, borderCollapse: "collapse", fontSize: 13 }}>
                    <thead>
                      <tr style={{ background: "var(--surface-container-high)" }}>
                        <th style={thStyle}>Vol</th>
                        <th style={thStyle}>날짜</th>
                        <th style={{ ...thStyle, textAlign: "center" }}>발송</th>
                        <th style={{ ...thStyle, textAlign: "center" }}>성공</th>
                        <th style={{ ...thStyle, textAlign: "center" }}>실패</th>
                        <th style={{ ...thStyle, textAlign: "center" }}>오픈률</th>
                        <th style={thStyle}>상태</th>
                        <th style={{ ...thStyle, textAlign: "center" }}>재발송</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredIssues.length === 0 ? (
                        <tr>
                          <td colSpan={8} style={{ padding: "20px", textAlign: "center", color: "var(--on-surface-variant)" }}>
                            {issues.length === 0 ? "발송 이력이 없습니다." : "조건에 맞는 이력이 없습니다."}
                          </td>
                        </tr>
                      ) : (
                        filteredIssues.map((issue) => {
                          const s = issue.status;
                          const statusBg    = s === "sent" ? "#D4EDDA" : s === "partial" ? "#FFF3CD" : s === "sending" ? "#D1ECF1" : s === "failed" ? "#F8D7DA" : "var(--surface-container-highest)";
                          const statusColor = s === "sent" ? "#155724" : s === "partial" ? "#856404" : s === "sending" ? "#0c5460" : s === "failed" ? "#721C24" : "var(--on-surface-variant)";
                          const statusLabel = HISTORY_STATUS_LABELS[s] ?? s;
                          const reservation = Array.isArray(issue.newsletter_schedules) ? issue.newsletter_schedules[0] : issue.newsletter_schedules;
                          const canResend   = (s === "partial" || s === "failed" || s === "sending") && !!issue.html_content;
                          const unsent      = unsentMap[issue.id] ?? [];
                          const checked     = checkedEmails[issue.id] ?? new Set<string>();
                          const isPanelOpen = unsentPanel === issue.id;
                          const allEmails   = unsent.map(u => u.email);
                          const allChecked  = allEmails.length > 0 && allEmails.every(e => checked.has(e));

                          return (
                          <React.Fragment key={issue.id}>
                          <tr style={{ borderTop: "1px solid var(--surface-container-highest)" }}>
                            <td style={tdStyle}>Vol.{issue.vol_number}
                              {reservation && <div style={{ marginTop: 4, fontSize: 11, color: "var(--primary)", fontWeight: 600 }}
                                title={`예약 시각: ${new Date(reservation.scheduled_at).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })} (한국시간)`}>
                                {reservation.status === "cancelled" ? "예약 취소·중지" : "예약 발송"}
                              </div>}
                            </td>
                            <td style={tdStyle}>
                              {issue.sent_at
                                ? new Date(issue.sent_at).toLocaleDateString("ko-KR")
                                : new Date(issue.created_at).toLocaleDateString("ko-KR")}
                            </td>
                            <td style={{ ...tdStyle, textAlign: "center" }}>
                              <button onClick={() => fetchIssueLogs(issue, "all")}
                                style={{ background: "none", border: "none", cursor: "pointer",
                                  color: "var(--primary)", fontWeight: 700, fontSize: 13, textDecoration: "underline" }}
                                title="전체 발송 내역 보기">
                                {issue.total_sent + issue.total_failed}
                              </button>
                            </td>
                            <td style={{ ...tdStyle, textAlign: "center", color: "var(--color-success-fg)", fontWeight: 600 }}>
                              {issue.total_sent}
                            </td>
                            <td style={{ ...tdStyle, textAlign: "center" }}>
                              {issue.total_failed > 0 ? (
                                <button onClick={() => fetchIssueLogs(issue, "failed")}
                                  style={{ background: "none", border: "none", cursor: "pointer",
                                    color: "var(--color-danger)", fontWeight: 700, fontSize: 13, textDecoration: "underline" }}
                                  title="실패 로그만 보기">
                                  {issue.total_failed}
                                </button>
                              ) : <span>0</span>}
                            </td>
                            <td style={{ ...tdStyle, textAlign: "center" }}>
                              {new Date(issue.sent_at ?? issue.created_at) >= OPEN_TRACKING_SINCE ? (
                                issue.total_sent > 0 ? (
                                  <span className="fast-tooltip">
                                    {Math.round((issue.opened_count / issue.total_sent) * 100)}%
                                    <span className="fast-tooltip-text">{issue.opened_count} / {issue.total_sent}명 오픈</span>
                                  </span>
                                ) : <span>—</span>
                              ) : (
                                <span style={{ color: "var(--on-surface-variant)" }} title="2026-07-30부터 오픈 트래킹 시작">측정 전</span>
                              )}
                            </td>
                            <td style={tdStyle}>
                              <span style={{ display: "inline-block", padding: "2px 8px", borderRadius: 4,
                                fontSize: 11, fontWeight: 600, background: statusBg, color: statusColor }}>
                                {statusLabel}
                              </span>
                              {s === "sending" && (
                                <button
                                  onClick={() => handleRecoverStatus(issue)}
                                  disabled={recoveringId === issue.id}
                                  title="실제 발송 로그 기준으로 상태 복구"
                                  style={{
                                    marginLeft: 6, padding: "2px 7px", borderRadius: 4, fontSize: 11,
                                    border: "1px solid var(--color-info-fg)", background: "transparent", color: "var(--color-info-fg)",
                                    cursor: recoveringId === issue.id ? "not-allowed" : "pointer",
                                    opacity: recoveringId === issue.id ? 0.6 : 1, fontWeight: 600,
                                  }}
                                >
                                  {recoveringId === issue.id ? "..." : "복구"}
                                </button>
                              )}
                            </td>
                            {/* 미수신자 보기 버튼 */}
                            <td style={{ ...tdStyle, textAlign: "center" }}>
                              {canResend ? (
                                <button
                                  onClick={() => toggleUnsentPanel(issue)}
                                  style={{
                                    padding: "4px 10px", borderRadius: 5,
                                    border: `1px solid ${isPanelOpen ? "var(--primary)" : "var(--outline-variant)"}`,
                                    background: isPanelOpen ? "color-mix(in srgb, var(--primary) 10%, transparent)" : "var(--surface-container)",
                                    color: isPanelOpen ? "var(--primary)" : "var(--on-surface-variant)",
                                    fontWeight: 600, fontSize: 12, cursor: "pointer", whiteSpace: "nowrap",
                                  }}
                                >
                                  {unsentLoading === issue.id
                                    ? <Loader2 size={11} style={{ animation: "spin 1s linear infinite", verticalAlign: "middle" }} />
                                    : isPanelOpen ? "▲ 닫기" : "↩ 미수신자"}
                                </button>
                              ) : (
                                <span style={{ fontSize: 12, color: "var(--on-surface-variant)" }}>—</span>
                              )}
                            </td>
                          </tr>

                          {/* 재발송 결과 메시지 */}
                          {resendResult[issue.id] && (
                            <tr key={`${issue.id}-result`}
                              style={{ background: resendResult[issue.id].startsWith("✅") ? "var(--color-success-bg)" : "var(--color-danger-bg)" }}>
                              <td colSpan={8} style={{ padding: "6px 14px", fontSize: 12, fontWeight: 600,
                                color: resendResult[issue.id].startsWith("✅") ? "var(--color-success-fg)" : "var(--color-danger-fg)" }}>
                                {resendResult[issue.id]}
                              </td>
                            </tr>
                          )}

                          {/* 미수신자 패널 */}
                          {isPanelOpen && (
                            <tr key={`${issue.id}-unsent`}>
                              <td colSpan={8} style={{ padding: "0 0 4px" }}>
                                <div style={{
                                  margin: "0 4px 8px",
                                  border: "1px solid var(--surface-container-highest)",
                                  borderRadius: 8, overflow: "hidden",
                                  background: "var(--surface-container-low)",
                                }}>
                                  {/* 패널 헤더 */}
                                  <div style={{
                                    display: "flex", alignItems: "center", justifyContent: "space-between",
                                    padding: "10px 14px",
                                    background: "var(--surface-container)",
                                    borderBottom: "1px solid var(--surface-container-highest)",
                                  }}>
                                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                                      <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer", fontSize: 13, fontWeight: 600 }}>
                                        <input
                                          type="checkbox"
                                          checked={allChecked}
                                          onChange={() => toggleAllCheck(issue.id, allEmails)}
                                          style={{ width: 15, height: 15, cursor: "pointer" }}
                                        />
                                        전체선택
                                      </label>
                                      <span style={{ fontSize: 12, color: "var(--on-surface-variant)" }}>
                                        미수신자 {unsent.length}명 중 {checked.size}명 선택
                                      </span>
                                    </div>
                                    <button
                                      onClick={() => handleResend(issue)}
                                      disabled={resendingId === issue.id || checked.size === 0}
                                      style={{
                                        display: "flex", alignItems: "center", gap: 5,
                                        padding: "6px 14px", borderRadius: 6, border: "none",
                                        background: checked.size === 0 ? "var(--surface-container-highest)" : "var(--primary)",
                                        color: checked.size === 0 ? "var(--on-surface-variant)" : "var(--color-on-fill)",
                                        fontWeight: 700, fontSize: 13,
                                        cursor: (resendingId === issue.id || checked.size === 0) ? "not-allowed" : "pointer",
                                        opacity: resendingId === issue.id ? 0.6 : 1,
                                      }}
                                    >
                                      {resendingId === issue.id
                                        ? <><Loader2 size={13} style={{ animation: "spin 1s linear infinite" }} /> 발송 중...</>
                                        : `↩ ${checked.size}명에게 재발송`}
                                    </button>
                                  </div>

                                  {/* 미수신자 목록 */}
                                  {unsentLoading === issue.id ? (
                                    <div style={{ padding: "16px 14px", fontSize: 13, color: "var(--on-surface-variant)" }}>
                                      불러오는 중...
                                    </div>
                                  ) : unsent.length === 0 ? (
                                    <div style={{ padding: "16px 14px", fontSize: 13, color: "var(--color-success-fg)", fontWeight: 600 }}>
                                      ✅ 모든 활성 수신자가 이미 수신했습니다.
                                    </div>
                                  ) : (
                                    <div style={{ maxHeight: 320, overflowY: "auto" }}>
                                      {unsent.map(u => {
                                        const err = u.error_message;
                                        const isTimeout = err?.includes("timeout") || err?.includes("Too many concurrent");
                                        const isAddrErr = !isTimeout && !!err;
                                        const errLabel = isTimeout ? "재시도가능" : isAddrErr ? "주소오류" : null;
                                        const errStyle = isAddrErr
                                          ? { background: "var(--color-danger-bg)", color: "var(--color-danger-fg)" }
                                          : { background: "var(--color-warning-bg)", color: "var(--color-warning-fg)" };
                                        return (
                                          <div key={u.email} style={{
                                            display: "flex", alignItems: "center", gap: 8,
                                            padding: "8px 14px",
                                            borderBottom: "1px solid var(--surface-container-highest)",
                                            background: checked.has(u.email)
                                              ? "color-mix(in srgb, var(--primary) 6%, transparent)"
                                              : "transparent",
                                          }}>
                                            <input
                                              type="checkbox"
                                              checked={checked.has(u.email)}
                                              onChange={() => toggleCheck(issue.id, u.email)}
                                              style={{ width: 14, height: 14, cursor: "pointer", flexShrink: 0 }}
                                            />
                                            <span style={{ fontSize: 13, color: "var(--on-surface)", flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{u.email}</span>
                                            {u.name && (
                                              <span style={{ fontSize: 12, color: "var(--on-surface-variant)", flexShrink: 0 }}>{u.name}</span>
                                            )}
                                            {errLabel && (
                                              <span style={{ fontSize: 11, padding: "2px 6px", borderRadius: 4, fontWeight: 600, flexShrink: 0, ...errStyle }}>
                                                {errLabel}
                                              </span>
                                            )}
                                            {isAddrErr && (
                                              <button
                                                onClick={() => handleDeactivate(issue.id, u.id, u.email)}
                                                disabled={deactivating === u.id}
                                                title="구독 비활성화"
                                                style={{
                                                  flexShrink: 0, padding: "2px 7px", borderRadius: 4, border: "1px solid var(--color-danger-bg)",
                                                  background: "transparent", color: "var(--color-danger-fg)", fontSize: 11, fontWeight: 600, cursor: "pointer",
                                                  opacity: deactivating === u.id ? 0.5 : 1,
                                                }}
                                              >
                                                {deactivating === u.id ? "..." : "비활성화"}
                                              </button>
                                            )}
                                          </div>
                                        );
                                      })}
                                    </div>
                                  )}
                                </div>
                              </td>
                            </tr>
                          )}
                          </React.Fragment>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
                {hiddenByDefaultRange && (
                  <div style={{ textAlign: "center", marginTop: 10 }}>
                    <button
                      onClick={() => setHistoryShowAll(true)}
                      style={{ padding: "6px 16px", borderRadius: 6, border: "1px solid var(--surface-container-highest)",
                        background: "var(--surface-container)", color: "var(--on-surface)", fontSize: 13, cursor: "pointer" }}
                    >
                      더보기 (전체 {issues.length}건)
                    </button>
                  </div>
                )}

                {selectedIssue && (
                  <div style={{ marginTop: 12, background: "var(--surface-container)", borderRadius: 8, padding: 16 }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
                      <p style={{ margin: 0, fontSize: 13, fontWeight: 700, color: logMode === "failed" ? "var(--color-danger)" : "var(--on-surface)" }}>
                        Vol.{selectedIssue.vol_number} {logMode === "failed" ? "실패 내역" : "전체 발송 내역"}
                      </p>
                      <button
                        onClick={() => { setSelectedIssue(null); setIssueLogs([]); }}
                        style={{ background: "none", border: "none", cursor: "pointer", fontSize: 18, color: "var(--on-surface-variant)", lineHeight: 1 }}
                      >×</button>
                    </div>
                    {logsLoading ? (
                      <p style={{ fontSize: 13, color: "var(--on-surface-variant)" }}>불러오는 중...</p>
                    ) : issueLogs.length === 0 ? (
                      <p style={{ fontSize: 13, color: "var(--on-surface-variant)" }}>로그가 없습니다.</p>
                    ) : (
                      <div style={{ overflowX: "auto" }}>
                        <table style={{ width: "100%", minWidth: 480, borderCollapse: "collapse", fontSize: 12 }}>
                          <thead>
                            <tr style={{ background: "var(--surface-container-high)" }}>
                              <th style={{ ...thStyle, fontSize: 12 }}>이메일</th>
                              <th style={{ ...thStyle, fontSize: 12, textAlign: "center" }}>상태</th>
                              {logMode === "all" && <th style={{ ...thStyle, fontSize: 12 }}>오류</th>}
                              <th style={{ ...thStyle, fontSize: 12 }}>시간</th>
                            </tr>
                          </thead>
                          <tbody>
                            {issueLogs.map(log => (
                              <tr key={log.id} style={{ borderTop: "1px solid var(--surface-container-highest)" }}>
                                <td style={{ ...tdStyle, fontSize: 12 }}>{log.email}</td>
                                <td style={{ ...tdStyle, fontSize: 12, textAlign: "center" }}>
                                  <span style={{
                                    display: "inline-block", padding: "1px 7px", borderRadius: 4, fontSize: 11, fontWeight: 600,
                                    background: log.status === "success" ? "var(--color-success-bg)" : "var(--color-danger-bg)",
                                    color: log.status === "success" ? "var(--color-success-fg)" : "var(--color-danger-fg)",
                                  }}>
                                    {log.status === "success" ? "성공" : "실패"}
                                  </span>
                                </td>
                                {logMode === "all" && (
                                  <td style={{ ...tdStyle, fontSize: 12, color: "var(--color-danger)" }}>{log.error_message ?? "-"}</td>
                                )}
                                <td style={{ ...tdStyle, fontSize: 12, whiteSpace: "nowrap" }}>
                                  {log.sent_at ? new Date(log.sent_at).toLocaleString("ko-KR") : "-"}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        )}

      </div>

        {/* ── 지난 명단 기록 (모달) ── */}
        {showSnapshotModal && (
          <div style={{
            position: "fixed", inset: 0, background: "rgba(0,0,0,0.4)", zIndex: 999,
            display: "flex", alignItems: "center", justifyContent: "center",
          }}>
            <div style={{ background: "var(--surface-container-lowest)", borderRadius: 12, padding: 24, width: 460, maxHeight: "85vh", overflowY: "auto", boxShadow: "0 8px 32px rgba(0,0,0,0.18)" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                <p style={{ margin: 0, fontWeight: 700, fontSize: 15 }}>지난 명단 기록</p>
                <button onClick={() => setShowSnapshotModal(false)}
                  style={{ background: "none", border: "none", cursor: "pointer", fontSize: 18, color: "var(--on-surface-variant)", lineHeight: 1 }}>×</button>
              </div>
              <p style={{ margin: "0 0 14px", fontSize: 12, color: "var(--on-surface-variant)", lineHeight: 1.6 }}>
                명단을 전체 삭제하기 직전마다 그 시점의 총원·수신거부 인원을 자동으로 남겨둔 기록입니다. 매달 명단을 통째로 교체해도 이전 기수 현황은 여기서 확인할 수 있습니다.
              </p>
              {snapshotsLoading ? (
                <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--on-surface-variant)", fontSize: 13 }}>
                  <Loader2 size={14} style={{ animation: "spin 1s linear infinite" }} />
                  불러오는 중...
                </div>
              ) : snapshots.length === 0 ? (
                <p style={{ fontSize: 13, color: "var(--on-surface-variant)", textAlign: "center", padding: "16px 0" }}>
                  아직 기록이 없습니다. 명단을 전체 삭제하면 그 시점 기록이 여기 남습니다.
                </p>
              ) : (
                <div style={{ overflowX: "auto" }}>
                  <table style={{ width: "100%", minWidth: 380, borderCollapse: "collapse", fontSize: 13 }}>
                    <thead>
                      <tr style={{ background: "var(--surface-container-high)" }}>
                        <th style={thStyle}>날짜</th>
                        <th style={{ ...thStyle, textAlign: "center" }}>총원</th>
                        <th style={{ ...thStyle, textAlign: "center" }}>수신거부</th>
                        <th style={{ ...thStyle, textAlign: "center" }}>거부율</th>
                      </tr>
                    </thead>
                    <tbody>
                      {snapshots.map((snap) => (
                        <tr key={snap.id} style={{ borderTop: "1px solid var(--surface-container-highest)" }}>
                          <td style={tdStyle}>{new Date(snap.snapshot_date).toLocaleDateString("ko-KR")}</td>
                          <td style={{ ...tdStyle, textAlign: "center" }}>{snap.total_count.toLocaleString()}</td>
                          <td style={{ ...tdStyle, textAlign: "center" }}>{snap.unsubscribed_count.toLocaleString()}</td>
                          <td style={{ ...tdStyle, textAlign: "center" }}>
                            {snap.total_count ? Math.round((snap.unsubscribed_count / snap.total_count) * 100) : 0}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── 매뉴얼 (모달) ── */}
        <HelpPanel title="뉴스레터 관리 매뉴얼" open={helpOpen} onOpenChange={setHelpOpen}>
          <div style={{ fontSize: 14, lineHeight: 1.75, color: "var(--on-surface)" }}>

            <p style={{ margin: "0 0 16px", fontSize: 13, color: "var(--on-surface-variant)" }}>
              뉴스레터 발간 순서에 따라 정리한 운영 가이드입니다.
            </p>

            <Section title="STEP 1 · 뉴스 콘텐츠 준비">
              <Item text="뉴스룸 관리자에서 이번 호에 넣을 기사를 발행 상태로 확인" />
              <Item text="카테고리별 대표 기사는 순서를 맨 위로 올려 TOP 지정" />
              <Indent><b>카드 선정 로직 (카테고리별 2개):</b></Indent>
              <Indent>① 가장 최근 큐레이션 실행 이후 발행된 기사(메인 표시 중) 중에서, 큐레이션 보드의 표시 순서가 앞선 2건을 씁니다. 보드에서 순서를 바꾸면 그대로 반영됩니다.</Indent>
              <Indent>② 메인 표시 중인 기사가 한 건도 없을 때만 최근 2주 내 발행 기사를 최신순으로 보충합니다. 1건만 있으면 2주 전 기사로 억지로 채우지 않고 1건만 나갑니다.</Indent>
              <Indent><b>카테고리:</b> MICE / Tourism / EZPMP / AI — 각각 독립 선정</Indent>
              <Note>모든 뉴스 카드 클릭 시 EZ데이터허브(micedx.ezpmp.co.kr)로 연결됩니다.</Note>
            </Section>

            <Section title="STEP 2 · 행사 데이터 확인">
              <Item text="EZ Letter Pick(4칸): 공개 행사 중 동시개최 부속 행사를 뺀 대표 행사, 시작일이 오늘~30일 이내인 행사만 후보입니다. 관리자 ⭐ 이즈픽을 가장 먼저(14일 이내 → 30일 이내 순) 넣고, 남는 자리는 행사 점수 순으로 채웁니다(14일 이내 우선). 최근 2개 호에 나온 행사는 제외합니다." />
              <Item text="같은 장소·같은 날 행사는 점수 1위만 남기고, 같은 날 이미 발송된 호가 있으면 그 호의 추천 행사를 그대로 다시 씁니다." />
              <Indent><b>이미지 우선순위:</b> 직접 등록 이미지 → 네이버 이미지 자동 검색 → 웹사이트 og:image → EZ 로고</Indent>
              <Indent><b>설명 문구 우선순위:</b> DB description → Gemini AI 자동 생성 후 DB 저장</Indent>
              <Indent><b>Pick 선정 기준:</b> 행사 점수(이름·분야 키워드의 희소성, 공공·기관·파트너·동종 업계 주최 가산, 수행실적 발주처 일치 등)가 높은 순. 산식은 정합성 관리 &gt; 행사 점수에서 확인합니다.</Indent>
              <Item text="Weekly Event List: 이번 주 시작 행사 중 스코어 13점 이상만 표시 (최대 7개, Pick 제외)" />
              <Indent><b>자동 제외 키워드:</b> 정기총회, 임시총회, 이사회, 간담회, 위원회, 강의, 교육, 워크숍, 세미나, 육아, 웨딩 등</Indent>
              <Note>산하 행사가 중복 노출되거나 관련 없는 행사가 뜨면 행사 관리에서 해당 행사를 비공개로 변경하세요.</Note>
            </Section>

            <Section title="STEP 3 · 인사말 작성">
              <Item text="'AI로 작성' 클릭 → 이번 호 뉴스 제목 + Pick 행사명 기반으로 Gemini가 자동 생성" />
              <Item text="한국 시간 기준 현재 월·계절·이번 호 뉴스 화제를 반영하고, 마지막은 'EZ하게 시작해볼까요?' 뉘앙스로 마무리합니다. 문체·조건은 'AI로 작성' 옆 '설정'에서 프롬프트를 고쳐 바꿀 수 있습니다." />
              <Item text="생성 후 직접 수정 가능" />
              <Note>페이지를 열면 콘텐츠를 백그라운드에서 미리 로드하므로 버튼 클릭 즉시 생성됩니다.</Note>
            </Section>

            <Section title="STEP 4 · 이미지 커스터마이징 (제목/헤더/인사말 카드)">
              <Item text="발송 탭 '제목 / 헤더 이미지 설정' 토글을 펼치면 나옵니다 (매일 쓰는 설정이 아니라 기본은 접혀있음)" />
              <Item text="자세한 설명·권장 사이즈는 '+ 새 헤더 이미지 추가' 옆 ⓘ 아이콘 참고" />
            </Section>

            <Section title="STEP 5 · 미리보기 확인">
              <Item text="'미리보기' 클릭 → 실제 이메일 레이아웃으로 확인" />
              <Item text="뉴스 카드·Pick 행사·Weekly List·인사말 전체 검토" />
              <Note>미리보기는 몇 번을 눌러도 Vol 번호가 올라가지 않습니다. DB에 기록되지 않습니다.</Note>
            </Section>

            <Section title="STEP 6 · 발송">
              <Item text="'발송' 버튼 클릭 → 활성 수신자 전체에게 발송" />
              <Item text="발송 완료 시 자동으로 기록되며 다음 호 Vol 번호가 자동 증가합니다." />
              <Note>미리보기와 수동 발송의 Vol 번호는 발송 완료(sent)된 호 수 + 1로 계산됩니다. 일부만 발송된 호(partial)는 세지 않으며, 발송 완료된 호가 없으면 Vol.01입니다.</Note>
            </Section>

            <Section title="STEP 7 · 발송 후 확인">
              <Item text="'이력' 탭에서 발송 건수·실패 건수 확인" />
              <Item text="실패 건수 클릭 시 실패한 이메일 주소와 오류 메시지 확인 가능" />
            </Section>

            <div style={{ borderTop: "1px solid var(--surface-container-highest)", margin: "20px 0 14px", paddingTop: 4 }}>
              <p style={{ fontSize: 12, fontWeight: 700, color: "var(--on-surface-variant)", margin: "0 0 10px", letterSpacing: "0.05em" }}>
                ─ 사전 설정 & 관리
              </p>
            </div>

            <Section title="📋 수신자 관리">
              <Item text="개별 추가: 이메일 + 이름(선택) 입력 후 추가" />
              <Item text="엑셀 일괄 업로드: 사내 연락망을 그대로 올리면 직급(A·G열)·이름(B·H열)·이메일 아이디(E·K열)를 읽고, 이메일이 없거나 직급에 ^가 붙은 인원(정규직 외)은 제외합니다. 올리면 저장하기 전에 발송 대상을 미리보기로 보여주니 확인 후 반영하세요." />
              <Item text="연락망 형식이 아닌 엑셀은 시트·열 위치와 상관없이 이메일을 찾아 읽고, '템플릿 다운로드'의 email(필수)·name(선택) 양식도 그대로 쓸 수 있습니다." />
              <Item text="토글로 개별 활성/비활성 전환 — 비활성 수신자에게는 발송되지 않음" />
              <Note>중복 이메일은 자동 스킵됩니다.</Note>
            </Section>

            <Section title="⚙️ 자동 발송 (Cron) 설정">
              <Item text="발송 요일을 체크박스로 다중 선택 — 해당 요일이 아닌 날은 자동 스킵" />
              <Item text="기본 인사말 설정 가능 (자동 발송 시 사용, 비워두면 빈 인사말)" />
            </Section>

            <Section title="🤖 자동 큐레이션 (뉴스 수집)">
              <Item text="Vercel 크론이 매일 09:00 KST에 호출하고, 큐레이션 설정의 자동 스케줄 요일(기본 화·목)일 때만 실제로 실행합니다" />
              <Item text="수집 소스(/admin/rss)에 등록된 활성 소스(지정 소스·검색 키워드)에서 기사를 수집하고, 조건을 통과한 기사만 자동 발행합니다" />
              <Item text="실패·경고 알림은 디스코드로 전송됩니다" />
              <Note>수동 실행: 큐레이션 보드의 [AI 큐레이션 실행] 버튼</Note>
            </Section>

            <Section title="🗂️ 행사 데이터 관리">
              <Item text="정합성 관리 → 행사 관리 탭에서 행사명·센터·주최기관·기간 직접 편집 (셀 클릭)" />
              <Item text="비공개 처리 시 팝업 → 키워드 추가하면 다음 수집 때 동일 유형 자동 비공개" />
              <Item text="🚫 자동 비공개 키워드 관리: 행사 탭 상단에서 키워드 추가/삭제" />
              <Item text="수집 변경 내역: 수집 후 신규·일정 변경 의심·동일 행사 의심·동시개최·값 변경·소스에서 사라진 행사를 검토 대기열에서 처리 (여러 건 선택해 한 번에 처리 가능)" />
              <Note>행사 데이터 수집: 정합성 관리 → 행사 관리 탭 → [행사 정보 가져오기] 버튼 (AKEI·KEOA·쇼알라). 분기마다 자동 수집도 돕니다.</Note>
            </Section>

            <Section title="🖼️ 행사 이미지 직접 등록">
              <Item text="발송 탭 → 🖼️ Pick 이미지 관리에서 직접 URL 입력 후 저장 → 저장된 이미지가 최우선 적용" />
              <Item text="자동으로 찾으려면 🔄 자동 버튼 클릭 (네이버 이미지 자동 검색)" />
              <Item text="목록에는 오늘 이후 행사 중 과거에 발송된 적 없는 행사만 표시됩니다. 이미 EZ Letter에 포함된 행사는 자동으로 제외됩니다." />
              <Note>이미지 우선순위: 직접 등록 URL → 네이버 검색 → 홈페이지 og:image → EZ 로고</Note>
            </Section>

            <Section title="하단 상시 배너">
              <Item text="발송 설정 탭 → '하단 상시 배너'에서 이미지 업로드 + 클릭 링크(선택) 입력 후 켜기" />
              <Item text="발송마다 고르는 게 아니라, 켜두면 다음 발송부터 계속 노출됩니다." />
              <Item text="시즌이 바뀌면 이미지만 새로 올리고 저장하면 됩니다 (링크·켜짐 상태는 그대로 유지)." />
              <Note>권장 사이즈: 가로 560px, 세로는 자유(보통 120~160px). 끄면 다음 발송부터 바로 사라집니다.</Note>
            </Section>

          </div>
        </HelpPanel>

        {/* ── Gmail 연동 (설정 탭 맨 아래) ── */}
        {tab === "settings" && (
          <div style={{ maxWidth: 520, marginTop: 24 }}>
            <p style={{ margin: "0 0 10px", fontSize: 14, fontWeight: 700 }}>Gmail 연동</p>
            {/* 상태 카드 */}
            <div style={{ ...cardStyle, display: "flex", alignItems: "center", gap: 16 }}>
              {gmailStatus === "loading" && <Loader2 size={20} style={{ animation: "spin 1s linear infinite", color: "var(--on-surface-variant)" }} />}
              {gmailStatus === "connected" && <CheckCircle size={20} style={{ color: "var(--color-success)" }} />}
              {gmailStatus === "disconnected" && <XCircle size={20} style={{ color: "var(--color-danger)" }} />}
              <div>
                <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 2 }}>
                  {gmailStatus === "loading" && "확인 중..."}
                  {gmailStatus === "connected" && "Gmail 연동됨"}
                  {gmailStatus === "disconnected" && "연동 안 됨"}
                </div>
                {gmailUpdatedAt && (
                  <div style={{ fontSize: 12, color: "var(--on-surface-variant)" }}>
                    마지막 인증: {new Date(gmailUpdatedAt).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })}
                  </div>
                )}
              </div>
            </div>

            {/* 인증 버튼 */}
            <a
              href="/api/gmail/auth"
              style={{
                display: "inline-flex", alignItems: "center", gap: 8,
                padding: "11px 22px", borderRadius: 8, fontSize: 14, fontWeight: 600,
                background: gmailStatus === "connected" ? "var(--surface-container-high)" : "var(--on-surface)",
                color: gmailStatus === "connected" ? "var(--on-surface)" : "var(--surface)",
                textDecoration: "none", marginBottom: 24,
              }}
            >
              <ExternalLink size={15} />
              {gmailStatus === "connected" ? "다시 인증 (재연동)" : "Google 계정으로 인증"}
            </a>

            {/* 안내 */}
            <div style={{ ...cardStyle, fontSize: 13, lineHeight: 1.75, color: "var(--on-surface-variant)" }}>
              <p style={{ margin: "0 0 8px", fontWeight: 600, color: "var(--on-surface)", fontSize: 14 }}>연동 용도</p>
              <ul style={{ margin: "0 0 16px", paddingLeft: 18 }}>
                <li>뉴스레터 <strong>자동 발송</strong>에 사용 (ez.micedx1@gmail.com)</li>
                <li>RSS 소스에서 <strong>Gmail 뉴스레터 수집</strong> 시에도 동일하게 사용</li>
              </ul>
              <p style={{ margin: "0 0 8px", fontWeight: 600, color: "var(--on-surface)", fontSize: 14 }}>토큰 만료 시</p>
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                <li>발송 또는 수집 실패 → 이 화면에서 [다시 인증] 클릭</li>
                <li>인증은 1회로 지속 유지됩니다.</li>
              </ul>
            </div>
          </div>
        )}

      <style>{`
        @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
      `}</style>
    </div>
  );
}

const thStyle: React.CSSProperties = {
  padding: "10px 14px",
  textAlign: "left",
  fontWeight: 600,
  color: "var(--on-surface-variant)",
  whiteSpace: "nowrap",
};

const tdStyle: React.CSSProperties = {
  padding: "10px 14px",
  color: "var(--on-surface)",
};

"use client";

// 설정 탭 — 뉴스레터 하단 상시 배너. 템플릿 카드와 같은 목록형 화면.
// 배너를 여러 개 등록해 두고 한 번에 하나만 켤 수 있다(켜면 다른 배너는 자동으로 꺼짐).
// 여러 개를 동시에 노출하는 기능은 필요해질 때 추가. 저장 형식·메일 반영은 src/lib/footer-banners.ts
import { useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { Badge, Button, Field, Modal, Switch } from "@/components/admin/ui";
import SettingsCard from "@/components/admin/SettingsCard";
import { type FooterBannerItem } from "@/lib/footer-banners";

function newId() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `b${Date.now()}${Math.random().toString(16).slice(2, 6)}`;
}

async function uploadImage(file: File): Promise<string> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch("/api/admin/newsletter/upload-image", { method: "POST", body: form });
  const json = await res.json();
  if (!res.ok || !json.url) throw new Error(json.error ?? "업로드 실패");
  return json.url as string;
}

function FilePreview({ file }: { file: File }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const reader = new FileReader();
    reader.onload = () => { if (alive) setUrl(typeof reader.result === "string" ? reader.result : null); };
    reader.readAsDataURL(file);
    return () => { alive = false; };
  }, [file]);
  return (
    <span style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 6 }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {url && <img src={url} alt="" style={{ maxHeight: 110, maxWidth: "100%", objectFit: "contain", borderRadius: 4 }} />}
      <span className="adm-sub" style={{ margin: 0 }}>{file.name}</span>
    </span>
  );
}

// 팝업으로 추가·수정 — editId 가 없으면 새 배너
type Editor = { editId: string | null; name: string; file: File | null; link: string };

export default function FooterBannersCard({ onSaved }: { onSaved?: () => void }) {
  const [banners, setBanners] = useState<FooterBannerItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [editorError, setEditorError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch("/api/admin/newsletter/footer-banner");
        const json = await res.json();
        if (alive && Array.isArray(json.data)) setBanners(json.data);
      } catch { /* 빈 목록 유지 */ }
      finally { if (alive) setLoading(false); }
    })();
    return () => { alive = false; };
  }, []);

  // 목록 전체를 저장하고 서버가 돌려준 목록으로 화면을 맞춘다. 실패하면 오류 문구를 던진다.
  async function save(list: FooterBannerItem[]) {
    const res = await fetch("/api/admin/newsletter/footer-banner", {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ banners: list }),
    });
    const json = await res.json();
    if (!Array.isArray(json.data)) throw new Error(json.error ?? "저장 실패");
    setBanners(json.data);
    onSaved?.();
  }

  async function run(list: FooterBannerItem[]) {
    setBusy(true); setError(null);
    try { await save(list); }
    catch (e) { setError(e instanceof Error ? e.message : "저장 실패"); }
    finally { setBusy(false); }
  }

  // 한 번에 하나만 노출 — 하나를 켜면 켜져 있던 다른 배너는 자동으로 꺼진다
  const toggle = (id: string, next: boolean) =>
    run(banners.map((b) => (b.id === id ? { ...b, enabled: next } : next ? { ...b, enabled: false } : b)));

  const remove = (b: FooterBannerItem, i: number) => {
    if (!window.confirm(`"${b.name || `배너 ${i + 1}`}" 배너를 삭제할까요?\n이미 발송한 메일에는 영향이 없고, 켜져 있었다면 다음 발송부터 빠집니다.`)) return;
    void run(banners.filter((x) => x.id !== b.id));
  };

  const openAdd = () => { setEditorError(null); setEditor({ editId: null, name: "", file: null, link: "" }); };
  const openEdit = (b: FooterBannerItem) => { setEditorError(null); setEditor({ editId: b.id, name: b.name ?? "", file: null, link: b.link_url ?? "" }); };

  async function submitEditor() {
    if (!editor) return;
    const current = editor.editId ? banners.find((b) => b.id === editor.editId) : null;
    if (!current && !editor.file) return;
    setBusy(true); setEditorError(null);
    try {
      const image_url = editor.file ? await uploadImage(editor.file) : current!.image_url;
      const link_url = editor.link.trim() || undefined;
      const name = editor.name.trim() || undefined;
      const list = current
        ? banners.map((b) => (b.id === current.id ? { ...b, name, image_url, link_url } : b))
        : [...banners, { id: newId(), name, image_url, link_url, enabled: !banners.some((b) => b.enabled) }];
      await save(list);
      setEditor(null);
    } catch (e) {
      setEditorError(e instanceof Error ? e.message : "저장 실패");
    } finally {
      setBusy(false);
    }
  }

  const onCount = banners.filter((b) => b.enabled).length;
  const summary = loading ? "불러오는 중…" : onCount > 0 ? "1개 노출 중" : banners.length > 0 ? `${banners.length}개 등록 · 꺼짐` : "꺼짐";
  const editing = editor?.editId ? banners.find((b) => b.id === editor.editId) : null;

  return (
    <SettingsCard title="하단 상시 배너" summary={summary}>
      <p className="adm-field__label" style={{ marginBottom: 8 }}>등록된 배너</p>
      {banners.length > 0 ? (
        <div className="adm-rows" style={{ marginBottom: 20 }}>
          {banners.map((b, i) => (
            <div key={b.id} className="adm-row">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={b.image_url} alt="" style={{ width: 160, aspectRatio: "560 / 140", objectFit: "cover", borderRadius: 6, border: "1px solid var(--adm-line)", background: "var(--surface-container)", flexShrink: 0 }} />
              <div className="adm-row__main">
                <div className="adm-row__name">
                  <span>{b.name || `배너 ${i + 1}`}</span>
                  {b.enabled && <Badge tone="success">노출 중</Badge>}
                </div>
                <div className="adm-row__meta" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {b.link_url ? `링크 ${b.link_url}` : "클릭 링크 없음"}
                </div>
              </div>
              <div className="adm-row__actions">
                <Switch checked={b.enabled} label={`${b.name || `배너 ${i + 1}`} 노출`} disabled={busy} onChange={(next) => void toggle(b.id, next)} />
                <Button size="sm" disabled={busy} onClick={() => openEdit(b)}>수정</Button>
                <Button size="sm" variant="danger" disabled={busy} onClick={() => remove(b, i)}>삭제</Button>
              </div>
            </div>
          ))}
        </div>
      ) : (
        !loading && <p className="adm-hint" style={{ margin: "0 0 20px" }}>등록된 배너가 없어요. 오른쪽 아래 [새 배너 추가]로 만들어 주세요.</p>
      )}

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <p className="adm-hint" style={{ margin: 0, lineHeight: 1.6, flex: 1, minWidth: 0 }}>
          배너를 여러 개 등록해 두고, 노출할 배너 하나만 켤 수 있습니다.<br />
          권장 사이즈: 가로 560px, 세로는 자유(보통 120~160px), PNG/JPG
        </p>
        <Button variant="primary" disabled={busy} onClick={openAdd} style={{ flexShrink: 0 }}><Plus size={14} /> 새 배너 추가</Button>
      </div>
      {error && !editor && <p className="adm-error" style={{ marginTop: 8 }}>{error}</p>}

      {editor && (
        <Modal
          title={editing ? "배너 수정" : "새 배너 추가"}
          width={560}
          onClose={() => { if (!busy) setEditor(null); }}
          error={editorError}
          footer={<>
            <Button onClick={() => setEditor(null)} disabled={busy}>취소</Button>
            <Button variant="primary" onClick={() => void submitEditor()} disabled={busy || (!editing && !editor.file)}>
              {busy ? "저장 중..." : editing ? "저장" : "추가"}
            </Button>
          </>}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 16, padding: "16px 0 8px" }}>
            <Field label="배너 이름" hint="(관리 화면에서만 보이는 이름 · 메일에는 나오지 않아요)">
              <input className="adm-input" type="text" placeholder="예: 12월 설문 이벤트" maxLength={60} value={editor.name} autoFocus
                onChange={(e) => { const v = e.target.value; setEditor((ed) => (ed ? { ...ed, name: v } : ed)); }} />
            </Field>

            <div>
              <span className="adm-field__label">배너 이미지 {!editing && "*"} <span className="adm-field__hint">(가로 560px 권장, 세로 120~160px)</span></span>
              <label className={`adm-drop${editor.file ? " adm-drop--filled" : ""}`} style={{ minHeight: 120 }}>
                <input type="file" accept="image/png,image/jpeg,image/webp" style={{ display: "none" }}
                  onChange={(e) => { const f = e.target.files?.[0] ?? null; setEditor((ed) => (ed ? { ...ed, file: f } : ed)); }} />
                {editor.file ? <FilePreview file={editor.file} />
                  : editing ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <span><img src={editing.image_url} alt="" style={{ maxHeight: 110, maxWidth: "100%", objectFit: "contain", borderRadius: 4 }} /><br />클릭해서 이미지 교체</span>
                  ) : <span>클릭해서 이미지 선택<br />PNG/JPG</span>}
              </label>
              {editor.file && <button type="button" className="adm-link adm-link--danger" style={{ marginTop: 4 }} onClick={() => setEditor((ed) => (ed ? { ...ed, file: null } : ed))}>이미지 제거</button>}
            </div>
            <Field label="클릭 시 이동할 링크" hint="(선택)">
              <input className="adm-input" type="text" placeholder="https://" value={editor.link}
                onChange={(e) => { const v = e.target.value; setEditor((ed) => (ed ? { ...ed, link: v } : ed)); }} />
            </Field>
          </div>
        </Modal>
      )}
    </SettingsCard>
  );
}

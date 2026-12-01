"use client";

import { useState } from "react";
import PopupManager from "@/components/admin/PopupManager";
import HelpPanel, { HelpTrigger, Section, Def } from "@/components/admin/HelpPanel";

const GUIDE: { term: string; body: string }[] = [
  { term: "1. 노출 조건", body: "게시기간 안에 있고 사용여부가 켜져 있을 때만 노출됩니다. 조건에 맞는 팝업이 여러 개면 가장 최근에 등록한 것 하나만 표시됩니다." },
  { term: "2. 표시 방식", body: "고정은 화면 구석에 계속 붙어 있고 닫기 버튼이 없어 상시 노출됩니다(이벤트 배너용). 팝업은 화면 가운데에 크게 뜨고, 방문자가 닫거나 오늘 하루 보지 않기를 누르면 그날은 다시 뜨지 않습니다." },
  { term: "3. 이미지", body: "고정은 300×300px 정사각형(배경 투명 PNG 권장), 팝업은 400×500px가 적당합니다. 어떤 비율로 올려도 화면 크기에 맞춰 자동으로 축소됩니다." },
  { term: "4. 노출 페이지", body: "팝업이 뜰 페이지 하나를 고릅니다 (기본값 홈)." },
  { term: "5. 위치·크기", body: "별도 입력란 없이 “미리보기에서 위치·크기 조정” 버튼을 눌러 실제 화면에서 직접 끌어다 놓고, 모서리를 드래그해 크기를 조절하세요. 랜덤 위치를 켜면 조정한 위치는 무시되고 접속할 때마다 다른 자리에 나타납니다." },
  { term: "6. 링크 URL", body: "입력하면 클릭 시 새 탭으로 이동합니다(구글폼 등). 비워두면 클릭해도 이동하지 않습니다." },
];

export default function PopupsPage() {
  const [helpOpen, setHelpOpen] = useState(false);
  return (
    <div className="p-8" style={{ maxWidth: 1280 }}>
      <div className="mb-6">
        <h1 className="text-xl font-bold tracking-tight m-0 flex items-center gap-2">팝업 관리 <HelpTrigger onClick={() => setHelpOpen(true)} /></h1>
        <p className="text-sm m-0 mt-0.5" style={{ color: "var(--on-surface-variant)" }}>
          뉴스룸에 노출되는 이벤트·공지 배너를 등록하고 노출 페이지·게시기간을 관리합니다
        </p>
      </div>
      <PopupManager />

      <HelpPanel title="팝업 관리 가이드" open={helpOpen} onOpenChange={setHelpOpen}>
        <p style={{ margin: "0 0 12px", fontSize: 13, color: "var(--on-surface-variant)" }}>뉴스룸에 노출되는 이벤트·공지 배너를 등록하고 노출 페이지·게시기간을 관리합니다.</p>
        <Section title="등록·노출 안내">
          {GUIDE.map((g) => <Def key={g.term} term={g.term}>{g.body}</Def>)}
        </Section>
      </HelpPanel>
    </div>
  );
}

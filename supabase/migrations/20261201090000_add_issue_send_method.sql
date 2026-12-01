-- 이력 탭의 "발송 방법" 표시용 — 수동 / 자동 / HTML 다운로드 기록. 예약 발송은 newsletter_schedules로 구분하므로 여기엔 넣지 않는다.
-- 이 컬럼이 없어도 발송은 정상 동작한다(코드가 컬럼 없이 다시 시도). 이전 호는 NULL로 남고 화면에서 "—"로 보인다.
alter table public.newsletter_issues
  add column if not exists send_method text;

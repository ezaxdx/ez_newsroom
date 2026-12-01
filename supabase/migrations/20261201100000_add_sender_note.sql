-- 인사말 박스 아래 발신 안내 문구("* EZ LETTER는 AXDX팀에서 발송되었습니다.")를 설정 탭에서 바꿀 수 있게 한다.
-- NULL이면 코드의 기본 문구를 쓴다. 이 컬럼이 없어도 발송은 기본 문구로 정상 동작한다.
alter table public.newsletter_cron_settings
  add column if not exists sender_note text;

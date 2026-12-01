-- 이번 호 Pick 행사를 운영팀이 직접 바꿀 수 있게 한다.
-- 형식: {"ids": ["행사id", ...], "at": "지정한 시각(ISO)"} — 이 시각 이후 발송된 호가 생기면 자동으로 효력이 끝나고 다시 자동 선정으로 돌아간다.
-- NULL이면 지금까지처럼 자동 선정. 이 컬럼이 없어도 뉴스레터는 자동 선정으로 정상 동작한다.
alter table public.newsletter_cron_settings
  add column if not exists pick_pins jsonb;

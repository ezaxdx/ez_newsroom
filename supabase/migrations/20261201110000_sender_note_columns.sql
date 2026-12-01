-- 인사말 아래 발신 안내 문구("* EZ LETTER는 AXDX팀에서 발송되었습니다.")를 설정 탭에서 바꾸고 켜고 끌 수 있게 한다.
-- 이미 20261201100000_add_sender_note.sql을 실행했어도 다시 실행해도 안전하다(if not exists).
--   sender_note          직접 고친 문구. NULL이면 코드의 기본 문구를 쓴다.
--   sender_note_enabled  메일에 표시할지. 기본 켜짐(true).
-- 이 컬럼들이 없어도 발송은 기본 문구로 정상 동작한다.
alter table public.newsletter_cron_settings
  add column if not exists sender_note text,
  add column if not exists sender_note_enabled boolean not null default true;

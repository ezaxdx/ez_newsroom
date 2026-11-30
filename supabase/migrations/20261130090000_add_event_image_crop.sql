-- 행사 이미지: 자르는 위치·판정 정보, 자르기 기준 프롬프트, 조정 사례 기록
-- 적용 전에도 앱은 동작한다(자르는 위치·연도 경고만 저장되지 않음). 적용 후 바로 사용 가능.

-- 1) 행사 이미지 자르기 위치(0~100, null=자동)와 이미지 검사 결과
alter table public.convention_events add column if not exists image_crop real;
alter table public.convention_events add column if not exists image_meta jsonb;
comment on column public.convention_events.image_crop is '카드(2:1)로 자를 때 창 위치 0~100. 세로형은 위→아래, 가로로 긴 이미지는 왼쪽→오른쪽. null이면 자동(AI 제안 또는 attention)';
comment on column public.convention_events.image_meta is '이미지 검사 결과 {url,w,h,ai_offset,ai_reason,years_seen,title,crop_for,crop_reason,source,assessed_at}. url·crop_for가 현재 image_url과 같을 때만 유효';

-- 2) 자르기 기준 문장(설정 탭에서 수정). null이면 코드의 기본 문장 사용
alter table public.newsletter_cron_settings add column if not exists image_crop_prompt text;

-- 3) 사용자가 AI 제안 위치를 직접 옮긴 사례(다음 제안에 참고)
create table if not exists public.image_crop_cases (
  id           uuid primary key default gen_random_uuid(),
  event_id     uuid,
  image_url    text,
  width        integer,
  height       integer,
  auto_offset  real,
  final_offset real,
  reason       text,
  created_at   timestamptz not null default now()
);
create index if not exists image_crop_cases_created_at_idx on public.image_crop_cases (created_at desc);

-- 서버(service role)만 접근하도록 잠금
alter table public.image_crop_cases enable row level security;

-- 블랙리스트 — 장기 연체 등으로 관리자가 지정한 회원의 신규 대출을 막는다.
--
-- 설계:
--   - 등록·해제는 마스터 관리자가 화면에서 직접 한다 (자동 등록 없음).
--   - 해제해도 행을 지우지 않고 released_at 을 채워 이력으로 남긴다.
--   - blocked_until 이 NULL 이면 해제할 때까지 무기한, 값이 있으면 그 시각까지만 차단.
--   - "현재 차단 중" = released_at IS NULL AND (blocked_until IS NULL OR blocked_until > NOW())
--
-- 차단은 check_rental_eligibility 한 곳에서 판정하므로 모든 대출 생성 경로
-- (구성원 대출 신청, 관리자 직접 대출, 신청 승인, 사전 검사)에 자동 반영된다.
-- 이미 빌려 간 책의 반납은 막지 않는다.
--
-- Supabase Dashboard → SQL Editor 에서 한 번 실행.

CREATE TABLE IF NOT EXISTS public.user_blacklist (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  reason         TEXT NOT NULL,
  blocked_until  TIMESTAMPTZ,
  created_by     UUID NOT NULL REFERENCES public.admins(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  released_at    TIMESTAMPTZ,
  released_by    UUID REFERENCES public.admins(id),
  release_memo   TEXT,
  CONSTRAINT user_blacklist_reason_check CHECK (char_length(btrim(reason)) BETWEEN 1 AND 500),
  CONSTRAINT user_blacklist_until_check  CHECK (blocked_until IS NULL OR blocked_until > created_at),
  CONSTRAINT user_blacklist_release_check CHECK (
    (released_at IS NULL AND released_by IS NULL) OR released_at IS NOT NULL
  )
);

COMMENT ON TABLE  public.user_blacklist               IS '대출 제한 회원(블랙리스트) — 해제 이력 포함';
COMMENT ON COLUMN public.user_blacklist.blocked_until IS 'NULL=무기한, 값=이 시각까지 차단';
COMMENT ON COLUMN public.user_blacklist.released_at   IS '해제 시각. 기간 만료로 닫힌 경우 만료 시각';

-- 회원당 "열린" 항목은 하나만. 기간이 끝난 열린 항목은 새로 등록할 때 API 가 먼저 닫는다.
CREATE UNIQUE INDEX IF NOT EXISTS uq_user_blacklist_open
  ON public.user_blacklist(user_id) WHERE released_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_user_blacklist_user ON public.user_blacklist(user_id);

-- RLS: 애플리케이션은 service_role 로만 접근하므로 공개 정책을 두지 않는다.
ALTER TABLE public.user_blacklist ENABLE ROW LEVEL SECURITY;


-- 대출 가능 여부 — 20260728_rental_limits_3.sql 과 동일하고 블랙리스트 판정(6)만 추가.
CREATE OR REPLACE FUNCTION public.check_rental_eligibility(
  p_user_id UUID,
  p_book_id UUID
)
RETURNS JSON AS $$
DECLARE
  v_book_available INTEGER;
  v_book_status book_status;
  v_monthly_count INTEGER;
  v_current_holding INTEGER;
  v_overdue_count INTEGER;
  v_cooldown_until TIMESTAMPTZ;
  v_in_cooldown BOOLEAN;
  v_cooldown_days_remaining INTEGER;
  v_blacklisted BOOLEAN;
  v_blacklist_until TIMESTAMPTZ;
  v_result JSON;
  -- 대여 한도 (src/lib/policies.ts RENTAL_POLICY 와 동기화 필요)
  c_max_monthly  CONSTANT INTEGER := 3;  -- 월 대여 횟수
  c_max_holding  CONSTANT INTEGER := 3;  -- 동시 보유 권수
BEGIN
  -- 1) 도서 상태 확인
  SELECT available_quantity, status INTO v_book_available, v_book_status
    FROM public.books WHERE id = p_book_id;

  -- 2) 이번 달 대여 건수 (active + returned + overdue 모두 포함)
  SELECT COUNT(*) INTO v_monthly_count
    FROM public.rentals
   WHERE user_id = p_user_id
     AND rented_at >= date_trunc('month', NOW())
     AND rented_at < date_trunc('month', NOW()) + INTERVAL '1 month';

  -- 3) 현재 보유 권수 (active + overdue)
  SELECT COUNT(*) INTO v_current_holding
    FROM public.rentals
   WHERE user_id = p_user_id
     AND status IN ('active', 'overdue');

  -- 4) 연체 보유 권수
  SELECT COUNT(*) INTO v_overdue_count
    FROM public.rentals
   WHERE user_id = p_user_id
     AND status = 'overdue';

  -- 5) 연체 쿨다운: 과거 연체 반납건마다 cooldown_until = returned_at + KST 캘린더 연체일수
  SELECT MAX(
    returned_at + (
      GREATEST(
        ((returned_at AT TIME ZONE 'Asia/Seoul')::date
         - (due_date AT TIME ZONE 'Asia/Seoul')::date),
        0
      ) * INTERVAL '1 day'
    )
  ) INTO v_cooldown_until
    FROM public.rentals
   WHERE user_id = p_user_id
     AND status = 'returned'
     AND returned_at > due_date;

  v_in_cooldown := v_cooldown_until IS NOT NULL AND v_cooldown_until > NOW();
  v_cooldown_days_remaining := CASE
    WHEN v_in_cooldown
      THEN CEIL(EXTRACT(EPOCH FROM (v_cooldown_until - NOW())) / 86400.0)::INTEGER
    ELSE 0
  END;

  -- 6) 블랙리스트: 해제되지 않았고 기간이 남은(또는 무기한) 항목이 있으면 차단
  SELECT TRUE, blocked_until INTO v_blacklisted, v_blacklist_until
    FROM public.user_blacklist
   WHERE user_id = p_user_id
     AND released_at IS NULL
     AND (blocked_until IS NULL OR blocked_until > NOW())
   LIMIT 1;
  v_blacklisted := COALESCE(v_blacklisted, FALSE);

  v_result := json_build_object(
    'eligible',                (v_book_available > 0 AND v_book_status = 'active' AND
                                v_monthly_count < c_max_monthly AND
                                v_current_holding < c_max_holding AND
                                v_overdue_count = 0 AND NOT v_in_cooldown AND
                                NOT v_blacklisted),
    'book_available',          v_book_available > 0,
    'book_active',             v_book_status = 'active',
    'monthly_count',           v_monthly_count,
    'monthly_remaining',       GREATEST(0, c_max_monthly - v_monthly_count),
    'current_holding',         v_current_holding,
    'holding_remaining',       GREATEST(0, c_max_holding - v_current_holding),
    'overdue_count',           v_overdue_count,
    'has_overdue',             v_overdue_count > 0,
    'cooldown_until',          v_cooldown_until,
    'in_cooldown',             v_in_cooldown,
    'cooldown_days_remaining', v_cooldown_days_remaining,
    'blacklisted',             v_blacklisted,
    'blacklist_until',         v_blacklist_until
  );

  RETURN v_result;
END;
$$ LANGUAGE plpgsql STABLE;

COMMENT ON FUNCTION public.check_rental_eligibility IS
  '대여 가능 여부 자동 검증 (월 3회, 동시 3권, 연체 보유, 연체 쿨다운, 블랙리스트 확인)';

-- 검증:
--   SELECT public.check_rental_eligibility('<user_uuid>', '<book_uuid>');
--   → blacklisted=false, blacklist_until=null 이 추가로 보여야 함.
--   블랙리스트 등록 후 → blacklisted=true, eligible=false.

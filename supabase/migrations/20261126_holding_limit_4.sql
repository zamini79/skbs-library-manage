-- 동시 보유 한도 상향 예약: 2026-12-01 00:00 KST 부터 3권 → 4권
--
-- 지금 적용해도 11/30 까지는 3권 그대로. 날짜가 바뀌면 함수가 자동으로 4권을 쓴다.
-- 나머지 로직은 20261126_user_blacklist.sql 과 동일 (블랙리스트 포함).
-- 앱 쪽 표시도 src/lib/policies.ts maxConcurrentHoldings() 가 같은 날짜로 전환.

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
  -- 동시 보유 권수: 2026-12-01(KST)부터 3권 → 4권 (policies.ts HOLDING_LIMIT_SCHEDULE)
  c_max_holding  CONSTANT INTEGER := CASE
    WHEN (NOW() AT TIME ZONE 'Asia/Seoul')::date >= DATE '2026-12-01' THEN 4
    ELSE 3
  END;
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
  '대여 가능 여부 자동 검증 (월 3회, 동시 3권→2026-12-01부터 4권, 연체 보유, 연체 쿨다운, 블랙리스트 확인)';

-- 검증:
--   SELECT public.check_rental_eligibility('<user_uuid>', '<book_uuid>');
--   → 11/30 까지 current_holding + holding_remaining = 3, 12/1 부터 = 4

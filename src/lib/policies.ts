import { kstToday } from "./kst";

export const RENTAL_POLICY = {
  RENTAL_PERIOD_DAYS: 14,
  MAX_MONTHLY_RENTALS: 3,
  ALLOW_EXTENSION: false,
  ALLOW_RENTAL_WHEN_OVERDUE: false,
  EMAIL_DOMAIN: "@sk.com",
} as const;

// 동시 보유 권수 — 2026-12-01(KST)부터 3권 → 4권.
// DB check_rental_eligibility 도 같은 날짜로 전환된다 (supabase/migrations/20261126_holding_limit_4.sql).
export const HOLDING_LIMIT_SCHEDULE = {
  BEFORE: 3,
  AFTER: 4,
  /** 이 KST 날짜 00:00 부터 AFTER 적용 */
  FROM: "2026-12-01",
} as const;

/** 지금(KST) 적용되는 1인당 동시 보유 최대 권수 */
export function maxConcurrentHoldings(today: string = kstToday()): number {
  return today >= HOLDING_LIMIT_SCHEDULE.FROM
    ? HOLDING_LIMIT_SCHEDULE.AFTER
    : HOLDING_LIMIT_SCHEDULE.BEFORE;
}

// 블랙리스트 — 등록/해제는 마스터 관리자가 수동으로. 차단 판정은 DB check_rental_eligibility.
export const BLACKLIST_POLICY = {
  /** 이 일수 이상 연체 중인 회원을 블랙리스트 화면에 "장기 연체자" 후보로 표시 */
  LONG_OVERDUE_DAYS: 30,
  REASON_MAX_LEN: 500,
} as const;

export const MILEAGE_POLICY = {
  ON_TIME_RETURN: 10,
  OVERDUE_RETURN: -5,
} as const;

// 레거시(기존 대출 정보 보유) 회원이 신규 가입 시 부여되는 공통 임시 비밀번호.
// must_change_password=true 계정에만 사용되며, 로그인 직후 변경을 강제한다.
export const LEGACY_TEMP_PASSWORD = "qwer1234!@#$";

export const BOOK_CATEGORIES = [
  "철학/종교/인문",
  "사회과학",
  "문학",
  "역사/여행",
] as const;

export const ADMIN_ROLES = ["master", "book"] as const;

export type BookCategory = (typeof BOOK_CATEGORIES)[number];

/** 카테고리를 지정하지 않은 도서(category NULL)의 표시 문구 */
export const UNCATEGORIZED_LABEL = "미분류";
export type AdminRole = (typeof ADMIN_ROLES)[number];

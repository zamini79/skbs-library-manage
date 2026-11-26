// 관리자 — 전체 대출 이력 조회 (서비스 시작 이후 모든 대출: 대출중·연체·반납완료)
//
// 화면(/admin/rentals/history)과 엑셀 다운로드(/api/admin/rentals/export)가 같은 필터를
// 쓰도록 쿼리 생성과 행 변환을 여기 한 곳에 둔다. service_role 클라이언트 전용.
import type { SupabaseClient } from "@supabase/supabase-js";
import { BOOK_CATEGORIES, type BookCategory } from "@/lib/policies";
import { safeIlike } from "@/lib/safe-ilike";
import { isValidDateString, kstDayRange, kstDateOf } from "@/lib/kst";
import { daysOverdueKst } from "@/lib/rental-due";

export type HistoryStatus = "active" | "overdue" | "returned";

export const HISTORY_STATUS_LABEL: Record<HistoryStatus, string> = {
  active: "대출중",
  overdue: "연체중",
  returned: "반납완료",
};

export type RentalHistoryFilters = {
  /** 대출일(KST) 시작 — "YYYY-MM-DD", 포함 */
  from?: string;
  /** 대출일(KST) 끝 — "YYYY-MM-DD", 포함 */
  to?: string;
  status?: HistoryStatus;
  category?: BookCategory;
  /** 도서 검색 — 제목·저자·출판사 */
  book?: string;
  /** 회원 검색 — 이름·사번·팀명 */
  member?: string;
};

type Params = Record<string, string | string[] | undefined>;

function one(v: string | string[] | undefined): string | undefined {
  const s = Array.isArray(v) ? v[0] : v;
  const t = s?.trim();
  return t ? t : undefined;
}

/** URL 검색 파라미터 → 검증된 필터. 잘못된 값은 조용히 무시한다. */
export function parseHistoryFilters(sp: Params): RentalHistoryFilters {
  const from = one(sp.from);
  const to = one(sp.to);
  const status = one(sp.status);
  const category = one(sp.category);
  return {
    from: from && isValidDateString(from) ? from : undefined,
    to: to && isValidDateString(to) ? to : undefined,
    status:
      status === "active" || status === "overdue" || status === "returned"
        ? status
        : undefined,
    category:
      category && (BOOK_CATEGORIES as readonly string[]).includes(category)
        ? (category as BookCategory)
        : undefined,
    book: one(sp.book) ? safeIlike(one(sp.book)!) || undefined : undefined,
    member: one(sp.member) ? safeIlike(one(sp.member)!) || undefined : undefined,
  };
}

/** 필터 → URLSearchParams (페이지 링크·엑셀 다운로드 링크 생성용). */
export function historyFiltersToParams(f: RentalHistoryFilters): URLSearchParams {
  const p = new URLSearchParams();
  if (f.from) p.set("from", f.from);
  if (f.to) p.set("to", f.to);
  if (f.status) p.set("status", f.status);
  if (f.category) p.set("category", f.category);
  if (f.book) p.set("book", f.book);
  if (f.member) p.set("member", f.member);
  return p;
}

/**
 * 필터가 적용된 rentals 조회 쿼리. 정렬: 대출일 최신순 (id 로 2차 정렬 — 페이지 경계 안정).
 * 도서/회원 조건이 있으면 해당 embed 를 !inner 로 바꿔 부모 행 자체를 거른다.
 */
export function buildHistoryQuery(
  supabase: SupabaseClient,
  f: RentalHistoryFilters,
  opts: { count?: boolean } = {},
) {
  const bookInner = f.book || f.category ? "!inner" : "";
  const userInner = f.member ? "!inner" : "";

  let q = supabase
    .from("rentals")
    .select(
      `
      id, status, rented_at, due_date, returned_at,
      book:books!book_id${bookInner} (id, title, author, publisher, category),
      user:users!user_id${userInner} (id, name, employee_no, department),
      admin:admins!admin_id (name),
      return_admin:admins!return_admin_id (name)
      `,
      opts.count ? { count: "exact" } : undefined,
    );

  if (f.from) q = q.gte("rented_at", kstDayRange(f.from).start);
  if (f.to) q = q.lt("rented_at", kstDayRange(f.to).end);
  if (f.status) q = q.eq("status", f.status);
  if (f.category) q = q.eq("book.category", f.category);
  if (f.book) {
    q = q.or(
      `title.ilike.%${f.book}%,author.ilike.%${f.book}%,publisher.ilike.%${f.book}%`,
      { referencedTable: "book" },
    );
  }
  if (f.member) {
    q = q.or(
      `name.ilike.%${f.member}%,employee_no.ilike.%${f.member}%,department.ilike.%${f.member}%`,
      { referencedTable: "user" },
    );
  }

  return q
    .order("rented_at", { ascending: false })
    .order("id", { ascending: false });
}

type Embedded<T> = T | T[] | null;
function first<T>(v: Embedded<T>): T | null {
  return Array.isArray(v) ? (v[0] ?? null) : v;
}

type RawRow = {
  id: string;
  status: HistoryStatus;
  rented_at: string;
  due_date: string;
  returned_at: string | null;
  book: Embedded<{
    id: string;
    title: string;
    author: string | null;
    publisher: string | null;
    category: string | null;
  }>;
  user: Embedded<{ id: string; name: string; employee_no: string; department: string }>;
  admin: Embedded<{ name: string }>;
  return_admin: Embedded<{ name: string }>;
};

export type RentalHistoryRow = {
  id: string;
  status: HistoryStatus;
  rentedAt: string;
  dueDate: string;
  returnedAt: string | null;
  /** 반납 건: 기한 대비 연체 일수 (0 = 정상 반납). 미반납 건: 오늘 기준 연체 일수. */
  overdueDays: number;
  bookTitle: string;
  bookAuthor: string;
  bookPublisher: string;
  bookCategory: string;
  userName: string;
  employeeNo: string;
  department: string;
  adminName: string;
  returnAdminName: string;
};

function kstDayDiff(laterIso: string, earlierIso: string): number {
  const a = Date.parse(`${kstDateOf(laterIso)}T00:00:00Z`);
  const b = Date.parse(`${kstDateOf(earlierIso)}T00:00:00Z`);
  return Math.max(0, Math.round((a - b) / 86_400_000));
}

export function toHistoryRow(raw: unknown): RentalHistoryRow {
  const r = raw as RawRow;
  const book = first(r.book);
  const user = first(r.user);
  const overdueDays =
    r.status === "returned"
      ? r.returned_at && r.returned_at > r.due_date
        ? Math.max(1, kstDayDiff(r.returned_at, r.due_date))
        : 0
      : daysOverdueKst(r.due_date);
  return {
    id: r.id,
    status: r.status,
    rentedAt: r.rented_at,
    dueDate: r.due_date,
    returnedAt: r.returned_at,
    overdueDays,
    bookTitle: book?.title ?? "(삭제된 도서)",
    bookAuthor: book?.author ?? "",
    bookPublisher: book?.publisher ?? "",
    bookCategory: book?.category ?? "",
    userName: user?.name ?? "(탈퇴 회원)",
    employeeNo: user?.employee_no ?? "",
    department: user?.department ?? "",
    adminName: first(r.admin)?.name ?? "",
    returnAdminName: first(r.return_admin)?.name ?? "",
  };
}

/** "반납 구분" 표시 문구 — 화면·엑셀 공통. */
export function overdueLabel(row: RentalHistoryRow): string {
  if (row.status === "returned") {
    return row.overdueDays > 0 ? `연체 반납 (${row.overdueDays}일)` : "정상 반납";
  }
  return row.overdueDays > 0 ? `${row.overdueDays}일 연체 중` : "-";
}

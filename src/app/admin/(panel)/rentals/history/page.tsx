// 관리자 — 전체 대출 이력 (서비스 시작 이후 모든 대출, 반납완료 포함)
// 기간(대출일, KST)·상태·카테고리·도서·회원 필터 + 페이지네이션 + 엑셀 다운로드.
// 모든 관리자(master/book) 열람 가능. service_role 로 RLS 우회.
import Link from "next/link";
import { requireAny } from "@/lib/auth/admin-auth";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  buildHistoryQuery,
  historyFiltersToParams,
  overdueLabel,
  parseHistoryFilters,
  toHistoryRow,
  type RentalHistoryRow,
} from "@/lib/rental-history";
import { RentalHistoryFilters } from "@/components/admin/RentalHistoryFilters";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;

const KST_DATE = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
function fmtDate(iso: string | null): string {
  return iso ? KST_DATE.format(new Date(iso)) : "-";
}

function statusBadge(r: RentalHistoryRow) {
  if (r.status === "overdue") return <span className="badge-overdue">연체중</span>;
  if (r.status === "returned") return <span className="badge-returned">반납완료</span>;
  return <span className="badge-active">대출중</span>;
}

export default async function AdminRentalHistoryPage({
  searchParams,
}: {
  searchParams: Record<string, string | string[] | undefined>;
}) {
  await requireAny();
  const supabase = createAdminClient();

  const filters = parseHistoryFilters(searchParams);
  const page = Math.max(1, Number(searchParams.page) || 1);
  const offset = (page - 1) * PAGE_SIZE;

  const { data, count, error } = await buildHistoryQuery(supabase, filters, {
    count: true,
  }).range(offset, offset + PAGE_SIZE - 1);

  const rows = (data ?? []).map(toHistoryRow);
  const total = count ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const baseParams = historyFiltersToParams(filters);
  const exportHref = `/api/admin/rentals/export?${baseParams.toString()}`;
  function pageUrl(p: number): string {
    const params = new URLSearchParams(baseParams);
    if (p > 1) params.set("page", String(p));
    const qs = params.toString();
    return qs ? `?${qs}` : "?";
  }

  const periodText =
    filters.from || filters.to
      ? `${filters.from ?? "서비스 시작"} ~ ${filters.to ?? "오늘"}`
      : "서비스 시작 이후 전체";

  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-3xl font-bold tracking-tight">전체 대출 이력</h1>
        <p className="text-md text-muted-foreground mt-1">
          {periodText} —{" "}
          <span className="font-mono font-medium text-foreground">{total}</span>건
          (페이지 {page} / {totalPages}) · 대출일 최신순
        </p>
      </header>

      <RentalHistoryFilters exportHref={exportHref} />

      {error ? (
        <div className="p-4 bg-destructive-bg text-destructive rounded-md">
          조회 오류: {error.message}
        </div>
      ) : rows.length === 0 ? (
        <div className="p-10 text-center text-muted-foreground border rounded-lg bg-card">
          조건에 맞는 대출 이력이 없습니다.
        </div>
      ) : (
        <div className="rounded-lg border bg-card overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="whitespace-nowrap">대출일</TableHead>
                <TableHead className="whitespace-nowrap">반납기한</TableHead>
                <TableHead className="whitespace-nowrap">반납일</TableHead>
                <TableHead>상태</TableHead>
                <TableHead className="whitespace-nowrap">반납 구분</TableHead>
                <TableHead>도서</TableHead>
                <TableHead className="whitespace-nowrap">카테고리</TableHead>
                <TableHead>회원</TableHead>
                <TableHead className="whitespace-nowrap">처리자</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="font-mono tabular whitespace-nowrap">
                    {fmtDate(r.rentedAt)}
                  </TableCell>
                  <TableCell className="font-mono tabular whitespace-nowrap">
                    {fmtDate(r.dueDate)}
                  </TableCell>
                  <TableCell className="font-mono tabular whitespace-nowrap">
                    {fmtDate(r.returnedAt)}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{statusBadge(r)}</TableCell>
                  <TableCell
                    className={`whitespace-nowrap ${
                      r.overdueDays > 0 ? "text-destructive font-medium" : ""
                    }`}
                  >
                    {overdueLabel(r)}
                  </TableCell>
                  <TableCell className="min-w-[220px]">
                    <div className="font-medium">{r.bookTitle}</div>
                    <div className="text-xs text-muted-foreground">
                      {[r.bookAuthor, r.bookPublisher].filter(Boolean).join(" · ")}
                    </div>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-sm">
                    {r.bookCategory || "-"}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <div className="font-medium">{r.userName}</div>
                    <div className="text-xs text-muted-foreground">
                      {r.employeeNo}
                      {r.department ? ` · ${r.department}` : ""}
                    </div>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                    <div>대출 {r.adminName || "-"}</div>
                    <div>반납 {r.returnAdminName || "-"}</div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {totalPages > 1 && (
        <nav className="flex items-center justify-center gap-1 text-sm">
          <Link
            href={pageUrl(Math.max(1, page - 1))}
            aria-disabled={page === 1}
            className={`px-3 py-1.5 rounded border ${
              page === 1 ? "pointer-events-none opacity-40" : "hover:bg-muted"
            }`}
          >
            이전
          </Link>
          <div className="px-3 py-1.5 font-mono tabular text-muted-foreground">
            {page} / {totalPages}
          </div>
          <Link
            href={pageUrl(Math.min(totalPages, page + 1))}
            aria-disabled={page === totalPages}
            className={`px-3 py-1.5 rounded border ${
              page === totalPages
                ? "pointer-events-none opacity-40"
                : "hover:bg-muted"
            }`}
          >
            다음
          </Link>
        </nav>
      )}
    </div>
  );
}

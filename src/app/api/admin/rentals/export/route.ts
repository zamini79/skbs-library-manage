// GET /api/admin/rentals/export?from=&to=&status=&category=&book=&member=
// 전체 대출 이력 화면과 같은 필터로 조회한 결과를 엑셀(.xlsx)로 내려준다.
// 관리자(master/book) 공통 허용. Supabase 1회 조회 상한(1000행) 때문에 1000행씩 나눠 읽는다.
import { NextResponse } from "next/server";
import * as xlsx from "xlsx";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAnyOrError } from "@/lib/auth/admin-auth";
import { kstToday } from "@/lib/kst";
import {
  buildHistoryQuery,
  parseHistoryFilters,
  toHistoryRow,
  overdueLabel,
  HISTORY_STATUS_LABEL,
  type RentalHistoryRow,
} from "@/lib/rental-history";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CHUNK = 1000;
/** 안전 상한 — 701권 규모에서 도달할 일은 없지만 무한 루프·메모리 폭주 방지. */
const MAX_ROWS = 50_000;

const KST_DT_FMT = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
const KST_D_FMT = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** "YYYY-MM-DD HH:mm" (KST) */
function fmtDateTime(iso: string | null): string {
  return iso ? KST_DT_FMT.format(new Date(iso)) : "";
}

function toSheetRow(r: RentalHistoryRow, idx: number) {
  return {
    번호: idx + 1,
    대출일시: fmtDateTime(r.rentedAt),
    반납기한: KST_D_FMT.format(new Date(r.dueDate)),
    반납일시: fmtDateTime(r.returnedAt),
    상태: HISTORY_STATUS_LABEL[r.status],
    반납구분: overdueLabel(r),
    연체일수: r.overdueDays,
    도서명: r.bookTitle,
    저자: r.bookAuthor,
    출판사: r.bookPublisher,
    카테고리: r.bookCategory,
    회원명: r.userName,
    사번: r.employeeNo,
    팀: r.department,
    대출처리자: r.adminName,
    반납처리자: r.returnAdminName,
  };
}

export async function GET(req: Request) {
  const adminOrErr = await getAnyOrError();
  if (adminOrErr instanceof NextResponse) return adminOrErr;

  const sp = Object.fromEntries(new URL(req.url).searchParams.entries());
  const filters = parseHistoryFilters(sp);
  const supabase = createAdminClient();

  const rows: RentalHistoryRow[] = [];
  for (let offset = 0; offset < MAX_ROWS; offset += CHUNK) {
    const { data, error } = await buildHistoryQuery(supabase, filters).range(
      offset,
      offset + CHUNK - 1,
    );
    if (error) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    }
    for (const raw of data ?? []) rows.push(toHistoryRow(raw));
    if (!data || data.length < CHUNK) break;
  }

  const sheet = xlsx.utils.json_to_sheet(rows.map(toSheetRow));
  sheet["!cols"] = [
    { wch: 6 }, { wch: 17 }, { wch: 11 }, { wch: 17 }, { wch: 9 }, { wch: 16 },
    { wch: 8 }, { wch: 40 }, { wch: 18 }, { wch: 16 }, { wch: 14 }, { wch: 10 },
    { wch: 10 }, { wch: 18 }, { wch: 10 }, { wch: 10 },
  ];
  const book = xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(book, sheet, "대출이력");
  const buf = xlsx.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer;

  const range =
    filters.from || filters.to
      ? `_${filters.from ?? "처음"}~${filters.to ?? kstToday()}`
      : `_전체_${kstToday()}`;
  const filename = `대출이력${range}.xlsx`;

  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="rental-history.xlsx"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      "Cache-Control": "no-store",
    },
  });
}

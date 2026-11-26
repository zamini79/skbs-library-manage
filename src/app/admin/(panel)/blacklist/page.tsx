// 관리자 — 블랙리스트 (대출 제한 회원)
//
//  - 현재 대출 제한 중인 회원 (해제는 master)
//  - 장기 연체자: 현재 BLACKLIST_POLICY.LONG_OVERDUE_DAYS 일 이상 연체 중이고 아직 등록 안 된 회원
//  - 해제·만료 이력
// 열람은 모든 관리자, 등록·해제는 master 전용 (API 에서도 재검증).
import { requireAny } from "@/lib/auth/admin-auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { closeExpiredBlacklist } from "@/lib/blacklist";
import { daysOverdueKst } from "@/lib/rental-due";
import { BLACKLIST_POLICY } from "@/lib/policies";
import {
  BlacklistManager,
  type ActiveItem,
  type CandidateItem,
  type HistoryItem,
} from "@/components/admin/BlacklistManager";

export const dynamic = "force-dynamic";

type Emb<T> = T | T[] | null;
function first<T>(v: Emb<T>): T | null {
  return Array.isArray(v) ? (v[0] ?? null) : v;
}
type UserLite = { id: string; name: string; employee_no: string; department: string };

const SELECT = `
  id, reason, blocked_until, created_at, released_at, release_memo,
  user:users!user_id (id, name, employee_no, department),
  creator:admins!created_by (name),
  releaser:admins!released_by (name)
`;

type RawEntry = {
  id: string;
  reason: string;
  blocked_until: string | null;
  created_at: string;
  released_at: string | null;
  release_memo: string | null;
  user: Emb<UserLite>;
  creator: Emb<{ name: string }>;
  releaser: Emb<{ name: string }>;
};

export default async function AdminBlacklistPage() {
  const admin = await requireAny();
  const supabase = createAdminClient();

  // 기간이 끝난 항목은 화면을 열 때 이력으로 넘긴다 (차단 판정 자체는 DB 함수가 기간을 본다)
  await closeExpiredBlacklist(supabase).catch((e) =>
    console.error("[admin/blacklist] closeExpiredBlacklist failed:", e),
  );

  const [openRes, historyRes, overdueRes] = await Promise.all([
    supabase
      .from("user_blacklist")
      .select(SELECT)
      .is("released_at", null)
      .order("created_at", { ascending: false }),
    supabase
      .from("user_blacklist")
      .select(SELECT)
      .not("released_at", "is", null)
      .order("released_at", { ascending: false })
      .limit(50),
    supabase
      .from("rentals")
      .select(
        `id, due_date,
         book:books!book_id (title),
         user:users!user_id (id, name, employee_no, department)`,
      )
      .eq("status", "overdue")
      .order("due_date", { ascending: true }),
  ]);

  const error = openRes.error || historyRes.error || overdueRes.error;

  const active: ActiveItem[] = ((openRes.data ?? []) as unknown as RawEntry[]).map((e) => ({
    id: e.id,
    user: first(e.user),
    reason: e.reason,
    blockedUntil: e.blocked_until,
    createdAt: e.created_at,
    createdBy: first(e.creator)?.name ?? "",
  }));
  const blockedIds = new Set(active.map((a) => a.user?.id).filter(Boolean));

  const history: HistoryItem[] = ((historyRes.data ?? []) as unknown as RawEntry[]).map(
    (e) => ({
      id: e.id,
      user: first(e.user),
      reason: e.reason,
      createdAt: e.created_at,
      releasedAt: e.released_at!,
      releasedBy: first(e.releaser)?.name ?? "",
      releaseMemo: e.release_memo,
    }),
  );

  // 장기 연체자 — 회원별로 묶고 최장 연체일 순
  const byUser = new Map<string, CandidateItem>();
  for (const r of (overdueRes.data ?? []) as unknown as Array<{
    id: string;
    due_date: string;
    book: Emb<{ title: string }>;
    user: Emb<UserLite>;
  }>) {
    const user = first(r.user);
    if (!user || blockedIds.has(user.id)) continue;
    const days = daysOverdueKst(r.due_date);
    if (days < BLACKLIST_POLICY.LONG_OVERDUE_DAYS) continue;
    const c = byUser.get(user.id) ?? { user, maxDays: 0, books: [] };
    c.maxDays = Math.max(c.maxDays, days);
    c.books.push({ title: first(r.book)?.title ?? "(삭제된 도서)", days });
    byUser.set(user.id, c);
  }
  const candidates = Array.from(byUser.values()).sort((a, b) => b.maxDays - a.maxDays);

  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-3xl font-bold tracking-tight">블랙리스트</h1>
        <p className="text-md text-muted-foreground mt-1">
          등록된 회원은 기간이 끝나거나 해제될 때까지 신규 대출(대출 신청·승인·직접 대출)이
          막힙니다. 이미 빌려 간 책의 반납은 그대로 가능합니다.
        </p>
      </header>

      {error ? (
        <div className="p-4 bg-destructive-bg text-destructive rounded-md">
          조회 오류: {error.message}
        </div>
      ) : (
        <BlacklistManager
          active={active}
          candidates={candidates}
          history={history}
          canManage={admin.role === "master"}
          longOverdueDays={BLACKLIST_POLICY.LONG_OVERDUE_DAYS}
        />
      )}
    </div>
  );
}

// 블랙리스트(대출 제한 회원) 공통 유틸 — 서버 전용 (service_role 클라이언트).
//
// "현재 차단 중" = released_at IS NULL AND (blocked_until IS NULL OR blocked_until > NOW())
// 실제 대출 차단은 DB 함수 check_rental_eligibility 가 같은 조건으로 판정한다.
import type { SupabaseClient } from "@supabase/supabase-js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = SupabaseClient<any, "public", any>;

export type BlacklistEntry = {
  id: string;
  user_id: string;
  reason: string;
  blocked_until: string | null;
  created_at: string;
  released_at: string | null;
  release_memo: string | null;
};

/** 회원 id 목록 중 현재 차단 중인 회원 → 항목 맵. */
export async function fetchActiveBlacklist(
  supabase: Client,
  userIds?: string[],
): Promise<Map<string, BlacklistEntry>> {
  const out = new Map<string, BlacklistEntry>();
  if (userIds && userIds.length === 0) return out;
  let q = supabase
    .from("user_blacklist")
    .select("id, user_id, reason, blocked_until, created_at, released_at, release_memo")
    .is("released_at", null)
    .or(`blocked_until.is.null,blocked_until.gt.${new Date().toISOString()}`);
  if (userIds) q = q.in("user_id", userIds);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  for (const row of (data ?? []) as BlacklistEntry[]) out.set(row.user_id, row);
  return out;
}

/**
 * 기간이 끝났는데 아직 열려 있는 항목을 닫는다 (released_at = blocked_until).
 * 회원당 열린 항목은 하나만 허용(uq_user_blacklist_open)하므로 새로 등록하기 전에 호출한다.
 */
export async function closeExpiredBlacklist(
  supabase: Client,
  userId?: string,
): Promise<void> {
  let q = supabase
    .from("user_blacklist")
    .select("id, blocked_until")
    .is("released_at", null)
    .not("blocked_until", "is", null)
    .lte("blocked_until", new Date().toISOString());
  if (userId) q = q.eq("user_id", userId);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  for (const row of (data ?? []) as { id: string; blocked_until: string }[]) {
    await supabase
      .from("user_blacklist")
      .update({ released_at: row.blocked_until, release_memo: "기간 만료" })
      .eq("id", row.id)
      .is("released_at", null);
  }
}

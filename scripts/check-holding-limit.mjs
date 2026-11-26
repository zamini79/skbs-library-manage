// 동시 보유 한도(3권 → 2026-12-01 KST 부터 4권)가 운영 DB에서 실제로 적용되는지 확인한다.
//
//   npm run check:holding
//
// 읽기 전용: 현재 아무 책도 빌리지 않은 회원 1명으로 check_rental_eligibility 를 호출해
// current_holding + holding_remaining(= 지금 DB가 쓰는 최대 권수)을 기대값과 비교한다.
import { createClient } from "@supabase/supabase-js";

const SWITCH_DATE = "2026-12-01"; // src/lib/policies.ts HOLDING_LIMIT_SCHEDULE.FROM 과 동일
const today = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
}).format(new Date());
const expected = today >= SWITCH_DATE ? 4 : 3;

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false } },
);

const { data: book, error: bookErr } = await supabase
  .from("books")
  .select("id")
  .eq("status", "active")
  .limit(1)
  .single();
if (bookErr) throw bookErr;

// 현재 보유 0권인 회원을 찾는다 (보유 중이면 holding_remaining 이 0 으로 잘려 계산이 틀어질 수 있음)
const { data: users, error: userErr } = await supabase
  .from("users")
  .select("id, rentals!user_id(status)")
  .limit(200);
if (userErr) throw userErr;
const user = users.find(
  (u) => !(u.rentals ?? []).some((r) => r.status === "active" || r.status === "overdue"),
);
if (!user) throw new Error("보유 0권인 회원을 찾지 못했습니다.");

const { data: e, error } = await supabase.rpc("check_rental_eligibility", {
  p_user_id: user.id,
  p_book_id: book.id,
});
if (error) throw error;

const actual = e.current_holding + e.holding_remaining;
console.log(`오늘(KST): ${today}`);
console.log(`기대 최대 권수: ${expected}권`);
console.log(`DB 실제 최대 권수: ${actual}권`);
console.log(actual === expected ? "✅ 정상" : "❌ 불일치 — 마이그레이션 적용 여부를 확인하세요");
process.exit(actual === expected ? 0 : 1);

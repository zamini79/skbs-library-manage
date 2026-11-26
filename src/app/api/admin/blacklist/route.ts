// POST /api/admin/blacklist — 블랙리스트 등록 (master 전용)
// Body: { user_id, reason, until: "YYYY-MM-DD" | null }
//   until = 차단 마지막 날(KST, 그날 23:59:59 까지). null = 해제할 때까지 무기한.
// 등록 즉시 check_rental_eligibility 가 신규 대출(신청·승인·직접 대출)을 막는다.
import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { getMasterOrError } from "@/lib/auth/admin-auth";
import { isValidDateString, kstToday } from "@/lib/kst";
import { toKstEndOfDay } from "@/lib/rental-due";
import { closeExpiredBlacklist } from "@/lib/blacklist";
import { BLACKLIST_POLICY } from "@/lib/policies";

export const runtime = "nodejs";

const Body = z.object({
  user_id: z.string().uuid(),
  reason: z
    .string()
    .trim()
    .min(1, "사유를 입력해주세요.")
    .max(BLACKLIST_POLICY.REASON_MAX_LEN, `사유는 ${BLACKLIST_POLICY.REASON_MAX_LEN}자 이내로 입력해주세요.`),
  until: z
    .string()
    .refine(isValidDateString, "날짜 형식이 올바르지 않습니다.")
    .nullable(),
});

export async function POST(req: Request) {
  const adminOrErr = await getMasterOrError();
  if (adminOrErr instanceof NextResponse) return adminOrErr;
  const admin = adminOrErr;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "INVALID_BODY" }, { status: 400 });
  }
  const parsed = Body.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message ?? "VALIDATION_FAILED" },
      { status: 400 },
    );
  }
  const { user_id, reason, until } = parsed.data;
  if (until && until < kstToday()) {
    return NextResponse.json(
      { ok: false, error: "종료일은 오늘 이후여야 합니다." },
      { status: 400 },
    );
  }

  const supabase = createAdminClient();

  const { data: user, error: userErr } = await supabase
    .from("users")
    .select("id")
    .eq("id", user_id)
    .maybeSingle();
  if (userErr) {
    return NextResponse.json({ ok: false, error: userErr.message }, { status: 500 });
  }
  if (!user) {
    return NextResponse.json({ ok: false, error: "회원을 찾을 수 없습니다." }, { status: 404 });
  }

  try {
    await closeExpiredBlacklist(supabase, user_id);
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : "만료 항목 정리 실패" },
      { status: 500 },
    );
  }

  const { data, error } = await supabase
    .from("user_blacklist")
    .insert({
      user_id,
      reason,
      blocked_until: until ? toKstEndOfDay(until) : null,
      created_by: admin.adminId,
    })
    .select("id")
    .single();

  if (error) {
    if (error.code === "23505") {
      return NextResponse.json(
        { ok: false, error: "이미 블랙리스트에 등록된 회원입니다." },
        { status: 409 },
      );
    }
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true, id: (data as { id: string }).id });
}

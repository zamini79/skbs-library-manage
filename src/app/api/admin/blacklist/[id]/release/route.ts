// POST /api/admin/blacklist/[id]/release — 블랙리스트 해제 (master 전용)
// Body: { memo?: string }
// 행을 지우지 않고 released_at/released_by 를 채워 이력으로 남긴다.
import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { getMasterOrError } from "@/lib/auth/admin-auth";

export const runtime = "nodejs";

const Body = z.object({
  memo: z.string().trim().max(500).optional(),
});

export async function POST(
  req: Request,
  { params }: { params: { id: string } },
) {
  const adminOrErr = await getMasterOrError();
  if (adminOrErr instanceof NextResponse) return adminOrErr;
  const admin = adminOrErr;

  if (!z.string().uuid().safeParse(params.id).success) {
    return NextResponse.json({ ok: false, error: "INVALID_ID" }, { status: 400 });
  }

  let body: unknown = {};
  try {
    body = await req.json();
  } catch {
    // 본문 없이 호출해도 된다
  }
  const parsed = Body.safeParse(body ?? {});
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "메모는 500자 이내로 입력해주세요." },
      { status: 400 },
    );
  }

  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("user_blacklist")
    .update({
      released_at: new Date().toISOString(),
      released_by: admin.adminId,
      release_memo: parsed.data.memo || null,
    })
    .eq("id", params.id)
    .is("released_at", null)
    .select("id");

  if (error) {
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }
  if (!data || data.length === 0) {
    return NextResponse.json(
      { ok: false, error: "이미 해제되었거나 없는 항목입니다." },
      { status: 404 },
    );
  }
  return NextResponse.json({ ok: true });
}

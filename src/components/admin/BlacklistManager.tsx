"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { kstShiftDays, kstToday } from "@/lib/kst";
import { BLACKLIST_POLICY } from "@/lib/policies";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

type UserLite = { id: string; name: string; employee_no: string; department: string };

export type ActiveItem = {
  id: string;
  user: UserLite | null;
  reason: string;
  blockedUntil: string | null;
  createdAt: string;
  createdBy: string;
};

export type CandidateItem = {
  user: UserLite;
  maxDays: number;
  books: Array<{ title: string; days: number }>;
};

export type HistoryItem = {
  id: string;
  user: UserLite | null;
  reason: string;
  createdAt: string;
  releasedAt: string;
  releasedBy: string;
  releaseMemo: string | null;
};

const KST_DATE = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
function fmtDate(iso: string | null): string {
  return iso ? KST_DATE.format(new Date(iso)) : "-";
}

const PERIODS = [
  { key: "none", label: "무기한 (해제할 때까지)" },
  { key: "30", label: "30일" },
  { key: "90", label: "90일" },
  { key: "180", label: "180일" },
  { key: "custom", label: "종료일 직접 지정" },
] as const;
type PeriodKey = (typeof PERIODS)[number]["key"];

function UserCell({ user }: { user: UserLite | null }) {
  if (!user) return <span className="text-muted-foreground">(탈퇴 회원)</span>;
  return (
    <div className="whitespace-nowrap">
      <div className="font-medium">{user.name}</div>
      <div className="text-xs text-muted-foreground">
        {user.employee_no}
        {user.department ? ` · ${user.department}` : ""}
      </div>
    </div>
  );
}

function Section({
  title,
  count,
  desc,
  action,
  children,
}: {
  title: string;
  count: number;
  desc?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">
            {title}{" "}
            <span className="font-mono text-muted-foreground text-base">{count}</span>
          </h2>
          {desc && <p className="text-sm text-muted-foreground">{desc}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <div className="p-8 text-center text-sm text-muted-foreground border rounded-lg bg-card">
      {text}
    </div>
  );
}

export function BlacklistManager({
  active,
  candidates,
  history,
  canManage,
  longOverdueDays,
}: {
  active: ActiveItem[];
  candidates: CandidateItem[];
  history: HistoryItem[];
  canManage: boolean;
  longOverdueDays: number;
}) {
  const router = useRouter();

  // ── 등록 다이얼로그 ─────────────────────────────
  const [addOpen, setAddOpen] = useState(false);
  const [addUser, setAddUser] = useState<UserLite | null>(null);
  const [userQuery, setUserQuery] = useState("");
  const [userResults, setUserResults] = useState<UserLite[]>([]);
  const [reason, setReason] = useState("");
  const [period, setPeriod] = useState<PeriodKey>("none");
  const [customUntil, setCustomUntil] = useState("");
  const [addError, setAddError] = useState<string | null>(null);
  const [addSubmitting, setAddSubmitting] = useState(false);

  // ── 해제 다이얼로그 ─────────────────────────────
  const [releaseTarget, setReleaseTarget] = useState<ActiveItem | null>(null);
  const [releaseMemo, setReleaseMemo] = useState("");
  const [releaseError, setReleaseError] = useState<string | null>(null);
  const [releaseSubmitting, setReleaseSubmitting] = useState(false);

  // 회원 검색 (디바운스 300ms) — 직접 등록할 때만
  useEffect(() => {
    if (!addOpen || addUser) return;
    const q = userQuery.trim();
    if (!q) {
      setUserResults([]);
      return;
    }
    const t = setTimeout(() => {
      fetch(`/api/admin/users/search?q=${encodeURIComponent(q)}`)
        .then((r) => r.json())
        .then((d) => setUserResults(d.users ?? []))
        .catch(() => setUserResults([]));
    }, 300);
    return () => clearTimeout(t);
  }, [userQuery, addOpen, addUser]);

  function openAdd(user: UserLite | null, presetReason = "") {
    setAddUser(user);
    setUserQuery("");
    setUserResults([]);
    setReason(presetReason);
    setPeriod("none");
    setCustomUntil("");
    setAddError(null);
    setAddOpen(true);
  }

  function resolveUntil(): string | null | "invalid" {
    const today = kstToday();
    if (period === "none") return null;
    if (period === "custom") {
      return customUntil && customUntil >= today ? customUntil : "invalid";
    }
    return kstShiftDays(today, Number(period) - 1);
  }

  async function onAdd() {
    if (!addUser) {
      setAddError("회원을 선택해주세요.");
      return;
    }
    if (!reason.trim()) {
      setAddError("사유를 입력해주세요.");
      return;
    }
    const until = resolveUntil();
    if (until === "invalid") {
      setAddError("종료일을 오늘 이후 날짜로 선택해주세요.");
      return;
    }
    setAddSubmitting(true);
    setAddError(null);
    try {
      const res = await fetch("/api/admin/blacklist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ user_id: addUser.id, reason: reason.trim(), until }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setAddError(json?.error || "등록에 실패했습니다.");
        return;
      }
      setAddOpen(false);
      router.refresh();
    } catch (e) {
      setAddError(e instanceof Error ? e.message : "네트워크 오류");
    } finally {
      setAddSubmitting(false);
    }
  }

  async function onRelease() {
    if (!releaseTarget) return;
    setReleaseSubmitting(true);
    setReleaseError(null);
    try {
      const res = await fetch(`/api/admin/blacklist/${releaseTarget.id}/release`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ memo: releaseMemo.trim() || undefined }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setReleaseError(json?.error || "해제에 실패했습니다.");
        return;
      }
      setReleaseTarget(null);
      router.refresh();
    } catch (e) {
      setReleaseError(e instanceof Error ? e.message : "네트워크 오류");
    } finally {
      setReleaseSubmitting(false);
    }
  }

  const untilPreview = resolveUntil();

  return (
    <div className="space-y-8">
      {!canManage && (
        <div className="text-sm bg-muted px-4 py-3 rounded-md text-muted-foreground">
          조회만 가능합니다. 등록·해제는 마스터 관리자만 할 수 있습니다.
        </div>
      )}

      {/* 1) 현재 대출 제한 중 */}
      <Section
        title="대출 제한 중"
        count={active.length}
        action={
          canManage && (
            <Button onClick={() => openAdd(null)}>회원 직접 등록</Button>
          )
        }
      >
        {active.length === 0 ? (
          <Empty text="대출 제한 중인 회원이 없습니다." />
        ) : (
          <div className="rounded-lg border bg-card overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>회원</TableHead>
                  <TableHead>사유</TableHead>
                  <TableHead className="whitespace-nowrap">등록일</TableHead>
                  <TableHead className="whitespace-nowrap">제한 종료</TableHead>
                  <TableHead className="whitespace-nowrap">등록자</TableHead>
                  {canManage && <TableHead className="w-20" />}
                </TableRow>
              </TableHeader>
              <TableBody>
                {active.map((a) => (
                  <TableRow key={a.id}>
                    <TableCell>
                      <UserCell user={a.user} />
                    </TableCell>
                    <TableCell className="min-w-[240px] text-sm whitespace-pre-wrap">
                      {a.reason}
                    </TableCell>
                    <TableCell className="font-mono tabular whitespace-nowrap">
                      {fmtDate(a.createdAt)}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {a.blockedUntil ? (
                        <span className="font-mono tabular">{fmtDate(a.blockedUntil)}</span>
                      ) : (
                        <span className="badge-overdue">무기한</span>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-sm">{a.createdBy || "-"}</TableCell>
                    {canManage && (
                      <TableCell>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setReleaseTarget(a);
                            setReleaseMemo("");
                            setReleaseError(null);
                          }}
                        >
                          해제
                        </Button>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Section>

      {/* 2) 장기 연체자 */}
      <Section
        title="장기 연체자"
        count={candidates.length}
        desc={`현재 ${longOverdueDays}일 이상 연체 중이고 아직 블랙리스트에 없는 회원입니다.`}
      >
        {candidates.length === 0 ? (
          <Empty text={`${longOverdueDays}일 이상 연체 중인 회원이 없습니다.`} />
        ) : (
          <div className="rounded-lg border bg-card overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>회원</TableHead>
                  <TableHead>연체 도서</TableHead>
                  <TableHead className="whitespace-nowrap">최장 연체</TableHead>
                  {canManage && <TableHead className="w-32" />}
                </TableRow>
              </TableHeader>
              <TableBody>
                {candidates.map((c) => (
                  <TableRow key={c.user.id}>
                    <TableCell>
                      <UserCell user={c.user} />
                    </TableCell>
                    <TableCell className="min-w-[240px] text-sm">
                      {c.books.map((b, i) => (
                        <div key={i}>
                          {b.title}{" "}
                          <span className="text-destructive text-xs">({b.days}일)</span>
                        </div>
                      ))}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-destructive font-medium">
                      {c.maxDays}일
                    </TableCell>
                    {canManage && (
                      <TableCell>
                        <Button
                          size="sm"
                          onClick={() =>
                            openAdd(
                              c.user,
                              `장기 연체 — ${c.books
                                .map((b) => `「${b.title}」 ${b.days}일`)
                                .join(", ")}`,
                            )
                          }
                        >
                          블랙리스트 등록
                        </Button>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Section>

      {/* 3) 이력 */}
      <Section title="해제·만료 이력" count={history.length} desc="최근 50건">
        {history.length === 0 ? (
          <Empty text="해제되거나 기간이 끝난 이력이 없습니다." />
        ) : (
          <div className="rounded-lg border bg-card overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>회원</TableHead>
                  <TableHead>등록 사유</TableHead>
                  <TableHead className="whitespace-nowrap">기간</TableHead>
                  <TableHead>해제</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {history.map((h) => (
                  <TableRow key={h.id} className="text-muted-foreground">
                    <TableCell>
                      <UserCell user={h.user} />
                    </TableCell>
                    <TableCell className="min-w-[240px] text-sm whitespace-pre-wrap">
                      {h.reason}
                    </TableCell>
                    <TableCell className="font-mono tabular whitespace-nowrap text-sm">
                      {fmtDate(h.createdAt)} ~ {fmtDate(h.releasedAt)}
                    </TableCell>
                    <TableCell className="text-sm">
                      <div>{h.releaseMemo || "-"}</div>
                      {h.releasedBy && (
                        <div className="text-xs">처리 {h.releasedBy}</div>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Section>

      {/* 등록 다이얼로그 */}
      <Dialog open={addOpen} onOpenChange={(o) => !addSubmitting && setAddOpen(o)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>블랙리스트 등록</DialogTitle>
            <DialogDescription>
              등록하면 바로 신규 대출이 막힙니다. 대기 중인 대출 신청도 승인할 수 없게 됩니다.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label>회원</Label>
              {addUser ? (
                <div className="flex items-center justify-between rounded-md border px-3 py-2">
                  <UserCell user={addUser} />
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setAddUser(null)}
                  >
                    변경
                  </Button>
                </div>
              ) : (
                <div className="space-y-1">
                  <Input
                    autoFocus
                    placeholder="이름·이메일·사번 검색"
                    value={userQuery}
                    onChange={(e) => setUserQuery(e.target.value)}
                  />
                  {userResults.length > 0 && (
                    <ul className="max-h-48 overflow-y-auto rounded-md border divide-y">
                      {userResults.map((u) => (
                        <li key={u.id}>
                          <button
                            type="button"
                            className="w-full text-left px-3 py-2 hover:bg-muted"
                            onClick={() => setAddUser(u)}
                          >
                            <UserCell user={u} />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="bl-reason">사유</Label>
              <textarea
                id="bl-reason"
                value={reason}
                maxLength={BLACKLIST_POLICY.REASON_MAX_LEN}
                onChange={(e) => setReason(e.target.value)}
                rows={3}
                className="w-full rounded-md border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                placeholder="예: 장기 연체 (60일), 연락 두절"
              />
            </div>

            <div className="space-y-1.5">
              <Label>제한 기간</Label>
              <div className="flex flex-wrap gap-1.5">
                {PERIODS.map((p) => (
                  <Button
                    key={p.key}
                    type="button"
                    size="sm"
                    variant={period === p.key ? "default" : "outline"}
                    onClick={() => setPeriod(p.key)}
                  >
                    {p.label}
                  </Button>
                ))}
              </div>
              {period === "custom" && (
                <Input
                  type="date"
                  min={kstToday()}
                  value={customUntil}
                  onChange={(e) => setCustomUntil(e.target.value)}
                  className="w-44 mt-2"
                />
              )}
              <p className="text-xs text-muted-foreground">
                {untilPreview === null
                  ? "해제할 때까지 대출이 제한됩니다."
                  : untilPreview === "invalid"
                    ? "종료일을 선택해주세요."
                    : `${untilPreview} 까지 대출이 제한되고, 다음 날부터 자동으로 풀립니다.`}
              </p>
            </div>

            {addError && (
              <div className="text-sm text-destructive bg-destructive-bg px-3 py-2 rounded">
                {addError}
              </div>
            )}
          </div>

          <DialogFooter>
            <Button variant="ghost" onClick={() => setAddOpen(false)} disabled={addSubmitting}>
              취소
            </Button>
            <Button onClick={onAdd} disabled={addSubmitting}>
              {addSubmitting ? "등록 중..." : "등록"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 해제 다이얼로그 */}
      <Dialog
        open={!!releaseTarget}
        onOpenChange={(o) => !o && !releaseSubmitting && setReleaseTarget(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>블랙리스트 해제</DialogTitle>
            <DialogDescription>
              {releaseTarget?.user?.name ?? "이 회원"}님의 대출 제한을 풉니다. 다른 대출
              정책(연체 보유·쿨다운·한도)은 그대로 적용됩니다.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="bl-memo">해제 메모 (선택)</Label>
            <Input
              id="bl-memo"
              value={releaseMemo}
              maxLength={500}
              onChange={(e) => setReleaseMemo(e.target.value)}
              placeholder="예: 도서 반납 완료"
            />
          </div>
          {releaseError && (
            <div className="text-sm text-destructive bg-destructive-bg px-3 py-2 rounded">
              {releaseError}
            </div>
          )}
          <DialogFooter>
            <Button
              variant="ghost"
              onClick={() => setReleaseTarget(null)}
              disabled={releaseSubmitting}
            >
              취소
            </Button>
            <Button onClick={onRelease} disabled={releaseSubmitting}>
              {releaseSubmitting ? "해제 중..." : "해제"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

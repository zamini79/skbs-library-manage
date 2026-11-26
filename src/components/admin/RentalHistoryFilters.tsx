"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Download } from "lucide-react";
import { BOOK_CATEGORIES } from "@/lib/policies";
import { kstShiftDays, kstToday } from "@/lib/kst";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const STATUS_OPTIONS = [
  { value: "all", label: "전체 상태" },
  { value: "active", label: "대출중" },
  { value: "overdue", label: "연체중" },
  { value: "returned", label: "반납완료" },
];

/** 빠른 기간 선택 — 모두 KST 기준. */
function presetRange(key: string): { from: string; to: string } | null {
  const today = kstToday();
  const y = today.slice(0, 4);
  const m = Number(today.slice(5, 7));
  const monthStart = `${today.slice(0, 7)}-01`;
  switch (key) {
    case "thisMonth":
      return { from: monthStart, to: today };
    case "lastMonth": {
      const lastEnd = kstShiftDays(monthStart, -1);
      return { from: `${lastEnd.slice(0, 7)}-01`, to: lastEnd };
    }
    case "3months": {
      const d = new Date(Date.UTC(Number(y), m - 3, 1));
      return { from: d.toISOString().slice(0, 10), to: today };
    }
    case "thisYear":
      return { from: `${y}-01-01`, to: today };
    default:
      return null;
  }
}

const PRESETS = [
  { key: "all", label: "전체 기간" },
  { key: "thisMonth", label: "이번 달" },
  { key: "lastMonth", label: "지난 달" },
  { key: "3months", label: "최근 3개월" },
  { key: "thisYear", label: "올해" },
];

export function RentalHistoryFilters({ exportHref }: { exportHref: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [from, setFrom] = useState(searchParams.get("from") || "");
  const [to, setTo] = useState(searchParams.get("to") || "");
  const [book, setBook] = useState(searchParams.get("book") || "");
  const [member, setMember] = useState(searchParams.get("member") || "");
  const status = searchParams.get("status") || "all";
  const category = searchParams.get("category") || "all";

  // 뒤로가기 등으로 URL 이 바뀌면 입력칸도 맞춘다
  useEffect(() => {
    setFrom(searchParams.get("from") || "");
    setTo(searchParams.get("to") || "");
    setBook(searchParams.get("book") || "");
    setMember(searchParams.get("member") || "");
  }, [searchParams]);

  function push(patch: Record<string, string>) {
    const params = new URLSearchParams(searchParams);
    for (const [k, v] of Object.entries(patch)) {
      if (v && v !== "all") params.set(k, v);
      else params.delete(k);
    }
    params.delete("page");
    router.replace(`?${params.toString()}`);
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    // 시작일 > 종료일이면 서로 바꿔 준다
    const [f, t] = from && to && from > to ? [to, from] : [from, to];
    push({ from: f, to: t, book: book.trim(), member: member.trim() });
  }

  function applyPreset(key: string) {
    const r = presetRange(key);
    push({ from: r?.from ?? "", to: r?.to ?? "" });
  }

  function reset() {
    router.replace("?");
  }

  return (
    <form
      onSubmit={onSubmit}
      className="rounded-lg border bg-card p-4 space-y-4"
    >
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="from">대출일 (시작)</Label>
          <Input
            id="from"
            type="date"
            value={from}
            max={to || undefined}
            onChange={(e) => setFrom(e.target.value)}
            className="w-40"
          />
        </div>
        <span className="pb-2 text-muted-foreground">~</span>
        <div className="space-y-1.5">
          <Label htmlFor="to">대출일 (종료)</Label>
          <Input
            id="to"
            type="date"
            value={to}
            min={from || undefined}
            onChange={(e) => setTo(e.target.value)}
            className="w-40"
          />
        </div>
        <div className="flex flex-wrap gap-1.5 pb-0.5">
          {PRESETS.map((p) => (
            <Button
              key={p.key}
              type="button"
              variant="outline"
              size="sm"
              onClick={() => applyPreset(p.key)}
            >
              {p.label}
            </Button>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1.5">
          <Label>상태</Label>
          <Select value={status} onValueChange={(v) => push({ status: v })}>
            <SelectTrigger className="w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STATUS_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>카테고리</Label>
          <Select value={category} onValueChange={(v) => push({ category: v })}>
            <SelectTrigger className="w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">전체 카테고리</SelectItem>
              {BOOK_CATEGORIES.map((c) => (
                <SelectItem key={c} value={c}>
                  {c}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="book">도서</Label>
          <Input
            id="book"
            placeholder="제목·저자·출판사"
            value={book}
            onChange={(e) => setBook(e.target.value)}
            className="w-56"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="member">회원</Label>
          <Input
            id="member"
            placeholder="이름·사번·팀명"
            value={member}
            onChange={(e) => setMember(e.target.value)}
            className="w-48"
          />
        </div>
        <div className="flex gap-2">
          <Button type="submit">조회</Button>
          <Button type="button" variant="ghost" onClick={reset}>
            초기화
          </Button>
        </div>
        <div className="ml-auto">
          {/* 일반 링크 — 브라우저가 Content-Disposition 으로 파일 저장 */}
          <Button asChild variant="outline">
            <a href={exportHref}>
              <Download className="h-4 w-4 mr-1.5" />
              엑셀 다운로드
            </a>
          </Button>
        </div>
      </div>
    </form>
  );
}

"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";
import Link from "next/link";

type Props = {
  navCategories: string[];
  initialQuery?: string;
};

export default function TopBar({ navCategories, initialQuery = "" }: Props) {
  const router = useRouter();
  const [query, setQuery] = useState(initialQuery);

  const handleSearch = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    const q = query.trim();
    if (!q) return;
    router.push(`/search?q=${encodeURIComponent(q)}`);
  };

  return (
    <header
      className="sticky top-0 z-50 w-full"
      style={{
        background: "rgba(249,249,250,0.80)",
        backdropFilter: "blur(16px)",
        WebkitBackdropFilter: "blur(16px)",
      }}
    >
      {/* ── Row 1: branding + actions (좁은 화면에서는 세로로 쌓이고, 액션은 줄바꿈됨) ── */}
      <div className="max-w-[1280px] mx-auto px-4 sm:px-8 pt-3 pb-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 sm:gap-4">
        <Link href="/" style={{ textDecoration: "none", color: "inherit" }}>
          <p
            className="m-0 text-[0.75rem] font-semibold tracking-[0.05em] uppercase"
            style={{ color: "var(--on-surface-variant)", fontFamily: "var(--font-archivo), var(--font-inter), sans-serif" }}
          >
            Daily Briefing
          </p>
          <h1
            className="m-0 leading-[1.1] tracking-[-0.02em] transition-opacity hover:opacity-70"
            style={{ fontSize: "clamp(1.4rem, 2.5vw, 1.9rem)", cursor: "pointer", fontFamily: "var(--font-brand)", fontWeight: 600 }}
          >
            The Monolith
          </h1>
        </Link>

        <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
          <label className="relative flex items-center flex-1 sm:flex-initial min-w-[140px]">
            <Search
              size={14}
              className="absolute left-2.5 pointer-events-none"
              style={{ color: "var(--on-surface-variant)" }}
            />
            <input
              type="search"
              placeholder="이슈, 키워드 검색"
              aria-label="검색"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleSearch}
              className="h-8 w-full sm:w-56 rounded-md pl-8 pr-3 text-sm outline-none"
              style={{
                background: "var(--surface-container-low)",
                color: "var(--on-surface)",
                border: "1px solid transparent",
              }}
              onFocus={(e) => (e.currentTarget.style.border = "1px solid var(--primary)")}
              onBlur={(e) => (e.currentTarget.style.border = "1px solid transparent")}
            />
          </label>

          <Link
            href="/events"
            className="inline-flex items-center h-9 px-4 rounded-md text-sm font-semibold transition-opacity hover:opacity-80 whitespace-nowrap"
            style={{
              background: "var(--surface-container)",
              color: "var(--on-surface)",
              border: "1px solid var(--surface-container-high)",
            }}
          >
            행사 캘린더
          </Link>

          <Link
            href="/admin"
            className="inline-flex items-center h-9 px-4 rounded-md text-sm font-semibold transition-opacity hover:opacity-80 whitespace-nowrap"
            style={{
              background: "linear-gradient(135deg, var(--primary), var(--primary-container))",
              color: "var(--color-on-fill)",
            }}
          >
            큐레이션 관리
          </Link>
        </div>
      </div>

      {/* ── Row 2: category nav (좁은 화면에서는 가로 스크롤) ── */}
      {navCategories.length > 0 && (
        <div
          className="max-w-[1280px] mx-auto px-4 sm:px-8 pb-2 flex items-center gap-4 sm:gap-6 overflow-x-auto"
          style={{ borderTop: "1px solid var(--surface-container-highest)" }}
        >
          {navCategories.map((cat) => (
            <Link
              key={cat}
              href={`/category/${cat.toLowerCase()}`}
              className="py-2 text-[0.72rem] font-semibold tracking-[0.05em] uppercase transition-colors hover:text-black whitespace-nowrap flex-shrink-0"
              style={{ color: "var(--on-surface-variant)", textDecoration: "none" }}
            >
              {cat}
            </Link>
          ))}
        </div>
      )}
    </header>
  );
}

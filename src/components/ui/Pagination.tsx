import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import { cx } from "../../lib/format";

export const DEFAULT_PAGE_SIZE = 5;

/** Paginates a record list cleanly and resets to page 1 when filters/search change. */
export function usePagination<T>(items: readonly T[], resetKey: string, pageSize = DEFAULT_PAGE_SIZE) {
  const [page, setPage] = useState(1);

  useEffect(() => {
    setPage(1);
  }, [resetKey]);

  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const startIdx = (safePage - 1) * pageSize;
  const paged = items.slice(startIdx, startIdx + pageSize);

  return {
    page: safePage,
    setPage,
    pageSize,
    total,
    totalPages,
    paged,
  };
}

function visiblePages(current: number, total: number): (number | "...")[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  if (current <= 3) return [1, 2, 3, 4, "...", total];
  if (current >= total - 2) return [1, "...", total - 3, total - 2, total - 1, total];
  return [1, "...", current - 1, current, current + 1, "...", total];
}

export function Pagination({
  page,
  total,
  pageSize = DEFAULT_PAGE_SIZE,
  onPageChange,
}: {
  page: number;
  total: number;
  pageSize?: number;
  onPageChange: (nextPage: number) => void;
}) {
  const totalPages = Math.ceil(total / pageSize);
  if (total <= pageSize) return null;

  const start = (page - 1) * pageSize + 1;
  const end = Math.min(total, page * pageSize);
  const pages = visiblePages(page, totalPages);

  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--line)] pt-3">
      <p className="text-soft num text-xs font-medium">
        Showing {start}–{end} of {total} records
      </p>
      <nav aria-label="Pagination" className="flex flex-wrap items-center gap-x-1 gap-y-3.5">
        <button
          type="button"
          className="hit-44 btn btn-ghost btn-sm !min-h-[30px] !px-2 text-xs [--hit-x:4px] disabled:pointer-events-none disabled:opacity-40"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          <ChevronLeft size={14} /> Previous
        </button>
        {pages.map((p, i) =>
          p === "..." ? (
            <span key={`e-${i}`} className="text-soft px-1.5 text-xs select-none" aria-hidden>
              …
            </span>
          ) : (
            <button
              key={p}
              type="button"
              aria-current={p === page ? "page" : undefined}
              onClick={() => onPageChange(p)}
              className={cx(
                "hit-44 num grid min-w-[30px] h-[30px] place-items-center [--hit-x:4px] rounded-[var(--r-xs)] px-2 text-xs font-semibold transition-colors",
                p === page
                  ? "bg-[var(--c-primary)] text-[var(--c-primary-ink)] shadow-sm"
                  : "text-soft hover:bg-[var(--tint)] hover:text-ink",
              )}
            >
              {p}
            </button>
          ),
        )}
        <button
          type="button"
          className="hit-44 btn btn-ghost btn-sm !min-h-[30px] !px-2 text-xs [--hit-x:4px] disabled:pointer-events-none disabled:opacity-40"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
        >
          Next <ChevronRight size={14} />
        </button>
      </nav>
    </div>
  );
}

import type { CSSProperties } from "react";
import { cx } from "../../lib/format";
import { Logo } from "../illustrations/Shapes";

/**
 * Skeleton placeholders shown while a page's content loads (for example while its code is
 * fetched on first visit). They follow each page's real layout so nothing jumps when the
 * content arrives. The full-screen cat is reserved for account-level moments.
 */

function Bone({ w = "100%", h = 12, r = 999, className, style }: { w?: number | string; h?: number; r?: number; className?: string; style?: CSSProperties }) {
  return <span aria-hidden className={cx("skeleton block", className)} style={{ width: w, height: h, borderRadius: r, ...style }} />;
}

function Header({ actions = 1 }: { actions?: number }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-5 pt-2 sm:mb-7">
      <div className="grid gap-3">
        <Bone w={200} h={34} r={14} />
        <Bone w={280} h={13} />
      </div>
      <div className="flex gap-2.5">
        {Array.from({ length: actions }, (_, i) => (
          <Bone key={i} w={i === actions - 1 ? 132 : 116} h={42} r={14} />
        ))}
      </div>
    </div>
  );
}

function Card({ h, children, className }: { h?: number; children?: React.ReactNode; className?: string }) {
  return (
    <div className={cx("glass panel-pad grid content-start gap-3", className)} style={h ? { minHeight: h } : undefined}>
      {children ?? (
        <>
          <Bone w="45%" h={16} r={8} />
          <Bone w="70%" />
          <Bone w="58%" />
        </>
      )}
    </div>
  );
}

function Rows({ n = 6 }: { n?: number }) {
  return (
    <div className="grid gap-4">
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="flex items-start gap-3 px-3">
          <Bone w={24} h={24} r={8} className="flex-none" />
          <div className="grid flex-1 gap-2">
            <Bone w={`${62 - ((i * 13) % 24)}%`} h={14} r={8} />
            <div className="flex gap-1.5">
              <Bone w={84} h={20} r={8} />
              <Bone w={70} h={20} r={8} />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

function HomeSkeleton() {
  return (
    <>
      <div className="glass panel-pad mb-5 grid gap-3" style={{ minHeight: 190 }}>
        <Bone w={240} h={30} r={12} />
        <Bone w="48%" />
        <Bone w="36%" />
      </div>
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }, (_, i) => (
          <Card key={i} h={230} />
        ))}
      </div>
    </>
  );
}

function ListSkeleton() {
  return (
    <>
      <Header actions={2} />
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="glass panel-pad min-h-[440px]">
          <div className="mb-6 flex flex-wrap gap-3">
            <Bone w={220} h={40} r={14} className="flex-1" />
            <Bone w={150} h={40} r={14} />
            <Bone w={150} h={40} r={14} />
          </div>
          <Rows />
        </div>
        <div className="grid gap-5">
          <Card h={150} />
          <Card h={180} />
        </div>
      </div>
    </>
  );
}

/** Money: a list of items beside the open item's details (one pane at a time on a phone). */
function MoneySkeleton() {
  return (
    <>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-4 pt-2">
        <div className="flex items-center gap-5">
          <Bone w={150} h={44} r={14} />
          <Bone w={170} h={20} r={10} />
        </div>
        <div className="flex gap-2.5">
          <Bone w={116} h={44} r={14} />
          <Bone w={132} h={44} r={14} />
        </div>
      </div>
      <div className="glass money-panel" data-view="list">
        <div className="money-list">
          <Bone h={40} r={14} />
          {[1, 3, 2].map((rows, g) => (
            <div key={g} className="mt-3 grid gap-3">
              <Bone w={90} h={10} />
              {Array.from({ length: rows }, (_, i) => (
                <div key={i} className="flex items-center gap-3 px-3">
                  <Bone w={38} h={38} r={12} />
                  <div className="grid flex-1 gap-2">
                    <Bone w="60%" />
                    <Bone w="40%" h={10} />
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>
        <div className="money-detail grid content-start gap-5">
          <Bone w={90} h={12} />
          <Bone w="45%" h={30} r={12} />
          <div className="flex flex-wrap gap-12">
            {Array.from({ length: 3 }, (_, i) => (
              <div key={i} className="grid gap-2">
                <Bone w={80} h={12} />
                <Bone w={120} h={30} r={12} />
              </div>
            ))}
          </div>
          <Bone h={180} r={18} className="max-w-[640px]" />
        </div>
      </div>
    </>
  );
}

function CardsSkeleton() {
  return (
    <>
      <Header actions={2} />
      <Bone h={52} r={18} className="mb-5" />
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }, (_, i) => (
          <Card key={i} h={200} />
        ))}
      </div>
    </>
  );
}

/** Skeleton for the page at `path`, used while that page loads. */
export function PageSkeleton({ path }: { path: string }) {
  const content =
    path === "/" ? (
      <HomeSkeleton />
    ) : path.startsWith("/tasks") ? (
      <ListSkeleton />
    ) : path.startsWith("/money") ? (
      <MoneySkeleton />
    ) : (
      <CardsSkeleton />
    );
  return (
    <div role="status" aria-busy="true" aria-label="Loading page" className="page-skeleton">
      {content}
    </div>
  );
}

/**
 * The whole app's frame in skeleton form (sidebar, top bar, page, bottom bar), shown when the app
 * opens with a saved session and the account's data is still on its way. It shows nothing of any
 * account (no names, counts or settings), so it can't reveal another account's data.
 */
export function AppShellSkeleton({ path, notice }: { path: string; notice?: React.ReactNode }) {
  return (
    <div className="app app-shell-skeleton">
      <aside className="sidebar" aria-hidden>
        <div className="sidebar-inner glass">
          <div className="sidebar-brand flex items-center gap-2.5 px-4 pt-5 pb-4">
            <Logo size={46} className="-translate-y-[2px]" />
            <Bone className="nav-label" w={110} h={18} r={8} />
          </div>
          <div className="grid gap-1 px-3">
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="nav-item">
                <Bone w={20} h={20} r={7} className="flex-none" />
                <Bone className="nav-label" w={70 + ((i * 17) % 40)} h={11} />
              </div>
            ))}
          </div>
        </div>
      </aside>
      <div className="main">
        <div className="topbar" aria-hidden>
          <div className="navbar">
            <div className="nav-brand">
              <Bone w={96} h={22} r={8} />
            </div>
            <div className="nav-actions">
              {Array.from({ length: 3 }, (_, i) => (
                <Bone key={i} w={40} h={40} r={999} className="flex-none" />
              ))}
            </div>
          </div>
        </div>
        <div className="content">
          {notice}
          <PageSkeleton path={path} />
        </div>
      </div>
      <div className="mobile-nav glass-strong" aria-hidden>
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="mnav-item">
            <Bone w={22} h={22} r={7} />
            <Bone w={34} h={8} />
          </div>
        ))}
      </div>
    </div>
  );
}

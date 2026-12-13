import { AlertTriangle, CheckCheck, Sparkles } from "lucide-react";
import { useMemo, useState, type RefObject } from "react";
import {
  ANNOUNCEMENT_CATEGORIES,
  ANNOUNCEMENT_CATEGORY_META,
  isRecentAnnouncement,
  sortAnnouncements,
} from "../../data/announcements";
import { markAnnouncementsRead, useAppState } from "../../data/store";
import type { AnnouncementCategory } from "../../data/types";
import { formatFull, todayISO } from "../../lib/date";
import { cx } from "../../lib/format";
import { EmptyState, Tag } from "../ui/Misc";
import { Popover } from "../ui/Overlay";

/** Published system announcements, newest first, and which of them are unread. */
export function useWhatsNew() {
  const s = useAppState();
  const published = useMemo(
    () => sortAnnouncements(s.announcements.filter((a) => a.published)),
    [s.announcements],
  );
  const unreadIds = useMemo(
    () => published.filter((a) => !s.announcementRead[a.id]).map((a) => a.id),
    [published, s.announcementRead],
  );
  const importantUnread = published.some((a) => a.important && !s.announcementRead[a.id]);
  return { published, unreadIds, importantUnread };
}

/** The What's new bulletin, opened from the account menu. Shows published system announcements only. */
export function WhatsNewPopover({
  anchor,
  open,
  onClose,
}: {
  anchor: RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
}) {
  const s = useAppState();
  const { published, unreadIds } = useWhatsNew();
  const [tab, setTab] = useState<"all" | AnnouncementCategory>("all");
  const today = todayISO();

  const recentCount = useMemo(
    () => published.filter((a) => isRecentAnnouncement(a, today)).length,
    [published, today],
  );

  const shown = useMemo(
    () => (tab === "all" ? published : published.filter((a) => a.category === tab)),
    [published, tab],
  );

  return (
    <Popover
      anchor={anchor}
      open={open}
      onClose={onClose}
      align="end"
      width={Math.min(420, typeof window !== "undefined" ? window.innerWidth - 16 : 420)}
      label="What's new"
    >
      <div className="flex flex-col" style={{ maxHeight: "min(640px, 80dvh)" }}>
        <div className="flex items-start justify-between gap-2 px-4 pt-4 pb-2.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <p className="h-card">What&apos;s new</p>
              {recentCount > 0 && (
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-micro font-bold tracking-wide uppercase"
                  style={{
                    background: "linear-gradient(135deg, color-mix(in srgb, var(--c-secondary) 24%, transparent), color-mix(in srgb, var(--c-primary) 24%, transparent))",
                    color: "color-mix(in srgb, var(--c-primary) 85%, var(--c-text))",
                  }}
                >
                  <Sparkles size={10} /> {recentCount} recent
                </span>
              )}
            </div>
            <p className="text-soft text-xs">
              {unreadIds.length ? `${unreadIds.length} unread update${unreadIds.length === 1 ? "" : "s"}` : "System announcements & updates"}
            </p>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm flex-none"
            disabled={!unreadIds.length}
            onClick={() => markAnnouncementsRead(unreadIds)}
          >
            <CheckCheck size={14} /> Mark read
          </button>
        </div>

        {published.length > 0 && (
          <div className="scroll-x -mt-[7px] flex gap-1.5 px-4 pt-[7px] pb-2.5">
            <button
              type="button"
              className="hit-44 chip !min-h-[30px] flex-none text-xs"
              aria-pressed={tab === "all"}
              onClick={() => setTab("all")}
            >
              All <span className="opacity-60">{published.length}</span>
            </button>
            {ANNOUNCEMENT_CATEGORIES.map((c) => {
              const count = published.filter((a) => a.category === c).length;
              if (!count) return null;
              return (
                <button
                  key={c}
                  type="button"
                  className="hit-44 chip !min-h-[30px] flex-none text-xs"
                  aria-pressed={tab === c}
                  onClick={() => setTab(c)}
                >
                  {ANNOUNCEMENT_CATEGORY_META[c].shortLabel} <span className="opacity-60">{count}</span>
                </button>
              );
            })}
          </div>
        )}

        <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 pb-3">
          {shown.length === 0 ? (
            <EmptyState
              art="note"
              compact
              title="No announcements yet"
              body="Published feature updates and system notices will appear here."
            />
          ) : (
            shown.map((a) => {
              const meta = ANNOUNCEMENT_CATEGORY_META[a.category];
              const isNew = isRecentAnnouncement(a, today);
              const unread = !s.announcementRead[a.id];
              return (
                <li key={a.id}>
                  <button
                    type="button"
                    onClick={() => {
                      if (unread) markAnnouncementsRead([a.id]);
                    }}
                    className={cx(
                      "w-full rounded-[var(--r-md)] border p-3 text-left transition-colors",
                      a.important
                        ? "border-[color-mix(in_srgb,#e88496_45%,var(--line))] bg-[color-mix(in_srgb,#e88496_8%,var(--c-glass))]"
                        : unread
                          ? "border-[color-mix(in_srgb,var(--c-primary)_30%,var(--line))] bg-[color-mix(in_srgb,var(--c-primary)_7%,var(--c-glass))]"
                          : "border-[var(--line)] bg-[color-mix(in_srgb,var(--c-glass)_62%,transparent)] hover:bg-[var(--tint)]",
                    )}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Tag color={meta.color} icon={meta.icon}>
                          {meta.label}
                        </Tag>
                        {a.important && (
                          <Tag color="var(--c-danger)" icon={AlertTriangle}>
                            Important
                          </Tag>
                        )}
                        {isNew && (
                          <span
                            className="inline-flex items-center rounded-full px-1.5 py-0.5 text-micro font-bold tracking-wider uppercase"
                            style={{
                              background: "linear-gradient(135deg, var(--c-primary), var(--c-secondary))",
                              color: "#fff",
                            }}
                          >
                            NEW
                          </span>
                        )}
                      </div>
                      <span className="text-soft flex items-center gap-1.5 text-caption">
                        {unread && (
                          <span
                            className="inline-block size-1.5 rounded-full"
                            style={{ background: "var(--c-primary)" }}
                            aria-label="Unread"
                          />
                        )}
                        {formatFull(a.publishedAt)}
                      </span>
                    </div>
                    <p className={cx("mt-1.5 text-body-sm leading-snug", unread ? "font-semibold" : "font-medium")}>
                      {a.title}
                    </p>
                    <p className="text-soft mt-1 text-small leading-relaxed">{a.description}</p>
                  </button>
                </li>
              );
            })
          )}
        </ul>

        <div className="flex items-center justify-between gap-2 border-t border-[var(--line)] px-4 py-2.5">
          <span className="text-soft text-caption">MyLifeHub Bulletin</span>
          <span className="text-soft text-caption">{published.length} update{published.length === 1 ? "" : "s"}</span>
        </div>
      </div>
    </Popover>
  );
}

import { BookHeart, Ellipsis, Pencil, Pin, PinOff, Plus, Search, StickyNote, Trash } from "lucide-react";
import { useMemo, useState } from "react";
import { useEditor } from "../components/forms/EditorContext";
import { MoodFace } from "../components/illustrations/Shapes";
import { PageTabs, TabPanel, useTabParam } from "../components/ui/PageTabs";
import { useConfirm, useToast } from "../components/ui/Feedback";
import { EmptyState, ExpandableText, PageHeader } from "../components/ui/Misc";
import { Menu } from "../components/ui/Overlay";
import { MOOD_PAPER, MOODS, NOTE_COLORS } from "../data/meta";
import { ACTION_LABEL } from "../data/options";
import { patch, remove, useAppState } from "../data/store";
import type { Mood, Note } from "../data/types";
import { addDays, formatDate, fromISO, relativeDay, todayISO, weekdayShort } from "../lib/date";
import { cx } from "../lib/format";

function NoteCard({ n, i }: { n: Note; i: number }) {
  const edit = useEditor();
  const confirm = useConfirm();
  const toast = useToast();
  const rot = [-1.2, 0.8, -0.4, 1.1, -0.9, 0.5][i % 6];
  return (
    <article
      className="note-paper group relative mb-4 break-inside-avoid rounded-[var(--r-md)] p-4 pt-5 transition-transform duration-[var(--t-med)] hover:rotate-0 hover:-translate-y-1"
      style={{ rotate: `${rot}deg`, ["--paper" as string]: NOTE_COLORS[n.color] }}
    >
      <span className="washi" style={{ ["--rot" as string]: `${-rot * 3}deg`, ["--tape" as string]: i % 2 ? "var(--c-secondary)" : "var(--c-primary)" }} aria-hidden />
      <div className="flex items-start gap-2">
        <button className="min-w-0 flex-1 text-left" onClick={() => edit("note", { item: n })}>
          <h3 className="font-display wrap-anywhere text-lead leading-snug font-semibold" style={{ fontVariationSettings: '"SOFT" 100' }}>
            {n.title || "Untitled"}
          </h3>
        </button>
        <button
          className={cx("btn btn-ghost btn-icon btn-sm -mt-1 flex-none", !n.pinned && "opacity-0 group-hover:opacity-100 focus-visible:opacity-100 max-md:opacity-60")}
          aria-label={n.pinned ? "Unpin note" : "Pin note"}
          aria-pressed={n.pinned}
          onClick={() => patch("notes", n.id, { pinned: !n.pinned })}
        >
          {n.pinned ? <Pin size={15} className="fill-current" /> : <Pin size={15} />}
        </button>
        <Menu
          label={`Actions for ${n.title}`}
          trigger={(p) => (
            <button {...p} className="btn btn-ghost btn-icon btn-sm -mt-1 -mr-1 flex-none">
              <Ellipsis size={16} />
            </button>
          )}
          items={[
            { label: ACTION_LABEL.edit, icon: Pencil, onSelect: () => edit("note", { item: n }) },
            { label: n.pinned ? "Unpin" : "Pin to top", icon: n.pinned ? PinOff : Pin, onSelect: () => patch("notes", n.id, { pinned: !n.pinned }) },
            {
              label: ACTION_LABEL.delete,
              icon: Trash,
              danger: true,
              onSelect: async () => {
                if (await confirm({ title: "Are you sure you want to delete this note?", body: `"${n.title}" will be removed for good.`, confirmLabel: "Delete Note" })) {
                  remove("notes", n.id);
                  toast({ title: "Note deleted", tone: "info" });
                }
              },
            },
          ]}
        />
      </div>
      {n.body && <ExpandableText text={n.body} lines={6} className="mt-1.5 text-body-sm leading-relaxed opacity-85" />}
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {n.tags.map((t) => (
          <span key={t} className="rounded-[var(--r-xs)] bg-[rgb(255_255_255/.45)] px-1.5 text-caption font-medium">
            #{t}
          </span>
        ))}
        <span className="ml-auto text-caption opacity-60">{formatDate(n.date)}</span>
      </div>
    </article>
  );
}

function NotesView() {
  const s = useAppState();
  const edit = useEditor();
  const [q, setQ] = useState("");
  const [tag, setTag] = useState<string | null>(null);
  const notes = s.notes.filter((n) => n.kind === "note");
  const tags = [...new Set(notes.flatMap((n) => n.tags))].sort();
  const list = notes
    .filter((n) => (!tag || n.tags.includes(tag)) && (!q.trim() || `${n.title} ${n.body} ${n.tags.join(" ")}`.toLowerCase().includes(q.trim().toLowerCase())))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt));
  const pinned = list.filter((n) => n.pinned);
  const rest = list.filter((n) => !n.pinned);
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search size={16} className="text-soft absolute top-1/2 left-3 -translate-y-1/2" />
          <input className="input !pl-9" placeholder="Search notes and tags" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search notes" />
        </div>
      </div>
      {tags.length > 0 && (
        <div className="scroll-x mb-5 flex gap-1.5 pb-1">
          <button className="chip" aria-pressed={!tag} onClick={() => setTag(null)}>
            All notes
          </button>
          {tags.map((t) => (
            <button key={t} className="chip" aria-pressed={tag === t} onClick={() => setTag(tag === t ? null : t)}>
              #{t}
            </button>
          ))}
        </div>
      )}
      {list.length === 0 ? (
        <section className="glass panel-pad">
          <EmptyState
            art="note"
            title={notes.length ? "No notes match" : "No notes yet"}
            body={notes.length ? "Try another word or tag." : "Lists, recipes, Wi-Fi passwords, gift ideas — keep them here."}
            action={
              <button className="btn btn-tint btn-sm" onClick={() => (notes.length ? (setQ(""), setTag(null)) : edit("note"))}>
                {notes.length ? "Clear search" : <><Plus size={14} /> New note</>}
              </button>
            }
          />
        </section>
      ) : (
        <>
          {pinned.length > 0 && (
            <>
              <p className="text-soft mb-3 flex items-center gap-1.5 text-sm font-semibold">
                <Pin size={14} /> Pinned
              </p>
              <div className="mb-4 columns-1 gap-4 px-1 sm:columns-2 xl:columns-3">
                {pinned.map((n, i) => (
                  <NoteCard key={n.id} n={n} i={i} />
                ))}
              </div>
            </>
          )}
          {rest.length > 0 && (
            <>
              {pinned.length > 0 && <p className="text-soft mb-3 text-sm font-semibold">Everything else</p>}
              <div className="columns-1 gap-4 px-1 sm:columns-2 xl:columns-3">
                {rest.map((n, i) => (
                  <NoteCard key={n.id} n={n} i={i + pinned.length} />
                ))}
              </div>
            </>
          )}
        </>
      )}
    </>
  );
}

function JournalView() {
  const s = useAppState();
  const edit = useEditor();
  const today = todayISO();
  const [mood, setMood] = useState<Mood | "all">("all");
  const entries = s.notes.filter((n) => n.kind === "journal").sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  const todayEntry = entries.find((e) => e.date === today);
  const days = Array.from({ length: 14 }, (_, i) => addDays(today, i - 13));
  const shown = entries.filter((e) => mood === "all" || e.mood === mood);
  const month = today.slice(0, 7);
  const moodCounts = useMemo(() => {
    const c: Partial<Record<Mood, number>> = {};
    entries.filter((e) => e.date.slice(0, 7) === month && e.mood).forEach((e) => (c[e.mood!] = (c[e.mood!] ?? 0) + 1));
    return c;
  }, [entries, month]);

  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="grid gap-4">
        {!todayEntry && (
          <button className="glass sheen halo flex items-center gap-4 p-5 text-left transition-transform duration-[var(--t-med)] hover:-translate-y-0.5" onClick={() => edit("note", { defaults: { kind: "journal", date: today, color: "lilac" } })}>
            <MoodFace mood="happy" size={46} />
            <span className="min-w-0 flex-1">
              <span className="h-card block">How was today?</span>
              <span className="text-soft block text-sm">A few lines is plenty. Pick a mood if you like.</span>
            </span>
            <span className="btn btn-primary btn-sm max-sm:hidden">
              <Pencil size={14} /> Write
            </span>
          </button>
        )}
        {shown.length === 0 ? (
          <section className="glass panel-pad">
            <EmptyState art="note" title={entries.length ? "No entries with that mood" : "Your journal is empty"} body={entries.length ? undefined : "Write about your day — what happened, what you felt, what you're grateful for."} />
          </section>
        ) : (
          shown.map((e) => (
            <article
              key={e.id}
              className="journal-card glass row-enter group relative overflow-hidden p-5 sm:p-6"
              data-mood={e.mood}
              style={e.mood ? { ["--mood" as string]: MOOD_PAPER[e.mood] } : undefined}
            >
              <div className="flex gap-4">
                <div className="flex w-14 flex-none flex-col items-center text-center">
                  <span className="num text-[2rem] leading-none font-semibold">{fromISO(e.date).getDate()}</span>
                  <span className="text-soft text-caption font-semibold">{formatDate(e.date, { month: "short" })}</span>
                  {e.mood && (
                    <span className="mt-2" title={MOODS[e.mood].label}>
                      <MoodFace mood={e.mood} size={34} />
                    </span>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-soft text-small">
                    {relativeDay(e.date, today)} · {formatDate(e.date, { weekday: "long" })}
                    {e.mood ? ` · feeling ${MOODS[e.mood].label.toLowerCase()}` : ""}
                  </p>
                  <button className="text-left" onClick={() => edit("note", { item: e })}>
                    <h3 className="font-display mt-0.5 text-title leading-snug font-semibold" style={{ fontVariationSettings: '"SOFT" 100, "WONK" 1' }}>
                      {e.title}
                    </h3>
                  </button>
                  {/* A short preview (first paragraph, at most 3 lines); See more shows the whole saved entry. Clicking the text still opens it for editing. */}
                  {e.body && (
                    <div className="journal-body mt-2 cursor-pointer" onClick={() => edit("note", { item: e })}>
                      <ExpandableText
                        text={e.body}
                        lines={3}
                        firstParagraph
                        moreLabel="See more"
                        lessLabel="See less"
                        className="measure text-body leading-relaxed"
                        toggleClassName="journal-toggle"
                      />
                    </div>
                  )}
                  {e.tags.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {e.tags.map((t) => (
                        <span key={t} className="tag">
                          #{t}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <button className="btn btn-ghost btn-icon btn-sm opacity-50 group-hover:opacity-100" aria-label="Edit entry" onClick={() => edit("note", { item: e })}>
                  <Pencil size={15} />
                </button>
              </div>
            </article>
          ))
        )}
      </div>

      <aside className="grid gap-4 lg:sticky lg:top-24">
        <section className="glass panel-pad">
          <h2 className="h-card mb-3">Last two weeks</h2>
          {/* Square day cells: the face scales with the cell (cqi) so face + letters always fit inside it.
              The size class sits on the letters, not the button: buttons take the page's font size. */}
          <div className="grid grid-cols-7 gap-1.5">
            {days.map((d) => {
              const e = entries.find((x) => x.date === d);
              return (
                <button
                  key={d}
                  className={cx("@container flex aspect-square flex-col items-center justify-center rounded-[var(--r-sm)] transition-transform hover:scale-110", d === today ? "bg-[var(--tint)]" : "")}
                  title={`${formatDate(d, { weekday: "short", month: "short", day: "numeric" })}${e?.mood ? ` · ${MOODS[e.mood].label}` : e ? " · entry" : ""}`}
                  aria-label={`${formatDate(d, { weekday: "long", month: "long", day: "numeric" })}${e ? (e.mood ? `, ${MOODS[e.mood].label}` : ", has entry") : ", no entry"}`}
                  onClick={() => (e ? edit("note", { item: e }) : edit("note", { defaults: { kind: "journal", date: d } }))}
                >
                  {e?.mood ? (
                    <span className="grid size-[min(24px,54cqi)] place-items-center [&>svg]:size-full">
                      <MoodFace mood={e.mood} size={24} />
                    </span>
                  ) : (
                    <span className={cx("size-2.5 rounded-full", e ? "bg-[var(--c-primary)]" : "bg-[color-mix(in_srgb,var(--c-text)_12%,transparent)]")} />
                  )}
                  <span className="text-soft text-micro mt-px leading-none">{weekdayShort(d).slice(0, 2)}</span>
                </button>
              );
            })}
          </div>
        </section>
        <section className="glass panel-pad">
          <h2 className="h-card mb-1">Moods this month</h2>
          <p className="text-soft mb-3 text-xs">Tap one to see those entries.</p>
          <div className="grid grid-cols-3 gap-2">
            {(Object.keys(MOODS) as Mood[]).map((m) => (
              <button key={m} className={cx("flex flex-col items-center gap-1 rounded-[var(--r-sm)] py-2 text-caption transition-all", mood === m ? "bg-[var(--tint)] font-semibold" : "hover:bg-[var(--tint)]")} aria-pressed={mood === m} onClick={() => setMood(mood === m ? "all" : m)}>
                <MoodFace mood={m} size={30} />
                {MOODS[m].label}
                <span className="num text-soft">{moodCounts[m] ?? 0}</span>
              </button>
            ))}
          </div>
        </section>
      </aside>
    </div>
  );
}

const TABS = ["journal", "notes"] as const;
type Tab = (typeof TABS)[number];

export default function Journal() {
  const s = useAppState();
  const edit = useEditor();
  const [tab, setTab] = useTabParam<Tab>(TABS, "journal");
  const entries = s.notes.filter((n) => n.kind === "journal");
  const notes = s.notes.filter((n) => n.kind === "note");
  const wroteToday = entries.some((e) => e.date === todayISO());
  return (
    <div>
      <PageHeader
        title="Journal"
        subtitle={tab === "journal" ? (wroteToday ? "You've written today. Add more whenever you like." : "A quiet place for how your days feel.") : "Lists, recipes, passwords and ideas — kept in one soft corner."}
        actions={
          tab === "journal" ? (
            <button className="btn btn-primary" onClick={() => edit("note", { defaults: { kind: "journal", date: todayISO() } })}>
              <Pencil size={16} /> Write an entry
            </button>
          ) : (
            <button className="btn btn-primary" onClick={() => edit("note")}>
              <Plus size={17} /> New note
            </button>
          )
        }
      />
      <PageTabs
        label="Journal sections"
        className="mb-5"
        equalGrid
        value={tab}
        onChange={setTab}
        tabs={[
          { value: "journal", label: "Journal entries", icon: BookHeart, count: entries.length },
          { value: "notes", label: "Notes", icon: StickyNote, count: notes.length },
        ]}
      />
      <TabPanel id={tab}>{tab === "notes" ? <NotesView /> : <JournalView />}</TabPanel>
    </div>
  );
}

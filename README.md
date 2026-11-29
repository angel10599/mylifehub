# MyLifeHub

**Personal Life Management System** — *Your Life. Your Goals. Your Everything. All in One Hub.*

MyLifeHub brings the different parts of everyday life into one organized space — tasks, calendar, reminders, savings, bills, wishlist, goals and a journal — with a customizable "modern kawaii × liquid glass" look.

> MyLifeHub was previously called **Daydream**. Some internal identifiers still use the old name on purpose — the `localStorage` key `daydream:v1` and the `daydream:*` window event names — so existing saved data keeps loading. Backups exported under the old name can still be imported.

**Phase 1 is frontend-only.** Everything runs in the browser with sample data and is saved to `localStorage`. There is no backend, login, or real notification delivery yet.

## Run it

```bash
npm install
npm run dev        # http://localhost:5180
npm run build      # type-check + production build into dist/
npm run preview    # serve the production build
```

## How it's organized

| Page | Tabs / sections |
|---|---|
| Home | Configurable widgets: overview, tasks, quick add, money, savings, this week, goals, wishlist, quick capture, mood |
| Calendar | Calendar (month / week / day) · Agenda · Reminders |
| Tasks | Today · Upcoming · All tasks · Completed |
| Money | Overview · Bills · Spending & budget · History |
| Plans | Goals (+ goal detail at `/plans/goals/:id`) · Savings · Wishlist |
| Journal | Journal entries · Notes |
| Settings | General · Appearance (theme studio) · Layout · Notifications · Data & backup |

Available everywhere: search (Ctrl/⌘+K), **Quick capture** (lightbulb — the brain dump), the **notification bell**, and **New** (quick add for every item type). Tabs live in the URL (`?tab=…`, `?section=…`), and old addresses such as `/bills` or `/theme` redirect to their new homes.

## Where things live

```
src/
  data/
    types.ts       all data shapes (Task, Bill, SavingsGoal, Theme, …)
    store.ts       the single store + every create/update/delete action (+ migrations for older saves)
    selectors.ts   derived data: bill status, money summary, notifications
    agenda.ts      everything dated in a range (Agenda tab, Home "This week")
    mock.ts        sample data, generated relative to today
    meta.ts        category labels, colors and icons
  theme/           presets, CSS-variable theming, dark mode, runtime
  components/
    shell/         sidebar, top bar, mobile nav, search, quick capture drawer, notification center
    forms/         one editor per record type, opened from anywhere via useEditor()
    ui/            modal, drawer, popover, select, page tabs, toasts, confirm, controls, progress, jar
  pages/           one file per main page (lazy-loaded)
  sections/        the tab contents those pages are built from
  styles/index.css design tokens, glass levels, motion levels, keyframes
```

## Notes for the backend phase

- All reads go through `useAppState()` and all writes through the functions exported from `src/data/store.ts`. Swapping localStorage for an API means replacing those function bodies; pages don't need to change.
- Notifications are **derived** in `deriveNotifications()` from reminders, bills, tasks, events, wishlist dates and savings targets. Read/cleared state is stored per notification id. Server-side delivery (push/email) can reuse the same rules.
- Recurring bills roll to their next cycle once a paid cycle's due date passes (`rollover()` in `store.ts`); repeating reminders move forward the same way.
- Uploaded images are resized client-side and stored as data URLs — move these to object storage when a backend exists.
- **Settings → Backup & data** exports and imports the full state as JSON.

import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { updateSettings, useAppState } from "../../data/store";
import { cx } from "../../lib/format";
import { Logo } from "../illustrations/Shapes";
import { NAV_MAIN, NAV_SETTINGS, isNavActive, type NavItem } from "./nav";

function Item({ n, active }: { n: NavItem; active: boolean }) {
  return (
    <NavLink to={n.to} end={n.to === "/"} className="nav-item" aria-current={active ? "page" : undefined} data-tip={n.label} data-tip-side="right">
      <n.icon size={19} className="nav-icon" strokeWidth={1.9} />
      <span className="nav-label">{n.label}</span>
    </NavLink>
  );
}

export function Sidebar() {
  const s = useAppState();
  const compact = s.settings.sidebarCompact;
  const loc = useLocation();
  const navRef = useRef<HTMLDivElement>(null);
  const [ind, setInd] = useState<{ top: number; height: number } | null>(null);

  // Slide the highlight to the active item (Settings included)
  useLayoutEffect(() => {
    const measure = () => {
      const el = navRef.current?.querySelector<HTMLElement>('[aria-current="page"]');
      setInd(el ? { top: el.offsetTop, height: el.offsetHeight } : null);
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (navRef.current) ro.observe(navRef.current);
    return () => ro.disconnect();
  }, [loc.pathname, compact]);

  return (
    <aside className="sidebar" data-compact={compact} aria-label="Main navigation">
      <div className="sidebar-inner glass">
        <div className={cx("sidebar-brand flex items-center gap-2.5 px-4 pt-5 pb-4", compact && "justify-center px-0")}>
          <NavLink to="/" className="flex min-w-0 items-center gap-2.5" aria-label="MyLifeHub home">
            <Logo size={46} className="-translate-y-[2px]" />
            <span className="nav-label font-display text-[1.32rem] leading-none font-semibold" style={{ fontVariationSettings: '"SOFT" 100, "WONK" 1' }}>
              MyLifeHub
            </span>
          </NavLink>
        </div>

        <div ref={navRef} className="relative flex flex-1 flex-col px-3 pb-3">
          {ind && <span className="nav-indicator" style={{ top: ind.top, height: ind.height }} />}
          <nav className="grid gap-1">
            {NAV_MAIN.map((n) => (
              <Item key={n.to} n={n} active={isNavActive(n.to, loc.pathname)} />
            ))}
          </nav>
          <div className="mt-auto grid gap-1 pt-4">
            <Item n={NAV_SETTINGS} active={isNavActive(NAV_SETTINGS.to, loc.pathname)} />
            <button
              className="nav-item hide-on-tablet w-full"
              onClick={() => updateSettings({ sidebarCompact: !compact })}
              aria-label={compact ? "Expand sidebar" : "Collapse sidebar"}
              data-tip={compact ? "Expand" : "Collapse"}
              data-tip-side="right"
            >
              {compact ? <PanelLeftOpen size={19} className="nav-icon" /> : <PanelLeftClose size={19} className="nav-icon" />}
              <span className="nav-label">Collapse</span>
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
}

import { CircleCheck, Download, Smartphone } from "lucide-react";
import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { useUpdateState } from "../../lib/appUpdate";
import {
  installOffered,
  installSuggested,
  markInstallSuggested,
  promptInstall,
  shouldSuggestInstall,
  useInstallState,
  type InstallPlatform,
} from "../../lib/install";
import { Modal } from "../ui/Overlay";

export const INSTALL_LABEL = "Install MyLifeHub";
/** How long MyLifeHub is used before the one-time suggestion appears. */
const SUGGEST_AFTER_MS = 15_000;

const STEPS: Record<InstallPlatform, { title: string; steps: ReactNode[]; note?: string }> = {
  ios: {
    title: "Add MyLifeHub to your Home Screen",
    steps: [
      <>
        Tap the <b>Share</b> button (the square with an arrow pointing up). On iPhone it's at the bottom of Safari; on iPad, at the top.
      </>,
      <>
        Scroll down and tap <b>Add to Home Screen</b>.
      </>,
      <>
        If you see <b>Open as Web App</b>, leave it on. Then tap <b>Add</b>.
      </>,
      <>Open MyLifeHub from its new icon on your Home Screen.</>,
    ],
    note: "The app keeps its own sign-in, so you may need to sign in once inside it. If you don't see Add to Home Screen in this browser, open MyLifeHub in Safari.",
  },
  android: {
    title: "Install MyLifeHub on this device",
    steps: [
      <>
        Open your browser's menu (<b>⋮</b> at the top or bottom of the screen).
      </>,
      <>
        Tap <b>Install app</b> or <b>Add to Home screen</b>.
      </>,
      <>
        Confirm with <b>Install</b>.
      </>,
      <>Open MyLifeHub from its icon on your home screen or in your app list.</>,
    ],
  },
  "mac-safari": {
    title: "Add MyLifeHub to your Dock",
    steps: [
      <>
        In Safari's menu bar, choose <b>File › Add to Dock</b>.
      </>,
      <>
        Click <b>Add</b>.
      </>,
      <>Open MyLifeHub from the Dock or your Applications folder.</>,
    ],
    note: "Needs macOS Sonoma or later.",
  },
  desktop: {
    title: "Install MyLifeHub on this computer",
    steps: [
      <>
        Click the <b>install</b> icon at the right end of the address bar, or open the browser menu (<b>⋮</b> in Chrome, <b>…</b> in Edge).
      </>,
      <>
        Choose <b>Install MyLifeHub</b> (in Chrome under <b>Cast, save and share</b>; in Edge under <b>Apps</b>).
      </>,
      <>Open MyLifeHub from your Start menu, desktop or app launcher.</>,
    ],
    note: "No install option? MyLifeHub may already be installed on this computer: look for it in your apps.",
  },
  unsupported: {
    title: "Installing MyLifeHub",
    steps: [
      <>This browser can't install apps. Open MyLifeHub in Chrome or Edge, or in Safari on an iPhone, iPad or Mac, to install it.</>,
      <>You can keep using MyLifeHub here in the browser: everything works the same.</>,
    ],
  },
};

function InstallInstructions({ open, onClose, platform }: { open: boolean; onClose: () => void; platform: InstallPlatform }) {
  const info = STEPS[platform];
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={info.title}
      icon={Smartphone}
      footer={
        <button type="button" className="btn btn-primary" onClick={onClose} data-autofocus>
          Got it
        </button>
      }
    >
      <ol className="grid gap-2.5 pb-1" data-install-platform={platform}>
        {info.steps.map((step, i) => (
          <li key={i} className="flex gap-3 text-sm leading-relaxed">
            <span
              className="grid size-6 flex-none place-items-center rounded-full text-xs font-semibold"
              style={{ background: "color-mix(in srgb, var(--c-primary) 18%, transparent)", color: "var(--c-primary)" }}
              aria-hidden
            >
              {i + 1}
            </span>
            <span className="min-w-0 pt-0.5">{step}</span>
          </li>
        ))}
      </ol>
      {info.note && <p className="text-soft mt-3 text-xs leading-relaxed">{info.note}</p>}
    </Modal>
  );
}

/**
 * "Install MyLifeHub": the browser's own prompt where there is one, otherwise the steps for this
 * device. Render `dialog` somewhere in the component.
 */
export function useInstallMyLifeHub() {
  const state = useInstallState();
  const [steps, setSteps] = useState(false);
  const install = async () => {
    if (state.canPrompt && (await promptInstall()) !== "unavailable") return;
    setSteps(true);
  };
  const dialog = <InstallInstructions open={steps} onClose={() => setSteps(false)} platform={state.platform} />;
  return { state, offered: installOffered(state), install, showSteps: () => setSteps(true), dialog };
}

/**
 * While a floating notice is on screen (this install notice, or "MyLifeHub has been updated!"), the
 * page keeps room for it, so it never covers content: this marks <html data-install-notice> and keeps
 * --install-notice-h at the notice's height (it changes when the text wraps). index.css turns that
 * into space at the bottom of the page on wider screens and above the top bar on phones. Removed
 * again as soon as the notice goes. The two notices never show together (this one waits while an
 * update is waiting), so they can share it.
 */
export function useRoomForNotice(box: HTMLElement | null) {
  useLayoutEffect(() => {
    if (!box) return;
    const root = document.documentElement;
    const measure = () => root.style.setProperty("--install-notice-h", `${Math.ceil(box.getBoundingClientRect().height)}px`);
    measure();
    root.setAttribute("data-install-notice", "");
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    ro?.observe(box);
    return () => {
      ro?.disconnect();
      root.removeAttribute("data-install-notice");
      root.style.removeProperty("--install-notice-h");
    };
  }, [box]);
}

/**
 * A one-time, dismissible suggestion to install MyLifeHub, after a little while in the app. It
 * appears at most once per browser (never again after "Not now", and never inside the installed
 * app), and stays out of the way of the update notice. While it shows, the page makes room for it.
 */
export function InstallNotice() {
  const { state, install, dialog } = useInstallMyLifeHub();
  const { showNotice: updateShowing } = useUpdateState();
  const [eligible] = useState(() => !installSuggested());
  const [visible, setVisible] = useState(false);
  const [box, setBox] = useState<HTMLElement | null>(null);
  const wanted = eligible && shouldSuggestInstall(state, false);

  useEffect(() => {
    if (!wanted || visible) return;
    const t = window.setTimeout(() => {
      markInstallSuggested();
      setVisible(true);
    }, SUGGEST_AFTER_MS);
    return () => window.clearTimeout(t);
  }, [wanted, visible]);

  const show = visible && !state.standalone && !state.installedHere && !updateShowing;
  useRoomForNotice(show ? box : null);
  return (
    <>
      {show && (
        <div
          className="pointer-events-none fixed inset-x-0 bottom-4 z-[58] flex justify-center px-4 max-md:top-[calc(env(safe-area-inset-top)+0.75rem)] max-md:bottom-auto"
          role="status"
          aria-live="polite"
        >
          <section
            ref={setBox}
            className="glass-strong pointer-events-auto flex w-full max-w-md items-start gap-3 rounded-[var(--r-md)] p-4 shadow-lg"
            style={{ background: "color-mix(in srgb, var(--c-glass) 94%, var(--c-bg2))" }}
            aria-labelledby="install-notice-title"
          >
            <span
              className="grid size-9 flex-none place-items-center rounded-full"
              style={{ background: "color-mix(in srgb, var(--c-primary) 18%, transparent)", color: "var(--c-primary)" }}
              aria-hidden
            >
              <Download size={18} />
            </span>
            <div className="min-w-0 flex-1">
              <h2 id="install-notice-title" className="text-sm leading-snug font-semibold">
                {INSTALL_LABEL}
              </h2>
              <p className="text-soft mt-0.5 text-small leading-snug">Open it from your {state.platform === "desktop" ? "desktop or Start menu" : "home screen"} like an app. No app store needed.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => {
                    setVisible(false);
                    void install();
                  }}
                >
                  <Download size={14} /> {state.canPrompt ? "Install" : "Show me how"}
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setVisible(false)}>
                  Not now
                </button>
              </div>
            </div>
          </section>
        </div>
      )}
      {dialog}
    </>
  );
}

export const INSTALL_CARD_DESCRIPTION =
  "Install MyLifeHub to open it from your home screen, dock or Start menu, in its own window. No app store needed, and updates arrive just like on the website.";

/** Settings › General (inside its card): install status, the install button, or the steps for this device. */
export function InstallSection() {
  const { state, install, showSteps, dialog } = useInstallMyLifeHub();
  let status: ReactNode;
  if (state.standalone) {
    status = (
      <p className="flex items-center gap-2 text-sm">
        <CircleCheck size={16} className="flex-none text-success" aria-hidden /> You're using the installed MyLifeHub app.
      </p>
    );
  } else if (state.installedHere) {
    status = (
      <p className="flex items-center gap-2 text-sm">
        <CircleCheck size={16} className="flex-none text-success" aria-hidden /> MyLifeHub is installed on this device. Open it from your home screen or app list.
      </p>
    );
  } else {
    status = (
      <div className="flex flex-wrap gap-2">
        {state.canPrompt ? (
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void install()}>
            <Download size={14} /> {INSTALL_LABEL}
          </button>
        ) : (
          <button type="button" className="btn btn-tint btn-sm" onClick={showSteps}>
            <Smartphone size={14} /> {state.platform === "unsupported" ? "About installing" : "How to install"}
          </button>
        )}
      </div>
    );
  }
  return (
    <div data-install-section>
      {status}
      <p className="text-soft mt-4 text-xs leading-relaxed">
        Installed or not, alarms ring and notifications appear only while MyLifeHub is open. Opening it needs an internet connection to load your data.
      </p>
      {dialog}
    </div>
  );
}

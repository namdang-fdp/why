import { createRoot } from "react-dom/client";
import { useLayoutEffect } from "react";
import { MotionConfig } from "motion/react";
import { call, onWire } from "./bridge/client";
import { useApp, update, get, DEFAULTS, closeOverlay, toast } from "./store";
import { onKey } from "./keyboard";
import { loadIcons } from "./icons";
import { onWire as receive } from "./review/events";
import { openPath, refreshAll } from "./workspace/actions";
import { RepoPicker } from "./workspace/RepoPicker";
import { Titlebar } from "./workspace/Titlebar";
import { Sidebar } from "./workspace/Sidebar";
import { FileTree } from "./workspace/FileTree";
import { DiffView } from "./review/DiffView";
import { StatusBar } from "./review/StatusBar";
import { Dialogs } from "./dialogs/Dialogs";
import "./app.css";

const dark = matchMedia("(prefers-color-scheme: dark)");
function applySettings() {
  const r = document.documentElement,
    s = get().set;
  r.dataset.theme =
    s.theme === "system" ? (dark.matches ? "dark" : "light") : s.theme;
  r.dataset.motion = s.motion;
  r.dataset.icons = s.icons;
  const size = Math.max(11, Math.min(20, +s.codeSize || 13));
  r.style.setProperty("--code", size + "px");
  r.style.setProperty("--row", Math.round(size * 1.54) + "px");
  r.style.setProperty(
    "--mono",
    `"${s.codeFont}", "JetBrains Mono", "SF Mono", ui-monospace, Menlo, monospace`,
  );
  r.style.setProperty(
    "--sans",
    `"${s.uiFont}", Inter, -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif`,
  );
  update({ light: r.dataset.theme === "light" });
}
function App() {
  const ui = useApp((s) => s.ui),
    screen = useApp((s) => s.screen),
    set = useApp((s) => s.set),
    modal = useApp((s) => !!s.overlay);
  useLayoutEffect(applySettings, [set]);
  return (
    <MotionConfig reducedMotion={set.motion === "reduced" ? "always" : "user"}>
      <div id="app" inert={modal} data-screen={screen}>
        <Titlebar />
        {screen === "start" ? (
          <RepoPicker />
        ) : (
          <>
            <div
              id="body"
              className={
                (ui.sidebar ? "" : "no-sb ") + (ui.tree ? "" : "no-tr")
              }
            >
              <Sidebar />
              <FileTree />
              <DiffView />
            </div>
            <StatusBar />
          </>
        )}
      </div>
      <Dialogs />
      <div id="toast" aria-live="polite" />
    </MotionConfig>
  );
}
async function init() {
  const [, unsubscribe, { arg, state }] = await Promise.all([
    loadIcons(),
    onWire(receive),
    call("startup"),
  ]);
  const old = state || {};
  update({
    saved: {
      recent: old.recent || [],
      last: old.last || {},
      scope: old.scope || {},
      viewed: old.viewed || {},
      drafts: old.drafts || {},
    },
    set: {
      ...DEFAULTS,
      theme: old.theme || DEFAULTS.theme,
      layout: old.layout || DEFAULTS.layout,
      ...old.set,
    },
    ui: { ...get().ui, ...old.ui },
    treeMode: old.treeMode || "changed",
  });
  const keydown = (event: KeyboardEvent) => {
    if (event.key === "Escape" && get().overlay) {
      closeOverlay();
      event.preventDefault();
      return;
    }
    onKey(event);
  };
  const focus = () => refreshAll(false);
  window.addEventListener("keydown", keydown);
  window.addEventListener("focus", focus);
  dark.addEventListener("change", applySettings);
  if (import.meta.hot)
    import.meta.hot.dispose(() => {
      unsubscribe();
      window.removeEventListener("keydown", keydown);
      window.removeEventListener("focus", focus);
      dark.removeEventListener("change", applySettings);
    });
  createRoot(document.getElementById("root")!).render(<App />);
  if (arg) await openPath(arg).catch((e) => toast(String(e)));
}
init().catch((e) => {
  document.getElementById("root")!.textContent = String(e);
});

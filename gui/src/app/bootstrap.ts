import { toast } from "sonner";
import { dark, applySettings } from "@/features/settings/theme";
import { call, onWire } from "@/bridge/client";
import { update, get, DEFAULTS } from "./store";
import { onKey } from "./shortcuts";
import { loadIcons } from "@/lib/icons";
import { onWire as receive } from "@/features/review/events";
import { openPath, refreshAll } from "@/features/workspace/actions";
export async function bootstrap(mount: () => void) {
  const [, unsubscribe, { arg, state, warning }] = await Promise.all([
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
  const focus = () => refreshAll(false);
  window.addEventListener("keydown", onKey);
  window.addEventListener("focus", focus);
  dark.addEventListener("change", applySettings);
  if (import.meta.hot)
    import.meta.hot.dispose(() => {
      unsubscribe();
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("focus", focus);
      dark.removeEventListener("change", applySettings);
    });
  mount();
  if (warning) toast(warning, { duration: Infinity });
  if (arg) await openPath(arg).catch((e) => toast(String(e)));
}

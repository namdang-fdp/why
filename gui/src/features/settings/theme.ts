import { get, update } from "@/app/store";
export const dark = matchMedia("(prefers-color-scheme: dark)");
export function applySettings() {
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

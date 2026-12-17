import { get, update, save, type Focus } from "@/app/store";
import { buildTree } from "./tree";
export function setFocus(focus: Focus) {
  const { ui, curPath, tcur } = get();
  update({
    focus,
    tcur:
      focus === "tree"
        ? Math.max(
            0,
            buildTree().findIndex((r) => r.path === curPath),
          )
        : tcur,
  });
  if (focus === "tree" && !ui.tree) togglePane("tree");
  if ((focus === "prs" || focus === "worktrees") && !ui.sidebar)
    togglePane("sidebar");
}
export const toDiff = () => setFocus("diff");
export function togglePane(which: "sidebar" | "tree") {
  const { ui } = get();
  update({ ui: { ...ui, [which]: !ui[which] } });
  save();
}

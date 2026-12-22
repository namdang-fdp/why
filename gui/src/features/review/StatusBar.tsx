import { Input } from "@/components/ui/input";
import { useShallow } from "zustand/react/shallow";
import { useApp, update } from "@/app/store";
import { pendingCount } from "./files";
import { runSearch } from "./actions";
import { openHelp } from "@/app/dialogActions";
export function StatusBar() {
  const {
    cur,
    visual,
    view,
    focus,
    worktrees,
    review,
    composer,
    search,
    curPath,
    pending,
    fresh,
    risk,
  } = useApp(
    useShallow(
      ({
        cur,
        visual,
        view,
        focus,
        worktrees,
        review,
        composer,
        search,
        curPath,
        pending,
        fresh,
        risk,
        saved,
      }) => ({
        cur,
        visual,
        view,
        focus,
        worktrees,
        review,
        composer,
        search,
        curPath,
        pending,
        fresh,
        risk,
        saved,
      }),
    ),
  );
  const line = view?.lines[cur],
    count = pendingCount(),
    tree = worktrees.find((t) => t.path === review?.key);
  const [mode, cls] =
    composer != null
      ? ["INSERT", "ins"]
      : search
        ? ["SEARCH", "ins"]
        : focus === "diff"
          ? visual != null
            ? ["VISUAL", "ins"]
            : [view?.status === "plain" ? "VIEW" : "NORMAL", ""]
          : [focus.toUpperCase(), "foc"];
  return (
    <footer id="status">
      <span id="mode" className={"mode " + cls}>
        {mode}
      </span>
      <span id="sbranch" className="mute">
        {review?.pr ? "#" + review.pr.number : tree?.branch}
      </span>
      <span id="spos">
        {line && curPath?.split("/").pop() + ":" + (line.new || line.old)}
      </span>
      {search && (
        <Input
          autoFocus
          id="sq"
          autoComplete="off"
          spellCheck={false}
          aria-label="Search the diff"
          placeholder="/"
          onKeyDown={(e) => {
            if (e.key === "Escape") update({ search: false });
            if (e.key === "Enter") runSearch(e.currentTarget.value);
          }}
        />
      )}
      <span className="grow" />
      <span id="spchord">{pending}</span>
      {!!fresh.total && (
        <span id="sfresh" className="fresh">
          {fresh.total} fresh
        </span>
      )}
      {!!risk.size && (
        <span id="srisk" className="pend">
          ⚠ {risk.size}
        </span>
      )}
      {!!count && (
        <span id="spend" className="pend">
          {count} {review?.pr ? "draft" : "pending"}
        </span>
      )}
      <button id="shelp" className="ib sm" aria-label="Keys" onClick={openHelp}>
        ?
      </button>
    </footer>
  );
}

import { toast } from "sonner";
import { Skeleton } from "@/components/ui/skeleton";
import { Checkbox } from "@/components/ui/checkbox";
import { useEffect, useState } from "react";
import { call, type Stale } from "@/bridge/client";
import { Button } from "@/components/ui/button";
import { home } from "@/lib/helpers";
import { get, closeOverlay } from "@/app/store";
import { refreshWorktrees } from "./actions";
export function Cleanup({ only }: { only?: string }) {
  const [rows, setRows] = useState<Stale[]>(),
    [dirty, setDirty] = useState(0),
    [busy, setBusy] = useState(false),
    [skip, setSkip] = useState(new Set<string>());
  const { worktrees, review, repo } = get();
  useEffect(() => {
    let active = true;
    if (only)
      setRows(
        worktrees
          .filter((t) => t.path === only)
          .map((t) => ({ ...t, reason: "" })),
      );
    else
      call("stale_worktrees", { repo })
        .then((r) => {
          if (active) {
            setRows(r.stale.filter((t) => t.path !== review?.key));
            setDirty(r.dirty);
          }
        })
        .catch((e) => {
          if (active) {
            closeOverlay();
            toast(String(e));
          }
        });
    return () => {
      active = false;
    };
  }, [only, repo]);
  const chosen = rows?.filter((t) => !skip.has(t.path)) ?? [];
  async function remove() {
    setBusy(true);
    let count = 0,
      err = "";
    for (const t of chosen) {
      try {
        await call("remove_worktree", { repo, path: t.path });
        count++;
      } catch (e) {
        err ||= String(e);
      }
    }
    closeOverlay();
    toast("Removed " + count + (err ? ". " + err : ""));
    refreshWorktrees();
  }
  return (
    <div className="pop clean">
      <div className="set-h">Clean up</div>
      <div id="cl">
        {!rows ? (
          <Skeleton className="skel" />
        ) : !rows.length ? (
          <div className="empty">Nothing to clean</div>
        ) : (
          <div className="clist">
            {rows.map((t) => (
              <label key={t.path} className="crow">
                <Checkbox
                  disabled={busy}
                  checked={!skip.has(t.path)}
                  onCheckedChange={(checked) => {
                    const next = new Set(skip);
                    if (checked) next.delete(t.path);
                    else next.add(t.path);
                    setSkip(next);
                  }}
                />
                <span className="nm">{t.branch || t.path}</span>
                <span className="mt">{t.reason}</span>
                <span className="cp">{home(t.path)}</span>
              </label>
            ))}
          </div>
        )}
        {!!dirty && <div className="empty">{dirty} with changes kept</div>}
        <div className="fa">
          <Button variant="secondary" onClick={closeOverlay}>
            Cancel
          </Button>
          <Button disabled={busy || !chosen.length} onClick={remove}>
            {busy ? "Removing" : "Remove " + chosen.length}
          </Button>
        </div>
      </div>
    </div>
  );
}

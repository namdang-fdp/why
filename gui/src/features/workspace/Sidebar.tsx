import { useShallow } from "zustand/react/shallow";
import { useEffect } from "react";
import { save, useApp, update } from "@/app/store";
import { openProjects } from "@/features/palette/actions";
import { home } from "@/lib/helpers";
import { selectWorktree, openPr } from "./actions";
import type { PullRequest } from "@/bridge/client";
function checkGlyph(pr: PullRequest) {
  const c = pr.statusCheckRollup || [];
  if (
    c.some((x) =>
      ["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED"].includes(
        x.conclusion || x.state || "",
      ),
    )
  )
    return ["✗", "var(--del)"];
  if (
    c.some(
      (x) => (x.status && x.status !== "COMPLETED") || x.state === "PENDING",
    )
  )
    return ["◐", "var(--warn)"];
  return c.length ? ["✓", "var(--add)"] : ["", ""];
}

export function Sidebar() {
  const {
    repo,
    worktrees,
    prs,
    review,
    prsErr,
    ui,
    focus,
    wpend,
    wcur,
    pcur,
    stale,
  } = useApp(
    useShallow(
      ({
        repo,
        worktrees,
        prs,
        review,
        prsErr,
        ui,
        focus,
        wpend,
        wcur,
        pcur,
        stale,
      }) => ({
        repo,
        worktrees,
        prs,
        review,
        prsErr,
        ui,
        focus,
        wpend,
        wcur,
        pcur,
        stale,
      }),
    ),
  );
  useEffect(() => {
    document
      .querySelector("#sidebar .cur, #wlist .on")
      ?.scrollIntoView({ block: "nearest" });
  }, [review, focus, wcur, pcur]);
  function section(id: string, label: string, children: React.ReactNode) {
    const closed = !!ui.sections[id];
    return (
      <section className={"sec" + (closed ? " closed" : "")}>
        <button
          className="sec-h"
          aria-expanded={!closed}
          onClick={() => {
            update({
              ui: { ...ui, sections: { ...ui.sections, [id]: !closed } },
            });
            save();
          }}
        >
          <span className="ch open">▸</span>
          {label}
        </button>
        <div className="sec-w">
          <div className="sec-b" id={id === "prs" ? "plist" : "wlist"}>
            {children}
          </div>
        </div>
      </section>
    );
  }
  return (
    <nav id="sidebar" aria-label="Worktrees and pull requests">
      <div className="pane-in">
        <button
          className="repo"
          id="repo"
          aria-label="Switch project"
          onClick={openProjects}
        >
          <b id="repoName">{repo.split("/").pop()}</b>
          <span id="repoPath">{home(repo)}</span>
        </button>
        {section(
          "worktrees",
          "Worktrees",
          worktrees.map((t, i) => {
            const pr = prs.find((p) => p.headRefName === t.branch),
              active = review?.key === t.path;
            return (
              <button
                key={t.path}
                className={`lrow${active ? " on" : ""}${(focus === "worktrees" || wpend != null) && i === wcur ? " cur" : ""}${t.available ? "" : " gone"}`}
                onClick={() => selectWorktree(t.path)}
              >
                <span className="mk">{active ? "▸" : ""}</span>
                <span className="nm">
                  {t.branch || t.path.split("/").pop()}
                </span>
                {pr && <span className="pr">#{pr.number}</span>}
                <span className="mt">
                  {!t.available
                    ? "gone"
                    : stale.get(t.path)?.split(" ")[0] ||
                      (t.ahead ? "+" + t.ahead : "")}
                </span>
                {!!t.dirty && (
                  <span className="mt" style={{ color: "var(--warn)" }}>
                    ~{t.dirty}
                  </span>
                )}
              </button>
            );
          }),
        )}
        {section(
          "prs",
          "Pull requests",
          prs.length ? (
            prs.map((pr, i) => {
              const [glyph, color] = checkGlyph(pr),
                active = review?.key === "pr:" + pr.number;
              return (
                <button
                  key={pr.number}
                  className={`lrow${active ? " on" : ""}${focus === "prs" && i === pcur ? " cur" : ""}`}
                  onClick={() => openPr(pr)}
                >
                  <span className="mk">{active ? "▸" : ""}</span>
                  <span className="mt">#{pr.number}</span>
                  <span className="nm sans">{pr.title}</span>
                  <span className="mt" style={{ color }}>
                    {glyph}
                  </span>
                </button>
              );
            })
          ) : (
            <div className="empty">{prsErr || "None open"}</div>
          ),
        )}
      </div>
    </nav>
  );
}

import { useShallow } from "zustand/react/shallow";
import { PanelLeft, ListTree, RefreshCw, Settings, Search } from "lucide-react";
import { useApp } from "@/app/store";
import { Action, Segment } from "@/components/Controls";
import { Button } from "@/components/ui/button";
import { openFinish } from "@/app/dialogActions";
import { openFinder } from "@/features/palette/actions";
import { openSettings, setLayout } from "@/features/settings/actions";
import { togglePane } from "./panes";
import { refreshAll, setScope } from "./actions";
export function Titlebar() {
  const { review, files, worktrees, ui, set } = useApp(
    useShallow(({ review, files, worktrees, ui, set }) => ({
      review,
      files,
      worktrees,
      ui,
      set,
    })),
  );
  const tree = worktrees.find((t) => t.path === review?.key);
  return (
    <header id="titlebar" data-tauri-drag-region="">
      <div className="tb-l">
        <Action
          label="Sidebar"
          active={ui.sidebar}
          onClick={() => togglePane("sidebar")}
        >
          <PanelLeft size={16} />
        </Action>
        <Action
          label="File tree"
          active={ui.tree}
          onClick={() => togglePane("tree")}
        >
          <ListTree size={16} />
        </Action>
        <Action
          id="btn-rf"
          label="Refresh pull requests and worktrees"
          spin
          onClick={() => refreshAll(true)}
        >
          <RefreshCw size={16} />
        </Action>
        <Action label="Find files" onClick={openFinder}>
          <Search size={16} />
        </Action>
        <Action label="Settings" spin onClick={openSettings}>
          <Settings size={16} />
        </Action>
      </div>
      <div id="title" data-tauri-drag-region="">
        {review && (
          <>
            {review.pr ? (
              <>
                <span className="m">#{review.pr.number}</span>
                <span className="b sans">{review.pr.title}</span>
              </>
            ) : (
              <span className="b">
                {tree?.branch || tree?.path.split("/").pop()}
              </span>
            )}
            <span className="m">
              {files.length} file{files.length === 1 ? "" : "s"}{" "}
              <Totals
                added={files.reduce((n, f) => n + f.added, 0)}
                removed={files.reduce((n, f) => n + f.removed, 0)}
              />
            </span>
          </>
        )}
      </div>
      <div className="tools">
        {review?.fork && (
          <Segment
            id="scopeseg"
            label="Review scope"
            value={review.scope}
            options={{ branch: "Branch", uncommitted: "Uncommitted" }}
            onChange={setScope}
          />
        )}
        <Segment
          id="viewseg"
          label="Diff layout"
          value={set.layout}
          options={{ unified: "Unified", split: "Split" }}
          onChange={setLayout}
        />
        {review?.pr && (
          <Button id="finish" onClick={openFinish}>
            Finish
          </Button>
        )}
      </div>
    </header>
  );
}
export function Totals({ added, removed }: { added: number; removed: number }) {
  return (
    <>
      <span style={{ color: "var(--add)" }}>+{added}</span>{" "}
      <span style={{ color: "var(--del)" }}>−{removed}</span>
    </>
  );
}

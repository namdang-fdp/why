import { Skeleton } from "@/components/ui/skeleton";
import { useShallow } from "zustand/react/shallow";
import { useLayoutEffect, useState } from "react";
import { Copy, Check, Star, Bookmark } from "lucide-react";
import { useApp } from "@/app/store";
import { fileIcon } from "@/lib/icons";
import { Button } from "@/components/ui/button";
import { Totals } from "../workspace/Titlebar";
import { reopenReview } from "../workspace/actions";
import { Bug } from "@/components/Bug";
import { Action } from "@/components/Controls";
import { DiffRows } from "./DiffRows";
import { placeCursor } from "./cursor";
import { copyRef } from "./actions";
import { isViewed, toggleViewed } from "./files";
function FileActions({ path }: { path: string }) {
  const [copied, setCopied] = useState(false);
  const viewed = useApp((s) => {
    const f = s.files.find((f) => f.path === path);
    return !!f && isViewed(f);
  });
  return (
    <>
      <Action
        label="Copy line reference"
        active={copied}
        onClick={async () => {
          if (await copyRef()) {
            setCopied(true);
            setTimeout(() => setCopied(false), 1400);
          }
        }}
      >
        {copied ? <Check size={15} /> : <Copy size={15} />}
      </Action>
      <Action
        label="Mark viewed"
        active={viewed}
        onClick={() => toggleViewed(path)}
      >
        {viewed ? (
          <Star fill="currentColor" size={15} />
        ) : (
          <Bookmark size={15} />
        )}
      </Action>
    </>
  );
}
export function DiffView() {
  const reviewErr = useApp((s) => s.reviewErr);
  const { curPath, view, files, loading, plainErr, set, light } = useApp(
    useShallow(
      ({
        curPath,
        view,
        files,
        loading,
        plainErr,
        set,
        light,
        cur,
        visual,
        focus,
        composer,
        threads,
        fresh,
        saved,
        q,
      }) => ({
        curPath,
        view,
        files,
        loading,
        plainErr,
        set,
        light,
        cur,
        visual,
        focus,
        composer,
        threads,
        fresh,
        saved,
        q,
      }),
    ),
  );
  const file = files.find((f) => f.path === curPath),
    split = set.layout === "split";
  useLayoutEffect(() => {
    placeCursor();
  });
  return (
    <main id="main">
      <div id="fhead">
        {curPath && (
          <>
            <img alt="" src={fileIcon(curPath.split("/").pop(), light)} />
            <span className="p">{curPath}</span>
            <span className="c">
              {file ? <Totals {...file} /> : view ? "unchanged" : ""}
            </span>
            {file && view && <FileActions key={curPath} path={curPath} />}
          </>
        )}
      </div>
      <div id="diff" className={split ? "split" : ""}>
        <div id="lines">
          <div id="cursor" className="off" />
          <div id="drows" key={curPath} className="enter">
            {reviewErr ? (
              <div className="blank" role="alert">
                <h1>This review could not be shown</h1>
                <p>{reviewErr}</p>
                <Button onClick={reopenReview}>Reopen review (R)</Button>
              </div>
            ) : view ? (
              <DiffRows view={view} split={split} />
            ) : loading || file ? (
              <div className="skels">
                {[60, 85, 40, 72, 55, 90, 35, 68].map((w) => (
                  <Skeleton
                    key={w}
                    className="skel"
                    style={{ width: w + "%" }}
                  />
                ))}
              </div>
            ) : plainErr ? (
              <div className="blank">{plainErr}</div>
            ) : (
              !curPath && (
                <div className="blank">
                  <Bug px={7} />
                  <h1>No changes yet</h1>
                </div>
              )
            )}
          </div>
        </div>
      </div>
    </main>
  );
}

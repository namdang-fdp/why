import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/sonner";
import { applySettings } from "@/features/settings/theme";
import { useApp } from "./store";
import { lazy, Suspense, useLayoutEffect } from "react";
import { LazyMotion, MotionConfig } from "motion/react";
import { RepoPicker } from "@/features/workspace/RepoPicker";
import { Titlebar } from "@/features/workspace/Titlebar";
import { Sidebar } from "@/features/workspace/Sidebar";
import { FileTree } from "@/features/workspace/FileTree";
import { DiffView } from "@/features/review/DiffView";
import { StatusBar } from "@/features/review/StatusBar";
const loadMotion = () => import("./motion").then((module) => module.default);
const Dialogs = lazy(() => import("./Dialogs"));
export function App() {
  const light = useApp((s) => s.light);
  const hasDialog = useApp((s) => !!s.overlay);
  const ui = useApp((s) => s.ui),
    screen = useApp((s) => s.screen),
    set = useApp((s) => s.set);
  useLayoutEffect(applySettings, [set]);
  return (
    <MotionConfig reducedMotion={set.motion === "reduced" ? "always" : "user"}>
      <LazyMotion features={loadMotion} strict>
        <TooltipProvider delayDuration={350}>
          <div id="app" data-screen={screen}>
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
          {hasDialog && (
            <Suspense fallback={null}>
              <Dialogs />
            </Suspense>
          )}
          <Toaster
            theme={light ? "light" : "dark"}
            position="bottom-right"
            offset={42}
          />
        </TooltipProvider>
      </LazyMotion>
    </MotionConfig>
  );
}

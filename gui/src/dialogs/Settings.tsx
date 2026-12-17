import { useEffect, useState } from "react";
import { call } from "../bridge/client";
import { Segment } from "../components/Controls";
import { useApp, update, save } from "../store";
export function Settings() {
  const [fonts, setFonts] = useState<string[]>([]);
  useEffect(() => {
    call("list_fonts")
      .then(setFonts)
      .catch(() => {});
  }, []);
  const set = useApp((s) => s.set);
  function apply(patch: Partial<typeof set>) {
    update({ set: { ...set, ...patch } });
    save();
  }
  function options(
    key: Exclude<keyof typeof set, "codeSize">,
    title: string,
    values: Record<string, string>,
  ) {
    return (
      <div className="set-r">
        <span>{title}</span>
        <Segment
          options={values}
          value={set[key]}
          onChange={(v) => apply({ [key]: v })}
        />
      </div>
    );
  }
  return (
    <div className="pop set" role="dialog" aria-label="Settings">
      <div id="setbody">
        <div className="set-h">Settings</div>
        {options("theme", "Theme", {
          system: "System",
          dark: "Dark",
          light: "Light",
        })}
        {options("layout", "Diff", { unified: "Unified", split: "Split" })}
        {options("icons", "File icons", { brand: "Brand", off: "Off" })}
        {options("motion", "Motion", { full: "Full", reduced: "Reduced" })}
        <div className="set-r">
          <span>Code font</span>
          <select
            aria-label="Code font"
            value={set.codeFont}
            onChange={(e) => apply({ codeFont: e.target.value })}
          >
            {[...new Set(["JetBrains Mono", ...fonts, set.codeFont])].map(
              (f) => (
                <option key={f}>{f}</option>
              ),
            )}
          </select>
        </div>
        <div className="set-r">
          <span>Code size</span>
          <div className="step">
            <button
              aria-label="Smaller"
              onClick={() =>
                apply({ codeSize: Math.max(11, set.codeSize - 1) })
              }
            >
              −
            </button>
            <b>{set.codeSize}</b>
            <button
              aria-label="Larger"
              onClick={() =>
                apply({ codeSize: Math.min(20, set.codeSize + 1) })
              }
            >
              +
            </button>
          </div>
        </div>
        {options("uiFont", "Interface font", {
          Inter: "Inter",
          "system-ui": "System",
        })}
      </div>
    </div>
  );
}

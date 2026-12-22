import { Kbd } from "@/components/ui/kbd";
const HELP = [
  [
    "Move",
    [
      ["j k", "line"],
      ["⌃d ⌃u", "half page"],
      ["gg G", "first, last"],
      ["{ }", "paragraph"],
      ["zz", "centre"],
      ["/ n N", "search"],
    ],
  ],
  [
    "Jump",
    [
      ["]h [h", "hunk"],
      ["]f [f", "file"],
      ["]c [c", "comment"],
      ["]w [w", "worktree"],
      ["]m [m", "fresh"],
      ["]u [u", "unviewed"],
      ["]r [r", "weak test"],
    ],
  ],
  [
    "Find",
    [
      ["␣ff", "find"],
      ["f'", "files"],
      ["t'", "text"],
      ["w'", "worktrees"],
      ["p'", "pull requests"],
      ["r'", "repos"],
    ],
  ],
  [
    "Panes",
    [
      ["␣e", "file tree"],
      ["␣o", "code"],
      ["␣b", "sidebar"],
      ["F2", "worktrees"],
      ["F4", "scope"],
    ],
  ],
  [
    "Review",
    [
      ["␣c", "comment"],
      ["␣dc", "delete comment"],
      ["m M", "mark, drop"],
      ["x", "viewed"],
      ["␣r", "reply"],
      ["⌃s", "write or finish"],
    ],
  ],
  [
    "Share",
    [
      ["v", "select lines"],
      ["y", "copy selection"],
      ["␣y", "copy all comments"],
      ["gf", "open in editor"],
      ["␣dw", "clean worktrees"],
    ],
  ],
  [
    "View",
    [
      ["R", "refresh"],
      ["|", "split"],
      ["tab", "zen"],
      ["␣,", "settings"],
      ["?", "keys"],
    ],
  ],
] as const;
export function Help() {
  return (
    <div className="pop">
      <div className="help">
        {HELP.map(([title, rows]) => (
          <div key={title}>
            <h3>{title}</h3>
            {rows.map(([k, d]) => (
              <div key={k}>
                <span>{d}</span>
                <Kbd>{k}</Kbd>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

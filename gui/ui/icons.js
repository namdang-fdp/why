// VS Code style file and folder icons: Material Icon Theme (MIT), looked up the
// way an editor does it: exact file name, then the longest extension, then a default.
let M;
export const loadIcons = async () => (M = await (await fetch("icons/icons.json")).json());
const url = (n) => `icons/${n}.svg`;

export function fileIcon(name, light) {
  const lower = name.toLowerCase();
  const pick = (t) => t.names[lower] || t.names[name];
  let hit = (light && pick(M.light)) || pick(M);
  for (let i = lower.indexOf("."); !hit && i >= 0; i = lower.indexOf(".", i + 1)) {
    const ext = lower.slice(i + 1);
    hit = (light && M.light.ext[ext]) || M.ext[ext];
  }
  return url(hit || M.file);
}

export function folderIcon(name, open, light) {
  const lower = name.toLowerCase();
  const base = (light && M.light.folders[lower]) || M.folders[lower] || M.folder;
  return url(open ? `${base}-open` : base);
}

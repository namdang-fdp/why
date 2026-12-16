// The one place the page learns what the current version is called. `pnpm check:version`
// fails when this drifts from the version in cmd/why/main.go.
export const release = {
  version: "0.1.0",
  repo: "https://github.com/namdang-fdp/why",
  goVersion: "1.25",
  license: "Apache-2.0",
  upstream: "https://github.com/kunkka19xx/lgtm",
  site: "https://why.dorriss.com",
} as const;

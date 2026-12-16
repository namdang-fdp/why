// Fails when the page's version drifts from the binary's (cmd/why/main.go) or the changelog's.
// Reads files as text on purpose: no build step is needed to run it.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (path) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");

const version = read("../src/data/release.ts").match(/version:\s*"([^"]+)"/)?.[1];
const binary = read("../../cmd/why/main.go").match(/const version = "([^"]+)"/)?.[1];
const changelog = read("../../CHANGELOG.md").match(/^## \[(\d[^\]]*)\]/m)?.[1];

const errors = [];
if (version !== binary) errors.push(`release.ts version ${version} != cmd/why/main.go ${binary}`);
if (version !== changelog)
  errors.push(`release.ts version ${version} != CHANGELOG.md ${changelog}`);
if (errors.length > 0) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log(`release data matches v${version} (binary and changelog)`);

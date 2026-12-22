import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Bind the two emitted route entry points, the Library template and the split
// browser bundle. The direct TLS fixture returns only the public render ID.
export const template = `<!doctype html><meta name="viewport" content="width=device-width">
    <link rel="stylesheet" href="/studio/assets/page.css"><body {{render}}>
    <div data-app-shell></div><script type="module" src="/studio/assets/main.js"></script>`;

export function artifact(cwd: string) {
  const read = (file: string) => readFileSync(join(cwd, file));
  const assets = read("assets.json");
  const library = [
    ".next/server/app/(main)/studio/(tenant)/library/page.js",
    ".next/server/app/studio/library/page.js",
    ".next/server/app/studio/library/route.js",
  ].filter(file => existsSync(join(cwd, file)));
  if (library.length !== 1) throw new Error("Expected one compiled Library entry");
  const fingerprint = createHash("sha256").update(read(".next/server/app/api/build/review/route.js"))
    .update(read(library[0])).update(template).update(assets).digest("hex");
  return { fingerprint, buildId: read(".next/BUILD_ID").toString().trim() };
}

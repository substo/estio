import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { isAbsolute } from "node:path";
import { pageRoute } from "../lib/build/experience";
import { inventoryEvidence } from "../lib/build/inventory-evidence";
import { isScanSource, scanSources } from "../lib/build/scanner";

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error("Unverified inventory source");
}

// Read only local, unfiltered objects. Do not load worker settings, check out code,
// inherit Git overrides, follow replacements or fetch missing promisor objects.
function git(cwd: string, args: string[], input?: string) {
  return execFileSync("git", ["--no-lazy-fetch", "--no-replace-objects", "--no-optional-locks",
    "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", ...args], {
    cwd, input, stdio: ["pipe", "pipe", "pipe"], timeout: 30_000, maxBuffer: 128 * 1024 * 1024,
    env: { NODE_ENV: "production", PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
      GIT_TERMINAL_PROMPT: "0", GIT_ALLOW_PROTOCOL: "", GIT_NO_LAZY_FETCH: "1" },
  });
}

// Verify the object chain from the independent commit pin through every scanned tree and blob.
function objects(root: string, type: "commit" | "tree" | "blob", ids: string[]) {
  const data = git(root, ["cat-file", "--batch"], ids.join("\n") + "\n");
  let offset = 0;
  const values = ids.map(id => {
    const end = data.indexOf(10, offset);
    check(end > offset);
    const header = data.toString("utf8", offset, end).split(" ");
    check(header.length === 3 && header[0] === id && header[1] === type && /^\d+$/.test(header[2]));
    offset = end + 1 + Number(header[2]);
    check(data[offset] === 10);
    const bytes = data.subarray(end + 1, offset);
    offset++;
    check(createHash("sha1").update(`${type} ${bytes.length}\0`).update(bytes).digest("hex") === id);
    return bytes;
  });
  check(offset === data.length);
  return values;
}

function generate(root: string, head: string) {
  check(isAbsolute(root) && /^[a-f0-9]{40}$/.test(head));
  check(git(root, ["rev-parse", "--show-prefix"]).toString() === "\n");
  const configured = git(root, ["config", "--null", "--get-all", "remote.origin.url"]).toString();
  const effective = git(root, ["remote", "get-url", "--all", "origin"]).toString().replace(/\n$/, "");
  check(configured === effective + "\0" && /^(?:git@github\.com:|ssh:\/\/git@github\.com\/|https:\/\/github\.com\/)substo\/estio(?:\.git)?$/i.test(effective));

  const [commit] = objects(root, "commit", [head]);
  const tree = /^tree ([0-9a-f]{40})\n/.exec(commit.toString());
  check(tree);
  let dirs = [{ prefix: "", id: tree[1] }];
  const files = new Map<string, string>();
  while (dirs.length) {
    const level = dirs;
    dirs = [];
    objects(root, "tree", level.map(d => d.id)).forEach((bytes, index) => {
      const { prefix } = level[index];
      const names = new Set<string>();
      // Raw Git tree entries are mode, space, basename, NUL and a 20-byte object ID.
      for (let i = 0; i < bytes.length;) {
        const space = bytes.indexOf(32, i), nul = bytes.indexOf(0, i);
        check(space > i && nul > space + 1 && nul + 21 <= bytes.length);
        const mode = bytes.toString("utf8", i, space);
        const name = bytes.toString("utf8", space + 1, nul);
        const id = bytes.toString("hex", nul + 1, nul + 21);
        i = nul + 21;
        check(!names.has(name) && !/[\/\uFFFD]/.test(name) && name !== "." && name !== "..");
        names.add(name);
        if (!prefix && !["app", "components", "lib"].includes(name)) continue;
        const path = prefix + name;
        if (mode === "40000") dirs.push({ prefix: path + "/", id });
        else {
          check(prefix && (mode === "100644" || mode === "100755"));
          if (isScanSource(path)) files.set(path, id);
        }
      }
    });
  }
  check(files.size > 0 && files.size <= 5000);
  const blobs = objects(root, "blob", [...files.values()]);
  const sources = new Map([...files.keys()].map((path, i) => {
    const text = blobs[i].toString("utf8");
    check(text.trim() && !text.includes("\0") && Buffer.from(text).equals(blobs[i]));
    return [path, text];
  }));
  const scan = scanSources(head, [...files.keys()], path => sources.get(path)!);
  check(scan.files.some(f => pageRoute(f.path)) && Buffer.byteLength(JSON.stringify({ action: "reconcile", scan })) <= 4 * 1024 * 1024);
  return inventoryEvidence("estio-pilot", scan);
}

try {
  check(process.argv.length === 4);
  console.log(generate(process.argv[2], process.argv[3]));
} catch {
  // Git errors may contain private paths or credential-bearing URLs.
  console.error("Cannot verify inventory. Supply an absolute local Estio repository and a reviewed full commit.");
  process.exitCode = 1;
}

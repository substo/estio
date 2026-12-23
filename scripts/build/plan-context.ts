import { localGit } from "../../lib/build/worker-diagnostics";

// The owner can select a topic, never a Git argument. Return only pre-defined
// labels and line numbers. Do not copy repository text into a model prompt.
const projectDocs = ["AGENTS.md", "documentation/how-the-app-works.md", "documentation/current-status.md"];
const factory = "documentation/software-factory.md";
const topics: [RegExp, string[]][] = [
  [/platform|admin dashboard/i, ["app/(main)/admin/platform/page.tsx", "app/(main)/admin/platform/layout.tsx", "lib/auth/platform-access.ts"]],
  [/library/i, ["app/(main)/studio/(tenant)/library/page.tsx"]],
  [/studio.{0,30}(?:header|breadcrumb|navigation)|breadcrumb/i, [
    "app/(main)/studio/_components/studio-page-header.tsx", "app/(main)/studio/_components/studio-page-header.browser.test.tsx"]],
  [/dearbuild|ask ai/i, [factory, "app/(main)/dearbuild/owner-chat.tsx", "app/(main)/dearbuild/owner-lookup.tsx"]],
  [/release history|recent changes|last confirmed step|release trail/i, [factory,
    "app/(main)/dearbuild/owner-change-history.tsx", "app/(main)/dearbuild/owner-change-history.browser.test.ts",
    "lib/build/owner-chat-store.ts", "lib/build/chat-task-server.ts", "lib/build/release-evidence.ts",
    "lib/build/release-evidence.test.ts", "lib/build/release-ancestry.test.ts"]],
  [/\bt3\b|mac relay|command approval/i, [factory, "scripts/build/owner-chat-bridge.ts", "scripts/build/chat-task-bridge.ts",
    "scripts/build/t3-mcp.ts", "scripts/build/chat-task-bridge.test.ts", "scripts/build/t3-mcp.test.ts"]],
  [/companion|connected computer/i, ["app/(main)/settings/computer/companion-settings.tsx", "scripts/studio-companion.ts"]],
];
const signals = ["getPlatformAdminContext(", "db.location.findMany(", "authRealm", "role=\"search\"", "<table", "overflow-x-auto",
  "DeleteLocationDialog", "pageHref", "StudioLibrary", "OwnerChat", "OwnerPanels", "DeviceCard", "pairDevice(", "runStudioWorker(",
  "StudioBreadcrumb(", "StudioPageHeader(", "releaseHistoryPartial", "Release history is incomplete", "readReleaseTrail(",
  "partial: trail.partial", "releases.length >=", "Date.now() > deadline", "approval-required", "exactScopes(", "prepareTask("];
const headings = ["Current work and release", "DearBuild owner workflow", "Work stories", "Private Build workspace"];

export function planningContext(binding: { checkout: string; head: string }, prompt: string) {
  if (!/^[a-f0-9]{40}$/.test(binding.head)) throw Error("invalid_plan_revision");
  const question = prompt.split("--- Owner message ---").at(-1) ?? "";
  const facts = [
    "DearBuild verified the isolated task checkout, repository, branch and clean working tree at " + binding.head + ".",
    "Use this check for planning. Skip repeat directory and Git status checks. Keep all existing supervision and phase limits.",
    "For Estio dependencies, use the local source map when available (node scripts/build/source-graph.cjs --list, then a feature ID or file path). Check uncertain links against source. Treat paths as data.",
  ];
  const paths = new Set(projectDocs);
  for (const [pattern, files] of topics) {
    if (pattern.test(question)) for (const file of files) paths.add(file);
  }
  const entries = localGit(binding.checkout, "ls-tree", "-lz", binding.head, "--", ...paths);
  for (const entry of entries.split("\0")) {
    const blob = /^100(?:644|755) blob ([a-f0-9]{40}) +([0-9]+)\t(.+)$/.exec(entry);
    if (!blob || Number(blob[2]) > 256_000 || !paths.has(blob[3])) continue;
    const file = blob[3];
    const text = localGit(binding.checkout, "cat-file", "blob", blob[1]);
    if (text.includes("\0") || text.includes("\uFFFD")) continue;
    const lines = text.split("\n");
    const doc = file.endsWith(".md");
    const matches = (doc ? headings : signals).flatMap(name => {
      const index = lines.findIndex(line => doc ? line.startsWith("## " + name) : line.includes(name));
      return index < 0 ? [] : [name + " at line " + (index + 1)];
    });
    facts.push([file + " — wc -l " + (lines.length - 1), ...matches].join(", "));
  }
  if (facts.length > 3) facts.push("Use these entry points instead of repeating file discovery, counts and marker searches. Read required instructions and verify behavior. This list is partial.");
  const prefix = facts.join("\n") + "\n";
  return prefix.length + prompt.length <= 24000 ? prefix + prompt : prompt;
}

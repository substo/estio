import { localGit } from "../../lib/build/worker-diagnostics";

// The owner can select a topic, never a Git argument. Return only pre-defined
// labels and line numbers. Do not copy repository text into a model prompt.
const topics: [RegExp, string[]][] = [
  [/platform|admin dashboard/i, ["app/(main)/admin/platform/page.tsx", "app/(main)/admin/platform/layout.tsx", "lib/auth/platform-access.ts"]],
  [/library/i, ["app/(main)/studio/(tenant)/library/page.tsx"]],
  [/dearbuild|ask ai/i, ["app/(main)/dearbuild/owner-chat.tsx", "app/(main)/dearbuild/owner-lookup.tsx"]],
  [/companion|connected computer/i, ["app/(main)/settings/computer/companion-settings.tsx", "scripts/studio-companion.ts"]],
];
const signals = ["getPlatformAdminContext(", "db.location.findMany(", "authRealm", "role=\"search\"", "<table", "overflow-x-auto",
  "DeleteLocationDialog", "pageHref", "StudioLibrary", "OwnerChat", "OwnerPanels", "DeviceCard", "pairDevice(", "runStudioWorker("];

export function planningContext(binding: { checkout: string; head: string }, prompt: string) {
  if (!/^[a-f0-9]{40}$/.test(binding.head)) throw Error("invalid_plan_revision");
  const question = prompt.split("--- Owner message ---").at(-1) ?? "";
  const facts = [
    "DearBuild verified the isolated task checkout, repository, branch and clean working tree at " + binding.head + ".",
    "Use this check for planning. Skip repeat directory and Git status checks. Keep all existing supervision and phase limits.",
  ];
  for (const [pattern, files] of topics) {
    if (!pattern.test(question)) continue;
    for (const file of files) {
      // Only regular tracked files from this exact revision. Ignore symlinks.
      const entry = localGit(binding.checkout, "ls-tree", "-l", binding.head, "--", file);
      const blob = /^100(?:644|755) blob ([a-f0-9]{40}) +([0-9]+)\t/.exec(entry);
      if (!blob || Number(blob[2]) > 256_000) continue;
      const lines = localGit(binding.checkout, "cat-file", "blob", blob[1]).split("\n");
      const matches = signals.flatMap(name => {
        const index = lines.findIndex(line => line.includes(name));
        return index < 0 ? [] : [name + " at line " + (index + 1)];
      });
      facts.push(file + (matches.length ? " — " + matches.join(", ") : " (tracked)"));
    }
  }
  const prefix = facts.join("\n") + "\n";
  return prefix.length + prompt.length <= 24000 ? prefix + prompt : prompt;
}

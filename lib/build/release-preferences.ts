// Shared project guidance. This grants no authority to deploy, spend or delete.
export const releasePreferences = [
  "Use “ship” for an approved release. Keep logs with the release keeper. Report when both sites pass verification, then confirm final acceptance.",
  "Use the live Estio and Substo sites for previews. Skip separate preview subdomains. Aim for one minute with the existing Mac and Hetzner at no extra cost.",
  "Run safe cleanup automatically after deployment. Mac disk targets trigger alerts and cleanup only. Keep server safety checks and Companion processing limits.",
];

export const releaseGuidance = "Release preferences: " + releasePreferences.join(" ");

// Avoid generic matches such as Studio video previews, release dates and shipping addresses.
export function releaseTopic(topic: string) {
  const subject = topic.trim().replace(/\s+/g, " ");
  return /^(?:\/?ship|releases?|mac disk|disk|cloud build)$/i.test(subject)
    || /\b(?:(?:re)?deploy(?:s|ed|ing|ments?)?|hetzner|release (?:keeper|queue|workflow|safety|process|timing|speed|preferences|coordination))\b/i.test(subject)
    || /\b(?:dis[ck] (?:space|pressure|cleanup|admission|targets?|keeper)|(?:live|production) previews?|preview subdomains?)\b/i.test(subject)
    || /\b(?:google cloud build|build (?:times?|speed|costs?|servers?)|ship (?:it|this|queue|command))\b/i.test(subject);
}

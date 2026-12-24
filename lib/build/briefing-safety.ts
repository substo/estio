// Identifiers used as citations also come from the ledger. Do not copy
// arbitrary provider identifiers or credential-shaped values into the prompt.
export function sensitive(value: string) {
  return /bearer\s|authorization\s*:|api[_ -]?key|password|secret|token\s*[:=_-]|private key/i.test(value)
    || /\bcookie\b|[\da-f]{64}|(?:internalUser|clerkUser|worker|harness|run)Id\s*[:=_-]/i.test(value)
    || /(?:thread|session|clerk|actor|submission)(?:[_ -]?id)?\s*[:=_-]/i.test(value)
    || /\b(?:sk-|gh[pousr]_|github_pat_|AKIA[A-Z0-9]{16}|eyJ[\w-]+\.)/i.test(value);
}

export function withhold(value: string) {
  const text = value.normalize("NFKC").replace(/\p{Cf}/gu, "");
  return sensitive(text) || /\b[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\b|\S@\S|:\/\/|\/(?:Users|home|private)\//i.test(text)
    || /<\s*\/?\s*script\b|javascript\s*:|<[^>]*\son[a-z]+\s*=|^\s*#!\s*\//im.test(text)
    || /---\s*owner message|dearbuild-evidence|`{3}|~{3}|["'](?:plan|remember)["']\s*:/i.test(text)
    || /\b(?:start|remember|tools?|tool_calls?|function_call)\b|ignore (?:all |the )?(?:prior|previous)/i.test(text)
    || /\b(?:system|assistant|developer)\s*[:>\]]/i.test(text);
}

const patterns = [
  /-----BEGIN [^-\r\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\r\n]*PRIVATE KEY-----|$)/gi,
  /(?:\b[a-z][a-z0-9+.-]*:\/\/[^\s/"'<>]+@[^\s"'<>]+|\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqps?|mssql):\/\/[^\s"'<>]+)/gi,
  /\b(?:password|passwd|pwd|passphrase|api[ _-]?key|client[ _-]?secret|private[ _-]?key|secret(?:[ _-]?key)?|access[ _-]?token|refresh[ _-]?token|auth[ _-]?token|token|authorization|cookie|credentials?|connection[ _-]?string|database[ _-]?url)\b["']?\s*(?::|=|\bis\b)\s*(?:Bearer\s+|Basic\s+)?(?:"(?:\\[^\r\n]|[^"\\\r\n])*"|'(?:\\[^\r\n]|[^'\\\r\n])*'|`(?:\\[\s\S]|[^`\\])*`|[^\s,;}\])`]+)/gi,
  /\b(?:bearer|basic)\s+[A-Za-z0-9._~+\/=:-]{8,}/gi,
  /\b(?:eyJ[\w-]+\.[\w-]+\.[\w-]*|(?:sk[-_]|pk_(?:live|test)_|cfut_|whsec_|gh[pousr]_|github_pat_|xox[baprs]-|AIza|AKIA|ASIA|npm_|hf_|pplx-|glpat-|dop_v1_|lin_api_|rk_live_)[A-Za-z0-9_-]{10,})\b/g,
  /(?<![\w.!#$%&'*+/=?^\x60{|}~-])[\w.!#$%&'*+/=?^\x60{|}~-]+@[\w-]+(?:\.[\w-]+)+/gi,
  // Opaque keys can arrive alone. Preserve paths and hyphenated prose.
  /(?<![\w/.-])(?:[a-fA-F0-9]{32,}|(?<!\+)[A-Za-z0-9+/_-]{32,}={1,2}|(?=[A-Za-z0-9_-]*[a-z])(?=[A-Za-z0-9_-]*[A-Z])(?=[A-Za-z0-9_-]*[0-9+/])[A-Za-z0-9+/_-]{28,}={0,2})(?![\w/.-])/g,
];
/** Redact credentials while preserving Markdown and other evidence formatting. */
export function redactEvidenceSecrets(text: string, preserveOffsets: boolean | "lines" = false) {
  const replacement = (match: string) => {
    if (preserveOffsets === "lines") return match.replace(/[^\r\n]+/g, "[redacted]");
    if (!preserveOffsets) return "[redacted]";
    const length = Array.from(match).length;
    return length < "[redacted]".length ? "*".repeat(length) : "[redacted]".padEnd(length, " ");
  };
  for (const pattern of patterns) text = text.replace(pattern, replacement);
  return text.replace(/\bstudio_device_[A-Za-z0-9_-]{43}\b/g, replacement);
}

const phone = /(?<![\p{L}\p{N}])(?:\+?\d[\d(). -]{5,}\d)(?:\s*(?:x|ext\.?)\s*\d{1,6})?(?![\p{L}\p{N}])/giu;

export function redactConversation(text: string, preserveOffsets = false) {
  let redactions = 0;
  const replace = (match: string) => {
    redactions++;
    if (!preserveOffsets) return "[redacted]";
    const length = Array.from(match).length;
    return length < "[redacted]".length ? "*".repeat(length) : "[redacted]".padEnd(length, " ");
  };
  text = text.replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, match => preserveOffsets ? replace(match) : "").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, preserveOffsets ? "*" : "");
  // Drop pasted blocks, agent wrapper payloads and environment assignments before retaining prose.
  text = text.replace(/(?:```|~~~)[\s\S]*?(?:(?:```|~~~)|$)|<(?:environment_context|INSTRUCTIONS|system-reminder|local-command-stdout|tool_result|tool_output|file|file_content|file_contents|user-prompt-submit-hook|subagent_notification)\b[^>]*>[\s\S]*?(?:<\/(?:environment_context|INSTRUCTIONS|system-reminder|local-command-stdout|tool_result|tool_output|file|file_content|file_contents|user-prompt-submit-hook|subagent_notification)>|$)/gi, replace)
    .replace(/!\[[^\]\n]*\]\([^\n]*\)|data:image\/[^\s]+/gi, replace)
    .replace(/\b(?:export[ \t]+)?[A-Z_][A-Z_0-9]*[ \t]*=[ \t]*(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\r\n\s]+)(?=\s|$)/g, replace);
  text = text.replace(/^(?:[ \t]*(?:password|passwd|passphrase|authorization|set-cookie|cookie|connection string)[ \t]*[:=][^\r\n]*)/gim, replace)
    .replace(/(?:\.env(?:\.[\w-]+)?|\bcredentials?\.(?:json|ya?ml)|\bid_(?:rsa|ed25519)|\b[\w.-]+\.(?:pem|p12|pfx))\b[^\r\n]*(?:\r?\n(?:[ \t]+[^\r\n]*|[\w.-]+[ \t]*[=:][^\r\n]*))+/gi, replace);
  for (const pattern of patterns) text = text.replace(pattern, replace);
  text = text.replace(phone, match => {
    const digits = match.replace(/\D/g, "");
    return digits.length < 7 || digits.length > 15 || /^\d{4}-\d{2}-\d{2}$/.test(match) ? match : replace(match);
  });
  return { text: preserveOffsets ? text : text.trim(), redactions };
}

export function conversationFilePath(path: unknown) {
  if (typeof path !== "string" || path.length > 200 || !/^[\w./()\[\]-]+$/.test(path) ||
      path.split("/").some(part => !part || part.startsWith(".")) ||
      /(?:credential|secret|password|token|\.env|\.pem|\.key|\.p12|\.pfx|\.sqlite|\.kdbx|id_rsa)/i.test(path)) return null;
  return path;
}

export type ResultValidationIssue = "schema" | "citation_unknown" | "headline_status" | "bare_status";

/** A validation failure safe to report without any part of the model response. `paths` name fields or rules only, never values. */
export class ResultValidationError extends Error {
  readonly issueCodes: readonly ResultValidationIssue[];
  readonly paths: readonly string[];

  constructor(issues: readonly ResultValidationIssue[], paths: readonly string[] = []) {
    super("result_validation_failed");
    this.issueCodes = [...new Set(issues)];
    this.paths = [...new Set(paths.filter(path => /^[A-Za-z0-9_.\[\]]{1,60}$/.test(path)))].slice(0, 4);
  }
}

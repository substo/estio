export type ResultValidationIssue = "schema" | "citation_unknown" | "headline_status" | "bare_status";

/** A validation failure safe to report without any part of the model response. */
export class ResultValidationError extends Error {
  readonly issueCodes: readonly ResultValidationIssue[];

  constructor(issues: readonly ResultValidationIssue[]) {
    super("result_validation_failed");
    this.issueCodes = [...new Set(issues)];
  }
}

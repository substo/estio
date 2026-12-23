# DearBuild 1.6d Atlas preview

Run the command from the repository root. It reads one JSON object from standard input and writes one JSON result to standard output. It runs offline in memory. All selected observations wait for manual review.

## Input

- Verify the project and repository provenance of both inputs before use. Supply the pilot identifiers `estio-pilot` and `estio-repository` in each `identity`.
- Verify the scan against the expected repository and commit independently. Supply `scan.snapshot` in the existing `scanSpec` format. Set `expectedRevision` to the full 40-character lowercase commit ID. The command checks the supplied identities and exact revision pin.
- Supply `asOf` as a UTC timestamp ending in `Z`. Source times use the same format. Fractional seconds can have one to three digits. Output times use milliseconds.
- Supply reviewed page metadata in `atlas.pages`. Each row requires a stable `id`. Include `sourcePath`, `route`, `revision`, `analyzedAt`, `sourceDigest`, `analyzedDigest` and `active` where known. Omit unknown fields or use `null`.
- Use repository-relative source paths and route templates. Paths and routes support ASCII letters, digits and `._@()[]-` in each segment. Use full lowercase SHA-256 digests of the source file bytes for both digest fields. Use `null` when the digest or its format is unknown.
- List the exact Atlas IDs to preview in `selectedSourceIds`. Include other reviewed Atlas metadata when it can reveal collisions. The comparison uses all supplied rows before it filters the output.

The command accepts up to 8 MiB of UTF-8 JSON, 500 Atlas rows, 100 selection entries, 5,000 scan files and 10,000 selected candidate matches. Each object has a fixed set of fields. Validation rejects extra keys, invalid values, unknown selections, an incorrect scope or revision, and broken scan references. The command returns a nonzero exit code and a JSON error code without input values.

## Synthetic example

```bash
node --require tsx/cjs scripts/atlas-preview.ts <<'JSON'
{
  "asOf": "2026-12-19T12:00:00Z",
  "expectedRevision": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "atlas": {
    "identity": { "projectId": "estio-pilot", "repositoryId": "estio-repository" },
    "pages": [
      {
        "id": "fixture-sample",
        "sourcePath": "app/(fixture)/samples/[id]/page.tsx",
        "route": "/samples/[sampleId]",
        "revision": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "analyzedAt": "2026-12-18T12:00:00Z",
        "sourceDigest": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        "analyzedDigest": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        "active": true
      },
      {
        "id": "fixture-absent",
        "sourcePath": "app/absent/page.tsx",
        "route": "/absent"
      }
    ]
  },
  "scan": {
    "identity": { "projectId": "estio-pilot", "repositoryId": "estio-repository" },
    "snapshot": {
      "head": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "files": [
        {
          "id": "file-fixture-sample",
          "path": "app/(fixture)/samples/[id]/page.tsx",
          "hash": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
          "imports": [],
          "uncertain": true
        }
      ]
    }
  },
  "selectedSourceIds": ["fixture-sample", "fixture-absent", "fixture-sample"]
}
JSON
```

The example selects two distinct observations. `fixture-absent` is missing and has low confidence. `fixture-sample` is unchanged and has medium confidence because the scan reports uncertain imports. Its source age is `86400000` milliseconds. Both have `reviewStatus` set to `pending`.

## Read the result

- The stable source key contains the project, repository and original Atlas ID. The preview sorts observations and their candidates. Reversing the input arrays gives the same result. Repeated selections count once.
- Identity classifications follow the [Atlas comparison](atlas-comparison.md). Conflicting digests under one source ID also produce an ambiguous result. `unmatchedScanPages` counts additions relative to all supplied Atlas rows.
- High confidence requires one unchanged match, current Atlas evidence, a matching scan hash and no direct import uncertainty. Medium confidence uses the same freshness and hash evidence for an unchanged match with uncertain imports or a possible move. Other observations have low confidence.
- Read `pendingReviewReasons` with the match and freshness evidence. Age is the elapsed time as of the requested date. Freshness follows revision, digest, source time and activity evidence. Runtime dependencies remain unknown. The scan flag describes direct import uncertainty on each candidate.

## Local checks

```bash
node --require tsx/cjs --test lib/build/atlas-inventory.test.ts lib/build/atlas-preview.test.ts
./node_modules/.bin/tsc --noEmit --strict --skipLibCheck --esModuleInterop --module esnext --moduleResolution bundler --target ES2017 --types node lib/build/atlas-inventory.test.ts lib/build/atlas-preview.test.ts scripts/atlas-preview.ts
```

These checks use synthetic metadata and supplied scan records. The preview trusts the provenance checks performed by the caller. The separate [owner review](../2026-12-23-dearbuild/atlas-observations.md) checks an operator-pinned package and accepts one historical observation at a time. The preview command still saves nothing.

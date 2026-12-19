# Offline Atlas inventory comparison

`compareAtlasInventory` takes reviewed Atlas page metadata, a validated Build scanner snapshot and an explicit UTC comparison time. The caller verifies the same project and repository bindings for both snapshots. Supply canonical IDs without credentials and use the exact same IDs on both inputs. The function checks equality before matching.

Each observation keeps the Atlas ID, its source time (`analyzedAt`) and a stable key scoped to the project and repository. Identical projected evidence with the same ID collapses to one observation. Conflicting evidence with that ID produces one ambiguous observation. The same snapshots and comparison time produce the same report regardless of input order.

| Result | Meaning |
|---|---|
| Unchanged | One Atlas page and one scanned page agree on the source path and route shape. |
| Possible move | A route shape has one match at a different source path. Review the match. |
| Ambiguous | An ID has conflicting metadata, a page has several candidates, or Atlas pages share a candidate. Review the matches together. |
| Missing | Neither the historical path nor the route shape appears in the supplied scan. |
| Addition | No supplied Atlas page matches this scanned page by path or route. |
| Unknown | Historical path or route evidence is missing, invalid or disagrees with the scan. Any candidates remain visible. |

Build uses `pageRoute` for current page paths. Matching keeps route case, ignores one trailing slash and compares dynamic segment types without their parameter names. It follows `pageRoute`'s optional catch-all convention. Missing pages and additions describe the supplied snapshots. A move that changes both its path and route requires other evidence.

Freshness is separate from identity. A different revision, changed Atlas analysis digest or inactive Atlas record indicates stale evidence. Missing or invalid provenance gives an explicit issue. The report retains valid source timestamps and gives age only when the time is at or before the comparison. The scanner flag identifies files with uncertain imports. Runtime dependencies remain unknown. The comparison only reads its inputs and returns page identity and provenance metadata for review.

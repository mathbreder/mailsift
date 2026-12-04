# Local security reference catalogs

Versioned JSON data files used as reference lists by the security analysis
(brand domains, link shorteners, dangerous attachment extensions and
bilingual social-engineering phrases). They live at the repository root, not
under `src/`, so the Standard and Integrated builds never embed them by
accident.

## Automatic network updates are not implemented

Nothing in this repository fetches these catalogs from vendors or upstream
sources. There is no update script and no background job. Every change is a
manual edit made by a maintainer, reviewed as a normal commit. The scanner
never performs network access to refresh reference data, and updating a
catalog is kept separate from scanning.

## Files and status

| File | Catalog | Entries | Verified |
| --- | --- | --- | --- |
| `brands.json` | `brands` | 19 | 0 |
| `shorteners.json` | `shorteners` | 8 | 0 |
| `extensions.json` | `extensions` | 9 | 0 |
| `bilingual-patterns.json` | `bilingual-patterns` | 4 | 0 |

All current entries are `unverified-seed`. They were copied from the
hard-coded data in `src/domain/security-signal-detector.ts`, not from an
external source. Their `source` field points to that file. Their `license` is
`MIT` because the repository that contains them is MIT-licensed; that is not a
verification of any third-party license.

Not created yet: catalogs for authorized senders, authorized link services,
and Unicode data (UTS #39 confusables). The repository contains no seed data
for them. Candidate sources exist but were not used, because they are not
verified catalog entries: the threat-intel service hosts in
`src/infrastructure/threat-intel/` and the `xn--` punycode prefix in the
domain checks.

## File format

Each file has this envelope:

```json
{
  "schemaVersion": 1,
  "catalog": "brands",
  "version": "1.0.0",
  "generatedFrom": "repo-seed",
  "entries": []
}
```

- `schemaVersion`: must be `1`. Bumped only when the schema in
  `src/domain/catalogs/catalog-schema.ts` changes incompatibly.
- `catalog`: one of `brands`, `shorteners`, `extensions`,
  `bilingual-patterns`.
- `version`: semantic version of the catalog's data. Bump the patch number for
  corrections, the minor number when entries are added, and the major number
  when entries are removed or change meaning.
- `generatedFrom`: `repo-seed` (copied from repository code) or `manual`
  (entered from a verified upstream source).
- `entries`: must be non-empty. Unknown keys are rejected.

Every entry carries provenance:

| Field | Rule |
| --- | --- |
| `id` | Unique in the file. Lowercase letters, digits, `.`, `_`, `-`. |
| `source` | Non-empty. A repository file path (seeds) or the URL you actually read. |
| `license` | Non-empty license of the source data. |
| `status` | `verified` or `unverified-seed`. Nothing else. |
| `verifiedAt` | `null` for `unverified-seed`. For `verified`, a real calendar date `YYYY-MM-DD` on which you checked the entry. |

Payload fields by catalog:

- `brands`: `keyword` (lowercase alphanumeric), `realDomains` (non-empty list of
  lowercase hostnames).
- `shorteners`: `domain` (lowercase hostname).
- `extensions`: `extension` (dot-prefixed, for example `.exe`).
- `bilingual-patterns`: `code`, `label`, `languages` (`en`, `pt-BR`), `pattern`
  (a regex source string), `flags` (only `i`, `m`, `s`, `u`), `weight`
  (integer 1–100). The pattern must compile with its flags.

## Manual update procedure

1. Pick the entries to change and read the upstream source yourself. Record the
   exact URL, the license stated by that source, and today's date.
2. Edit the entry. Set `source` to the URL, `license` to the source's license,
   `status` to `verified`, and `verifiedAt` to the date you checked it. Do not
   set `verified` for anything you did not check.
3. Bump `version` in the file (see the rules above). Set `generatedFrom` to
   `manual` if the file now contains manually verified entries.
4. Run `pnpm test`. `tests/domain/catalogs/` validates every file and checks
   that the detector data still matches the seeds.
5. Commit the change with the source and date in the commit message.

Do not add an entry if you have no source for it. Do not rewrite `source` or
`verifiedAt` on seed entries unless you actually verified them.

## Loading rules

Code reads these files only through `loadCatalog(name, json)` in
`src/domain/catalogs/loader.ts`. It validates the document, rejects a file whose
`catalog` field does not match the requested name, and returns a deep-frozen
copy. Reading the JSON from disk is the caller's job; the domain code never
touches the filesystem.

## Limitations

- The detectors still use their own hard-coded data. The catalogs are not yet
  wired into the scanner, so detection output does not change. The parity test
  keeps the seed data equal to the detector constants until the scanner
  switches to the loader.
- `bilingual-patterns` only covers the content patterns in
  `security-signal-detector.ts`. The prompt-injection patterns in
  `prompt-injection-detector.ts` are not catalogued.
- Brand and shortener lists are not complete. A catalog entry does not prove a
  domain is safe or malicious.

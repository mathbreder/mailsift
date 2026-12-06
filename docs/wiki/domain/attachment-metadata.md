# Attachment Metadata

> Metadata-only rules for dangerous attachment names, double extensions, extension and type mismatches, macro-capable formats, bidi controls, password markers in names, and the named signals derived from them.

**Files:** `src/domain/attachments/attachment-metadata.ts` (rules and `assessAttachmentMetadata`), `src/domain/attachments/attachment-filename.ts` (name parsing and display form), `src/domain/attachments/attachment-lists.ts` (closed lists), `src/domain/attachments/attachment-signals.ts` (named signals and counts), `src/domain/attachments/index.ts` (public exports)

---

## Principles

1. **Metadata only.** Every function takes the file name and the declared `contentType`, already extracted by the MIME layer (`src/domain/mime/mime-entries.ts`). No function receives or reads attachment bytes, and none hashes, decodes, or fetches anything.
2. **Presence is not malice.** A finding describes the name or the declared metadata. It never states that a file is malicious.
3. **Declared is not confirmed.** A format that can carry macros is reported as `possible`. Whether a macro is actually present cannot be verified from metadata, so the module has no value that means "macro confirmed".
4. **Unknown is not negative.** Missing, malformed, oversized, or generic input yields `unknown` for the affected rules. It never yields `not_detected`.
5. **Analysis uses the complete name.** Truncation is only for display, and it is derived from the complete name after analysis.

## Result values

Every rule returns one `Finding`:

| Value | Meaning |
|-------|---------|
| `detected` | Verifiable from the name or the declared type alone. High confidence in the metadata fact. |
| `possible` | Depends on declared metadata or on capability, not on content. |
| `not_detected` | The complete name was analyzed and the rule does not apply. |
| `unknown` | The name or type was missing, malformed, over the length limit, or generic. |

`assessAttachmentMetadata({ filename, contentType })` runs all rules and returns one object with `nameStatus` (`analyzed`, `missing`, or `too_long`), `finalExtension`, one `Finding` per rule, `bidiControlCodePoints`, and `displayFilename`.

## Rules

### 1. Dangerous final extension

`detectDangerousExtension(name)` returns `detected` when the final extension, compared case-insensitively, is in `DANGEROUS_FINAL_EXTENSIONS`. Trailing spaces and dots are ignored, as Windows ignores them when opening a file, so `relatorio.exe.` and `relatorio.exe ` are detected.

### 2. Double extension

`detectDoubleExtension(name)` returns `detected` when a dangerous final extension is preceded by another extension, as in `relatorio.pdf.exe`. Spaces and dots between the two are padding: `relatorio.pdf   .exe`, `relatorio.pdf. .exe`, and `relatorio.pdf. exe` all match. An earlier extension must be a short token (at most 15 characters) with no inner whitespace and at least one letter, so `relatorio.pdf x.exe` and `versao.1.0.exe` do not match as double extensions.

`detectDangerousInnerExtension(name)` returns `possible` for the reverse pattern, a dangerous extension followed by a harmless final one (`fatura.exe.pdf`). It is only a possibility, because many safe names have dots in them.

### 3. Extension against declared type

`detectExtensionContentTypeMismatch(name, contentType)`:

- `unknown` when the name or the declared type is missing or malformed, when the declared type is generic (`application/octet-stream`, `binary/octet-stream`, and similar), or when the final extension has no entry in `EXPECTED_CONTENT_TYPES`.
- `not_detected` when the declared type is in the accepted list for the extension. Type parameters and case are ignored.
- `detected` when the declared type is an executable type (`EXECUTABLE_CONTENT_TYPES`), for example a `.pdf` name declared as `application/x-msdownload`.
- `possible` for any other disagreement, for example a `.zip` declared as `application/pdf`.

### 4. Macro-capable format

`detectMacroCapability(name)` returns `possible` for a format that can carry macros (`.docm`, `.xlsm`, `.pptm`, and the legacy binary Office formats listed in `MACRO_CAPABLE_EXTENSIONS`). It never returns `detected`. A declared macro-enabled content type does not change this, because the declaration is still metadata.

### 5. Bidi controls

`detectBidiControls(name)` returns `detected` when the complete name contains any of U+202A to U+202E or U+2066 to U+2069. `listBidiControlCodePoints(name)` reports the distinct code points in order of first appearance, as `U+XXXX`. Left-to-right and right-to-left marks (U+200E, U+200F) are out of scope.

### 6. Password marker in the name

`detectPasswordProtectedName(name)` splits the complete name into tokens on every character that is not a letter or a digit, lowercases them, and returns `possible` when one token is in `PASSWORD_PROTECTED_NAME_TOKENS` (`senha`, `senhas`, `password`, `passwd`, `pwd`, `protegido`, `protegida`, `protected`, `criptografado`, `criptografada`, `encrypted`, and their plurals). Whole tokens only: `passwordless.pdf` and `protegidos-2026.pdf` are not reported. The rule never returns `detected`, because the password is not checked and the file is not opened.

## Signals

`attachmentSignalsFor({ filename, contentType })` turns the findings of one file part into named signals. Each signal has a stable `id`, a `severity`, and a `weight`. All of them are defined in `ATTACHMENT_SIGNAL_DEFINITIONS`, with one named constant per signal. Signals carry no file name.

| Signal id (`attachment.metadata.*`) | Source | Severity | Weight |
|-------------------------------------|--------|----------|--------|
| `dangerous_final_extension` | `dangerousExtension` detected, not covered by the legacy rule | high | 30 |
| `double_extension` | `doubleExtension` detected, not covered by the legacy rule | medium | 15 |
| `hidden_dangerous_extension` | `dangerousInnerExtension` possible | low | 5 |
| `bidi_control` | `bidiControls` detected | medium | 15 |
| `executable_content_type_mismatch` | `contentTypeMismatch` detected | high | 30 |
| `content_type_mismatch` | `contentTypeMismatch` possible | low | 5 |
| `password_protected_name` | `passwordProtectedName` possible | low | 5 |
| `macro_capable` | `macroCapable` possible | low | 5 |

`countAttachmentSignals(inputs)` aggregates one message: it returns one entry per signal id with the number of attachments that raised it, in catalog order, and omits signals with no attachment. Every weight is a positive integer, so attachment signals can only raise risk.

### Overlap with `attachment.dangerous_extension`

The legacy rule in `src/domain/security-signal-detector.ts` fires when the raw text after the last dot, lowercased and untrimmed, is in `DANGEROUS_EXTENSIONS` (9 entries). The two dangerous-final and double-extension signals above fire only when that legacy check does not fire, so a name is never counted twice:

- `fatura.pdf.exe`, `RELATORIO.EXE`, `relatorio.docx .scr`, `relatorio.pdf   .exe`: the legacy rule fires, and no new signal is emitted.
- `relatorio.exe `, `relatorio.pdf.exe.`: the legacy rule misses the trailing padding, so the new signals fire.
- `relatorio.pif`: `.pif` is in the new list but not in the legacy list, so the new signal fires.

The legacy rule is not changed. The overlap check imports its `DANGEROUS_EXTENSIONS` and `lastExtension`, so it follows that list when the list changes. The legacy rule is `critical` and weighs 30. The `high` severity of the new dangerous-final signal is the value required by the issue, and it is not a request to change the legacy severity.

## Name handling and limits

- **Length limit:** `MAX_ATTACHMENT_FILENAME_LENGTH` is 1024 UTF-16 code units. A longer name gets `nameStatus: 'too_long'` and every name-based rule returns `unknown`. The limit is defensive and it never produces a negative result.
- **Missing names:** `undefined`, `null`, non-strings, empty names, and names that contain only whitespace and dots are `missing`. Every name-based rule returns `unknown`.
- **No throw:** every function accepts arbitrary input and returns a `Finding` or an assessment object.
- **Display form:** `displayFilename(name, maxLength = 80)` removes control and bidi characters, trims, and truncates to `maxLength` code points with a trailing `…`. The truncated value is only for the user interface. The rules never read it, and it never appears in a log or in an error message.

## Lists

These lists are a product decision. Changing them changes which names are reported. Confirm any change with the product owner before merging.

**`DANGEROUS_FINAL_EXTENSIONS`** (23 entries): `.exe`, `.com`, `.scr`, `.pif`, `.cpl`, `.bat`, `.cmd`, `.msi`, `.msp`, `.msc`, `.ps1`, `.psm1`, `.vbs`, `.vbe`, `.js`, `.jse`, `.wsf`, `.wsh`, `.hta`, `.jar`, `.lnk`, `.reg`, `.inf`.

**`MACRO_CAPABLE_EXTENSIONS`** (19 entries): `.docm`, `.dotm`, `.xlsm`, `.xltm`, `.xlam`, `.xlsb`, `.pptm`, `.potm`, `.ppam`, `.ppsm`, `.sldm`, `.doc`, `.dot`, `.xls`, `.xlt`, `.xla`, `.ppt`, `.pot`, `.pps`, `.ppa`.

**`EXPECTED_CONTENT_TYPES`** covers 22 extensions: documents, images, archives, Office formats (macro-enabled ones accept only their macro-enabled type), and a few executables and scripts (`.exe`, `.js`, `.vbs`, `.bat`, `.jar`). Extensions not in this map are `unknown` for the mismatch rule.

**`EXECUTABLE_CONTENT_TYPES`** names the declared types that make a mismatch `detected`. **`GENERIC_CONTENT_TYPES`** names the declared types that always yield `unknown`. **`PASSWORD_PROTECTED_NAME_TOKENS`** names the tokens that mark a password in a file name.

## Limitations

- **No content inspection.** A macro-capable file is not known to contain a macro. A ZIP is not opened, so nested executables inside it are not seen. Password protection, encryption, and embedded objects are not detected.
- **Declared metadata can be forged.** A sender chooses the file name and the declared type. A mismatch is a signal to review, not proof.
- **Unicode lookalikes are not normalized.** Fullwidth or other look-alike characters in place of ASCII dots or letters do not match the ASCII-only lists.
- **Heuristic double extensions.** `app.v2.exe` is reported as a double extension because `v2` is a plausible earlier extension. Versions made only of digits are not reported.
- **Lists are partial.** Only extensions in the lists are checked for mismatch, and only those lists are dangerous.
- **Password is only a name hint.** A name such as `fatura-senha.pdf` is reported as `possible`. Real encryption is not detected, and a file with a password marker may not be protected.
- **Not wired into the pipeline.** Nothing in the classification flow calls this module or its signals yet. Wiring them into the registry, scoring, and the pipeline is a separate change. See Migration.

## Migration from `attachment.dangerous_extension`

The current rule is implemented in `src/domain/security-signal-detector.ts` (`DANGEROUS_EXTENSIONS`, `hasDoubleExtension`, `lastExtension`) and is registered as `attachment.dangerous_extension` with legacy signal code `dangerous_attachment`. This module does not change that rule, the registry, or the legacy adapter.

Differences the future wiring must account for:

- **Wider list.** The legacy list has 9 entries (`.exe`, `.scr`, `.js`, `.vbs`, `.bat`, `.cmd`, `.jar`, `.ps1`, `.msi`). The new list adds 14 more, including `.com`, `.pif`, `.lnk`, `.hta`, `.reg`, and `.inf`. Names with these extensions will fire the legacy rule once it reads from the new module.
- **Trailing padding.** Names such as `relatorio.exe.` or `relatorio.exe ` are missed by the legacy rule because it reads the raw suffix after the last dot. The new rule detects them.
- **Spaced separators.** `relatorio. exe` is missed by the legacy rule and detected by the new one.
- **Superset of firing.** For every name the legacy rule fires on, the new `dangerousExtension` or `doubleExtension` also fires. The legacy rule cannot fire where the new one does not, given the same list.
- **Reversed names.** `fatura.exe.pdf` is not flagged by the legacy rule. The new module reports it as `dangerousInnerExtension` with `possible`, which the legacy rule does not produce.
- **New categories have no registry entry.** Mismatch, macro-capable, and bidi findings have no rule id in `rule-registry.ts`. Adding them needs a new registry version and calibration entries, in a separate change.

Planned mapping, for the change that wires this module in: `attachment.dangerous_extension` fires when `dangerousExtension` or `doubleExtension` is `detected`. The other findings must not be folded into that rule, because `possible` and `detected` must stay separate in the evidence output.

Until that change lands, the legacy rule keeps its behavior and nothing in the app reads this module.

The signal catalog above is the input for that change. Before wiring, decide how the evidence layer should treat a name that both the legacy rule and a new signal would see. The catalog already excludes the overlap, so the wiring only needs to register the new ids in `rule-registry.ts` with calibration entries.

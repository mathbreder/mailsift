# MS-30: messages.list folder id arguments (mailsift issue #32)

Scope: code and type inspection only. No live Thunderbird was available, so nothing here is reproduced in a running browser.

## What was read

- `src/types/thunderbird.d.ts`: `Messages.list(folderId: string)`, `continueList(messageListId: string)`, `MailFolder.id?: string`, `MailMessageListPart.id: string | null`.
- `src/infrastructure/scheduling/auto-analysis-discovery.ts` and `mail-folder-discovery.ts`.
- `src/infrastructure/thunderbird/thunderbird-message-action-service.ts` (`messages.move` with `junkFolder.id`).
- Grep of `src/` for `messages.list`, `continueList`, `messages.move`, `messages.query`, `accounts.list`.
- Git history: commit `89fd2bd` (on `main`, ancestor of this branch) changed `messages.list(folder)` to `messages.list(folder.id)`. Its message says `messages.list` and `messages.move` take a MailFolderId, not a MailFolder.

## Call sites

| Call | Folder argument | Status |
|---|---|---|
| `messages.list(folder.id)` in `auto-analysis-discovery.ts` | `folder.id` from `accounts.list(true)` tree | Only `messages.list` call in `src/`. Could pass `undefined` or a non-string truthy value before this change. |
| `messages.continueList(page.id)` | Continuation token, not a folder id | Checked for `null` only (see below). |
| `messages.move([id], junkFolder.id)` | `junkFolder.id` | Already guarded by `!junkFolder.id`. |
| `messages.query`, `get`, `getFull`, `update` | Message ids, not folder ids | Out of scope. |

## Could a bad argument reach messages.list?

Before this change, the guard was `if (!folder.id) throw`. It rejected `undefined` and `''` but let through any truthy non-string value (object, array, number). The `id?: string` type is compile-time only; `folder.id` comes from the runtime `accounts.list` result. The historical object-argument shape (pre-`89fd2bd`) is already gone from HEAD.

## What changed

- `src/infrastructure/scheduling/mail-folder-discovery.ts`: added `validateMailFolderId` (accepts only non-empty strings, logs only the received type) and `listFolderMessagePage` (validates, then calls `messages.list`; a rejection becomes a failure Result).
- `src/infrastructure/scheduling/auto-analysis-discovery.ts`: uses `listFolderMessagePage`. A failure is rethrown into the existing per-folder `catch`, so logging and the scan loop are unchanged.
- `tests/infrastructure/scheduling/messages-list-args.test.ts` (new): 9 tests. A `messages.list` mock is added inside the test file, not in the shared stub. Valid string ids pass through unchanged. `undefined`, objects, `null`, arrays, numbers and `''` are rejected before the call. The log does not contain the rejected value. A `messages.list` rejection becomes a Result.

Valid string ids behave as before: same argument, same single call.

## Not verified

- Live Thunderbird behavior and versions. The repo has no Thunderbird API source or docs. The MailFolderId contract rests on the `89fd2bd` commit message and the repo's own type declarations. No Context7 lookup was available in this session.
- Whether issue #32's "Incorrect argument types" came from a non-string id in a real profile, or from the pre-`89fd2bd` object argument. Neither was reproduced.
- `continueList(page.id)` is only checked for `null`. If Thunderbird omitted `id` (undefined), the call would receive undefined. The type says `string | null`, and this was left unchanged because it is not a folder id.
- Only the first `messages.list` page and the helper path are covered by tests. The full `discoverPendingEmails` flow was not exercised.

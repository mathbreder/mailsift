# HiddenHtmlEvidence

`extractHiddenHtmlEvidence(html)` in `src/infrastructure/html/inert-html.ts` (issue #86, finding PI-09).

It reads the inert parse5 tree (no DOM, no scripts, no resource loading, no network) and returns structured evidence of text a reader does not see:

```
{ source: 'hidden-html', commentCount, hiddenElementCount, hiddenTextLength, reasons, coverage }
```

## What counts

- Real HTML comments (`commentCount`).
- Outermost hidden elements, by reason: `display-none`, `visibility-hidden`, `hidden-attribute`, `aria-hidden` (`"true"`), `same-color` (inline `color` equal to inline `background`/`background-color`), `zero-size` (`font-size` zero, or `width` and `height` both zero).
- `style` is parsed declaration by declaration, so other properties, case, spacing and `!important` do not matter.
- Hidden descendants of a hidden element are not counted again.

## Privacy and bounds

- The evidence holds counts and a character length only. No email text, no comment text, no attribute values.
- Each count stops at `MAX_HIDDEN_HTML_ITEMS` (500). The input is parsed up to `MAX_HTML_INPUT_LENGTH`.
- `coverage` is `partial` when the input was truncated or a cap was hit. A zero with `partial` coverage is not a claim that nothing is hidden.
- Only inline `style` and attributes are evaluated. `<style>` rules and classes are not.

## What it does not do

- It does not change the text sent to the AI (`htmlToVisibleText` is untouched).
- It is not consumed by `PromptInjectionDetector`: no weight, threshold or blocking policy changed, so scores and blocked messages are identical to before.
- The three textual markup patterns (comment, `display:none` div and span) stay as they are. Turning this evidence into score or blocking requires a score change that is pending approval, and any action under blocking stays subject to #77.

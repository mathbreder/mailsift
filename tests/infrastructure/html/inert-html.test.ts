import { describe, expect, it } from 'vitest';
import { denyNetwork } from '../../support/deny-network';
import {
  MAX_HTML_INPUT_LENGTH,
  MAX_HTML_ITEMS,
  detectPasswordFields,
  extractAnchors,
  extractFormActions,
  htmlToVisibleText,
} from '../../../src/infrastructure/html/inert-html';

denyNetwork();

describe('extractAnchors', () => {
  it('reads href and visible text from anchors with nested tags', () => {
    const html =
      '<a href="https://example.com/a"><span>Read <em>the</em></span> <strong>docs</strong></a>';

    const result = extractAnchors(html);

    expect(result.truncated).toBe(false);
    expect(result.anchors).toEqual([{ text: 'Read the docs', href: 'https://example.com/a' }]);
  });

  it('decodes entities in attribute values and text through the parser', () => {
    const html = '<a href="https://example.com/?a=1&amp;b=2&#x2F;x">Tom &amp; Jerry &lt;3</a>';

    const result = extractAnchors(html);

    expect(result.anchors).toEqual([
      { text: 'Tom & Jerry <3', href: 'https://example.com/?a=1&b=2/x' },
    ]);
  });

  it('keeps malformed unclosed anchors and closes an anchor when another starts', () => {
    const unclosed = extractAnchors('<a href="https://example.net/unclosed">Open <b>bold');
    expect(unclosed.anchors).toHaveLength(1);
    expect(unclosed.anchors[0].href).toBe('https://example.net/unclosed');
    expect(unclosed.anchors[0].text).toBe('Open bold');

    const sibling = extractAnchors(
      "<a href='https://example.org/x'>one<a href=\"https://example.org/y\">two</a>"
    );
    expect(sibling.anchors).toEqual([
      { text: 'one', href: 'https://example.org/x' },
      { text: 'two', href: 'https://example.org/y' },
    ]);
  });

  it('ignores anchors without a non-empty href', () => {
    const html = '<a name="top">top</a><a href="   ">blank</a><a href="https://example.com/ok">ok</a>';

    const result = extractAnchors(html);

    expect(result.anchors).toEqual([{ text: 'ok', href: 'https://example.com/ok' }]);
  });

  it('includes anchors inside template content', () => {
    const result = extractAnchors('<template><a href="https://example.com/t">tpl</a></template>');

    expect(result.anchors).toEqual([{ text: 'tpl', href: 'https://example.com/t' }]);
  });

  it('does not treat anchor-looking text inside script as markup', () => {
    const html = `<script>var s = "<a href='https://example.com/evil'>x</a>";</script>`;

    expect(extractAnchors(html).anchors).toEqual([]);
  });

  it('stops at the anchor cap and reports truncation', () => {
    const html = Array.from(
      { length: MAX_HTML_ITEMS + 5 },
      (_, i) => `<a href="https://example.com/${i}">${i}</a>`
    ).join('');

    const result = extractAnchors(html);

    expect(result.anchors).toHaveLength(MAX_HTML_ITEMS);
    expect(result.truncated).toBe(true);
  });
});

describe('extractFormActions', () => {
  it('extracts form actions and formaction attributes, trimmed and non-empty only', () => {
    const html = [
      '<form action="  https://example.com/submit  "><input name="q"></form>',
      '<form><input name="no-action"></form>',
      '<form action=""></form>',
      '<button formaction="https://example.net/x">go</button>',
      '<input type="submit" formaction="">',
    ].join('');

    const result = extractFormActions(html);

    expect(result.truncated).toBe(false);
    expect(result.actions).toEqual(['https://example.com/submit', 'https://example.net/x']);
  });

  it('decodes entities in action values', () => {
    const result = extractFormActions('<form action="https://example.com/a?x=1&amp;y=2"></form>');

    expect(result.actions).toEqual(['https://example.com/a?x=1&y=2']);
  });
});

describe('detectPasswordFields', () => {
  it('detects password inputs with case-insensitive type matching', () => {
    const html =
      '<form action="https://example.com/login"><input type="PASSWORD" name="p">' +
      '<input type=" password "><input type="text" name="user"></form>';

    const result = detectPasswordFields(html);

    expect(result).toEqual({ hasPasswordField: true, count: 2, truncated: false });
  });

  it('reports no password field when there is none', () => {
    const result = detectPasswordFields('<input type="text"><input type="email">');

    expect(result).toEqual({ hasPasswordField: false, count: 0, truncated: false });
  });
});

describe('htmlToVisibleText', () => {
  it('drops script, style and template content and keeps visible text', () => {
    const html =
      '<p>Visible</p><script>alert("hidden")</script><style>.x { color: red }</style>' +
      '<template>tpl text</template><p>Also visible</p>';

    const result = htmlToVisibleText(html);

    expect(result.truncated).toBe(false);
    expect(result.text).toBe('Visible\n\nAlso visible');
  });

  it('excludes comments and document title text', () => {
    const html = '<html><head><title>Subject line</title></head><body><!-- secret --><p>Body</p></body></html>';

    expect(htmlToVisibleText(html).text).toBe('Body');
  });

  it('decodes entities through the parser', () => {
    const html = '<div>a &amp; b &#x2F; c &lt;d&gt; &quot;e&quot; &#39;f&#39; &nbsp;g</div>';

    expect(htmlToVisibleText(html).text).toBe('a & b / c <d> "e" \'f\' g');
  });

  it('renders list items and line breaks', () => {
    const html = '<p>Intro</p><ul><li>One</li><li>Two</li></ul>Line<br>break';

    expect(htmlToVisibleText(html).text).toBe('Intro\n\n- One\n- Two\nLine\nbreak');
  });

  it('handles malformed markup without throwing', () => {
    const html = '<div><span>unclosed <b>bold <p>para <table><td>cell';

    const text = htmlToVisibleText(html).text;

    expect(text).toContain('unclosed');
    expect(text).toContain('bold');
    expect(text).toContain('cell');
  });

  it('handles deeply nested markup without exhausting the stack', () => {
    const depth = 15_000;
    const html = '<div>'.repeat(depth) + 'deep' + '</div>'.repeat(depth);

    const result = htmlToVisibleText(html);

    expect(result.truncated).toBe(false);
    expect(result.text).toBe('deep');
  });

  it('truncates input over the bound and flags it', () => {
    const html =
      '<a href="https://example.com/in">in</a>' +
      'x'.repeat(MAX_HTML_INPUT_LENGTH) +
      '<a href="https://example.com/out">out</a>';

    const text = htmlToVisibleText(html);
    const anchors = extractAnchors(html);
    const forms = extractFormActions(html);
    const passwords = detectPasswordFields(html);

    expect(text.truncated).toBe(true);
    expect(text.text).not.toContain('out');
    expect(anchors.truncated).toBe(true);
    expect(anchors.anchors.map((a) => a.href)).toEqual(['https://example.com/in']);
    expect(forms.truncated).toBe(true);
    expect(passwords.truncated).toBe(true);
  });

  it('does not flag input exactly at the bound', () => {
    const result = htmlToVisibleText('a'.repeat(MAX_HTML_INPUT_LENGTH));

    expect(result.truncated).toBe(false);
  });
});

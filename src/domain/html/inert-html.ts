import { parse } from 'parse5';
import type { DefaultTreeAdapterTypes } from 'parse5';

/**
 * Inert HTML inspection.
 *
 * The HTML is parsed into a tree by parse5 (pure JS, no DOM, no script
 * execution, no resource loading). Nothing here renders, follows or fetches
 * anything: only strings are read from the tree. `scriptingEnabled` is off so
 * that `<noscript>` content is parsed as markup and inspected like the rest.
 */

/** Maximum number of HTML characters parsed. Larger input is truncated and flagged. */
export const MAX_HTML_INPUT_LENGTH = 200_000;

/** Maximum number of anchors or form actions returned per call. */
export const MAX_HTML_ITEMS = 500;

/** An anchor with an `href`: its normalized visible text and its raw href. */
export interface HtmlAnchor {
  readonly text: string;
  readonly href: string;
}

export interface AnchorExtraction {
  readonly anchors: HtmlAnchor[];
  /** True when the input exceeded MAX_HTML_INPUT_LENGTH or the anchor count was capped. */
  readonly truncated: boolean;
}

export interface FormActionExtraction {
  readonly actions: string[];
  /** True when the input exceeded MAX_HTML_INPUT_LENGTH or the action count was capped. */
  readonly truncated: boolean;
}

export interface PasswordFieldDetection {
  readonly hasPasswordField: boolean;
  readonly count: number;
  /** True when the input exceeded MAX_HTML_INPUT_LENGTH. */
  readonly truncated: boolean;
}

export interface VisibleTextExtraction {
  readonly text: string;
  /** True when the input exceeded MAX_HTML_INPUT_LENGTH. */
  readonly truncated: boolean;
}

type Node = DefaultTreeAdapterTypes.Node;
type Element = DefaultTreeAdapterTypes.Element;
type TextNode = DefaultTreeAdapterTypes.TextNode;
type Template = DefaultTreeAdapterTypes.Template;

/** Elements whose content is never part of the visible text. */
const NON_RENDERED_TAGS: ReadonlySet<string> = new Set(['script', 'style', 'template', 'title']);

/** Block elements that start and end a line in the visible text. */
const BLOCK_TAGS: ReadonlySet<string> = new Set([
  'p',
  'div',
  'tr',
  'table',
  'ul',
  'ol',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'blockquote',
  'section',
  'article',
  'header',
  'footer',
]);

/** Void elements that only break a line (no closing tag to break again). */
const LINE_BREAK_TAGS: ReadonlySet<string> = new Set(['br', 'hr']);

type WalkPhase = 'open' | 'close';

interface WalkFrame {
  readonly node: Node;
  readonly phase: WalkPhase;
}

/**
 * Iterative depth-first walk. `visit` gets `'open'` before a node's children
 * and `'close'` after them; returning `false` on `'open'` skips the children
 * (and the matching `'close'`). Iteration keeps deeply nested input from
 * exhausting the call stack.
 */
function walk(root: Node, visit: (node: Node, phase: WalkPhase) => boolean | void): void {
  const stack: WalkFrame[] = [{ node: root, phase: 'open' }];

  for (let frame = stack.pop(); frame !== undefined; frame = stack.pop()) {
    if (frame.phase === 'close') {
      visit(frame.node, 'close');
      continue;
    }

    if (visit(frame.node, 'open') === false) {
      continue;
    }

    stack.push({ node: frame.node, phase: 'close' });
    const children = childrenOf(frame.node);
    for (let i = children.length - 1; i >= 0; i -= 1) {
      stack.push({ node: children[i], phase: 'open' });
    }
  }
}

function childrenOf(node: Node): readonly Node[] {
  if (isTemplate(node)) {
    return node.content.childNodes;
  }
  return 'childNodes' in node ? node.childNodes : [];
}

function isElement(node: Node): node is Element {
  return 'tagName' in node;
}

function isTemplate(node: Node): node is Template {
  return isElement(node) && node.tagName === 'template';
}

function isText(node: Node): node is TextNode {
  return node.nodeName === '#text';
}

function attributeValue(element: Element, name: string): string | undefined {
  return element.attrs.find((attr) => attr.name === name)?.value;
}

function parseBounded(html: string): { document: DefaultTreeAdapterTypes.Document; truncated: boolean } {
  const truncated = html.length > MAX_HTML_INPUT_LENGTH;
  const input = truncated ? html.slice(0, MAX_HTML_INPUT_LENGTH) : html;
  return {
    document: parse(input, { scriptingEnabled: false }),
    truncated,
  };
}

/**
 * Renders the visible text under `root`: text nodes in document order, with
 * line breaks at block boundaries, `- ` before list items, a space between
 * table cells, and `NON_RENDERED_TAGS` subtrees dropped. Whitespace is not
 * normalized here; callers do that.
 */
function renderText(root: Node): string {
  const parts: string[] = [];

  walk(root, (node, phase) => {
    if (phase === 'close') {
      if (isElement(node) && BLOCK_TAGS.has(node.tagName)) {
        parts.push('\n');
      }
      return;
    }

    if (isText(node)) {
      parts.push(node.value);
      return;
    }

    if (!isElement(node)) {
      return;
    }

    if (NON_RENDERED_TAGS.has(node.tagName)) {
      return false;
    }

    if (node.tagName === 'li') {
      parts.push('\n- ');
    } else if (node.tagName === 'td' || node.tagName === 'th') {
      parts.push(' ');
    } else if (BLOCK_TAGS.has(node.tagName) || LINE_BREAK_TAGS.has(node.tagName)) {
      parts.push('\n');
    }
  });

  return parts.join('');
}

/**
 * Extracts `<a href>` elements with their visible text. Anchors without a
 * non-empty `href` are ignored. Entities are decoded by the parser. Anchors
 * inside `<template>` are included, since they are still part of the email.
 */
export function extractAnchors(html: string): AnchorExtraction {
  const { document, truncated } = parseBounded(html);
  const anchors: HtmlAnchor[] = [];
  let capped = false;

  walk(document, (node, phase) => {
    if (phase === 'close' || !isElement(node) || node.tagName !== 'a') {
      return;
    }

    const href = attributeValue(node, 'href')?.trim() ?? '';
    if (href === '') {
      return;
    }

    if (anchors.length >= MAX_HTML_ITEMS) {
      capped = true;
      return false;
    }

    anchors.push({
      text: renderText(node).replace(/\s+/g, ' ').trim(),
      href,
    });
  });

  return { anchors, truncated: truncated || capped };
}

/**
 * Extracts the non-empty `action` of every `<form>` and the `formaction` of
 * every button or input, in document order.
 */
export function extractFormActions(html: string): FormActionExtraction {
  const { document, truncated } = parseBounded(html);
  const actions: string[] = [];
  let capped = false;

  walk(document, (node, phase) => {
    if (phase === 'close' || !isElement(node)) {
      return;
    }

    const attribute = formActionAttribute(node);
    if (attribute === undefined) {
      return;
    }

    const action = attributeValue(node, attribute)?.trim() ?? '';
    if (action === '') {
      return;
    }

    if (actions.length >= MAX_HTML_ITEMS) {
      capped = true;
      return false;
    }

    actions.push(action);
  });

  return { actions, truncated: truncated || capped };
}

function formActionAttribute(element: Element): 'action' | 'formaction' | undefined {
  if (element.tagName === 'form') {
    return 'action';
  }
  if (element.tagName === 'button' || element.tagName === 'input') {
    return 'formaction';
  }
  return undefined;
}

/**
 * Counts `<input type="password">` fields (type matched case-insensitively).
 */
export function detectPasswordFields(html: string): PasswordFieldDetection {
  const { document, truncated } = parseBounded(html);
  let count = 0;

  walk(document, (node, phase) => {
    if (phase === 'close' || !isElement(node) || node.tagName !== 'input') {
      return;
    }
    const type = attributeValue(node, 'type')?.trim().toLowerCase();
    if (type === 'password') {
      count += 1;
    }
  });

  return { hasPasswordField: count > 0, count, truncated };
}

/**
 * Converts HTML to visible text with entities decoded by the parser.
 * `<script>`, `<style>`, `<template>` and `<title>` content is dropped, and
 * comments are never text nodes so they are excluded automatically.
 */
export function htmlToVisibleText(html: string): VisibleTextExtraction {
  const { document, truncated } = parseBounded(html);
  const text = renderText(document)
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { text, truncated };
}

import type { RenderDocument } from '../../src/ui/popup/history-table-render';

export interface FakeEvent {
  key?: string;
  target: unknown;
  stopPropagation(): void;
  preventDefault(): void;
  stopped: boolean;
  defaultPrevented: boolean;
}

/** Minimal element that records markup sinks and dispatches events, for renderer tests. */
export class FakeElement {
  className = '';
  hidden = false;
  tabIndex = -1;
  colSpan = 1;
  title = '';
  type = '';
  checked = false;
  children: FakeElement[] = [];
  attributes = new Map<string, string>();
  listeners = new Map<string, Array<(event: FakeEvent) => void>>();
  innerHtmlWrites = 0;
  private text = '';
  private readonly classes = new Set<string>();

  readonly classList = {
    toggle: (name: string, force?: boolean): boolean => {
      const on = force ?? !this.classes.has(name);
      if (on) this.classes.add(name);
      else this.classes.delete(name);
      return on;
    },
    contains: (name: string): boolean => this.classes.has(name),
  };

  constructor(readonly tagName: string, private readonly created: string[]) {
    created.push(tagName);
  }

  get textContent(): string {
    return this.text + this.children.map((child) => child.textContent).join('');
  }

  set textContent(value: string) {
    this.text = value;
  }

  set innerHTML(_value: string) {
    this.innerHtmlWrites += 1;
  }

  get childNodes(): FakeElement[] {
    return this.children;
  }

  appendChild(child: FakeElement): FakeElement {
    this.children.push(child);
    return child;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  addEventListener(type: string, listener: (event: FakeEvent) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  fire(type: string, init: Partial<FakeEvent> = {}, target: FakeElement = this): FakeEvent {
    const event: FakeEvent = {
      target,
      stopped: false,
      defaultPrevented: false,
      stopPropagation() {
        event.stopped = true;
      },
      preventDefault() {
        event.defaultPrevented = true;
      },
      ...init,
    };
    for (const listener of this.listeners.get(type) ?? []) listener(event);
    return event;
  }

  walk(): FakeElement[] {
    return [this, ...this.children.flatMap((child) => child.walk())];
  }
}

export class FakeDocument implements RenderDocument {
  readonly created: string[] = [];

  createElement(tagName: string): HTMLElement {
    return new FakeElement(tagName, this.created) as unknown as HTMLElement;
  }
}

export function asFake(node: unknown): FakeElement {
  return node as FakeElement;
}

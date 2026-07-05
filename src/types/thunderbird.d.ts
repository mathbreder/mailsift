/* ============================================================
 * TypeScript declarations for the Thunderbird MailExtensions API
 * Only the APIs used by this MVP.
 *
 * Structure: BrowserNS contains the data types,
 * and the global `browser` value is declared separately
 * with its full shape.
 * ============================================================ */

declare namespace BrowserNS {
  /** Tipo para MailTab do Thunderbird */
  interface MailTab {
    id: number;
    active: boolean;
    mailFolder?: MailFolder;
  }

  interface MailFolder {
    id: number;
    name: string;
    path: string;
    type: string;
  }

  interface MailMessageListPart {
    id: number;
    messages: MessageHeader[];
  }

  interface MessageHeader {
    id: number;
    subject: string;
    author: string;
    recipients: string[];
    date: Date;
    flagged: boolean;
    tags: string[];
    read: boolean;
  }

  interface MessagePart {
    contentType: string;
    partName?: string;
    body?: string;
    parts?: MessagePart[];
    size?: number;
    name?: string;
    headers?: Record<string, string[]>;
  }

  interface MailTag {
    key: string;
    /** Display title, returned as `tag` by the Thunderbird API (not `name`). */
    tag: string;
    color: string;
    ordinal: string;
  }

  interface NotificationOptions {
    type: 'basic' | 'image' | 'list' | 'progress';
    title: string;
    message: string;
    iconUrl?: string;
    buttons?: NotificationButton[];
  }

  interface NotificationButton {
    title: string;
    iconUrl?: string;
  }

  interface ChromeEvent {
    addListener(callback: (tab?: MailTab) => void): void;
    removeListener(callback: (tab?: MailTab) => void): void;
  }

  /** Namespaces aninhados */
  interface MailTabs {
    query(queryInfo: {
      active?: boolean;
      currentWindow?: boolean;
    }): Promise<MailTab[]>;
    getSelectedMessages(tabId: number): Promise<MailMessageListPart>;
  }

  interface Messages {
    get(messageId: number): Promise<MessageHeader>;
    getFull(messageId: number): Promise<MessagePart>;
    update(
      messageId: number,
      properties: { tags?: string[] }
    ): Promise<MessageHeader>;
    /** Tag management (MV3 — moved from top-level `browser.tags`). */
    tags: Tags;
  }

  interface Tags {
    list(): Promise<MailTag[]>;
    create(
      key: string,
      title: string,
      color: string
    ): Promise<MailTag>;
    /** Deletes a tag by key. Available since Thunderbird 128. */
    delete(key: string): Promise<void>;
  }

  interface Notifications {
    create(
      id: string | undefined,
      options: NotificationOptions
    ): Promise<string>;
  }

  /** Manifest V3: `action` replaces the MV2 `browserAction` namespace */
  interface Action {
    onClicked: ChromeEvent;
  }

  interface Runtime {
    readonly lastError: Error | undefined;
    getURL(path: string): string;
    sendMessage(message: unknown): Promise<unknown>;
    onMessage: {
      addListener(
        callback: (
          message: unknown,
          sender: unknown,
          sendResponse: (response: unknown) => void
        ) => void | Promise<unknown>
      ): void;
      removeListener(
        callback: (
          message: unknown,
          sender: unknown,
          sendResponse: (response: unknown) => void
        ) => void | Promise<unknown>
      ): void;
    };
  }

  // ── Storage API ──────────────────────────────────────────
  interface StorageArea {
    get(key: string): Promise<Record<string, unknown>>;
    set(items: Record<string, unknown>): Promise<void>;
    remove(key: string): Promise<void>;
  }

  interface Storage {
    local: StorageArea;
  }

  // ── Menus API ────────────────────────────────────────────
  type ContextType =
    | 'action'
    | 'message_list'
    | 'tab'
    | 'all';

  interface CreateMenuOptions {
    id: string;
    title: string;
    contexts: ContextType[];
    icons?: Record<string, string>;
  }

  interface OnClickData {
    menuItemId: string;
    parentMenuItemId?: string;
    checked?: boolean;
    wasChecked?: boolean;
    /**
     * The message(s) the context menu was actually opened on, for
     * `contexts: ['message_list']` menu items. Must be used instead of
     * `mailTabs.getSelectedMessages()` — that call returns whatever is
     * currently selected/open in the active mail tab, which is not
     * necessarily the message the user right-clicked.
     */
    selectedMessages?: MailMessageListPart;
  }

  interface Menus {
    create(options: CreateMenuOptions): void;
    onClicked: {
      addListener(
        callback: (info: OnClickData, tab?: Tab) => void
      ): void;
      removeListener(
        callback: (info: OnClickData, tab?: Tab) => void
      ): void;
    };
  }

  // ── Tabs API ─────────────────────────────────────────────
  interface Tab {
    id?: number;
    url?: string;
    active?: boolean;
    windowId?: number;
  }

  type QueryInfo = {
    url?: string | string[];
    active?: boolean;
    currentWindow?: boolean;
  };

  interface Tabs {
    create(properties: {
      url: string;
      active?: boolean;
    }): Promise<Tab>;
    query(queryInfo: QueryInfo): Promise<Tab[]>;
    update(
      tabId: number,
      properties: { active?: boolean; url?: string }
    ): Promise<Tab>;
  }

  // ── ollamaBridge Experiment API (Integrated mode only) ────
  interface OllamaBridgeChatRequest {
    model: string;
    prompt: string;
  }

  interface OllamaBridgeChatResult {
    ok: boolean;
    content?: string;
    error?: { code: string; message: string };
  }

  interface OllamaBridge {
    chat(request: OllamaBridgeChatRequest): Promise<OllamaBridgeChatResult>;
    healthCheck(): Promise<{ reachable: boolean }>;
    listModels(): Promise<{ ok: boolean; models?: Array<{ name: string; size?: number }>; error?: string }>;
  }

  /** Forma completa do objeto browser global */
  interface Browser {
    mailTabs: MailTabs;
    messages: Messages;
    notifications: Notifications;
    action: Action;
    runtime: Runtime;
    storage: Storage;
    menus: Menus;
    tabs: Tabs;
    /** Only present in the Integrated build (registers experiment_apis). */
    ollamaBridge?: OllamaBridge;
  }
}

/** Objeto global `browser` injetado pelo Thunderbird */
declare var browser: BrowserNS.Browser;

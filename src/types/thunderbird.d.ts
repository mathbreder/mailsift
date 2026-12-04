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
    id?: string;
    name: string;
    path: string;
    specialUse?: string[];
    accountId: string;
    subFolders?: MailFolder[];
  }

  interface MailMessageListPart {
    /** Continuation token for `messages.continueList`; null when there are no more pages. */
    id: string | null;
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
    /**
     * The RFC 822 `Message-ID` header — a stable identity across
     * sessions/reindexing, unlike the numeric `id` above which is only
     * stable within the current session.
     */
    headerMessageId: string;
    /** The folder this message currently lives in. */
    folder?: MailFolder;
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

  interface MessageQueryInfo {
    folder?: MailFolder;
    headerMessageId?: string;
  }

  interface MessageDisplay {
    /** Returns the message currently displayed in the given mail tab, or null when none is. */
    getDisplayedMessage(tabId: number): Promise<MessageHeader | null>;
  }

  interface Messages {
    get(messageId: number): Promise<MessageHeader>;
    getFull(messageId: number): Promise<MessagePart>;
    update(
      messageId: number,
      properties: { tags?: string[]; junk?: boolean }
    ): Promise<MessageHeader>;
    /** Moves one or more messages into a destination folder. */
    move(messageIds: number[], destination: string): Promise<void>;
    /** Tag management (MV3 — moved from top-level `browser.tags`). */
    tags: Tags;
    /** Lists messages in a folder, paginated. */
    list(folderId: string): Promise<MailMessageListPart>;
    /** Continues a paginated list from a previous `list()`/`query()` call. */
    continueList(messageListId: string): Promise<MailMessageListPart>;
    /** Queries messages by criteria (e.g. resolving a `headerMessageId` back to a live message). */
    query(queryInfo: MessageQueryInfo): Promise<MailMessageListPart>;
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

  /** Toolbar button shown on the message display (`message_display_action` manifest key) */
  interface MessageDisplayAction {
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
    | 'message_display_action'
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
    removeAll(): Promise<void>;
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

  // ── Permissions API ──────────────────────────────────────
  interface Permissions {
    contains(perms: { origins?: string[] }): Promise<boolean>;
    request(perms: { origins?: string[] }): Promise<boolean>;
    remove(perms: { origins?: string[] }): Promise<boolean>;
    getAll(): Promise<{ origins?: string[]; permissions?: string[] }>;
  }

  // ── Alarms API ───────────────────────────────────────────
  interface AlarmCreateInfo {
    delayInMinutes?: number;
    periodInMinutes?: number;
  }

  interface Alarm {
    name: string;
    scheduledTime: number;
    periodInMinutes?: number;
  }

  interface Alarms {
    create(name: string, alarmInfo: AlarmCreateInfo): Promise<void>;
    clear(name: string): Promise<boolean>;
    onAlarm: {
      addListener(callback: (alarm: Alarm) => void): void;
      removeListener(callback: (alarm: Alarm) => void): void;
    };
  }

  // ── Accounts API ─────────────────────────────────────────
  interface MailAccount {
    id: string;
    name: string;
    type: string;
    rootFolder?: MailFolder;
  }

  interface Accounts {
    list(includeSubFolders?: boolean): Promise<MailAccount[]>;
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
    messageDisplayAction: MessageDisplayAction;
    messageDisplay: MessageDisplay;
    runtime: Runtime;
    storage: Storage;
    menus: Menus;
    tabs: Tabs;
    alarms: Alarms;
    permissions: Permissions;
    accounts: Accounts;
    /** Only present in the Integrated build (registers experiment_apis). */
    ollamaBridge?: OllamaBridge;
  }
}

/** Objeto global `browser` injetado pelo Thunderbird */
declare var browser: BrowserNS.Browser;

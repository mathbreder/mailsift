# Manifest & Permissions

> Thunderbird add-on manifest configuration.

**File:** `manifest.json`

---

## Overview

The add-on uses **Manifest V3**, the current standard for Thunderbird extensions. It declares minimal permissions following the principle of least privilege.

```json
{
  "manifest_version": 3,
  "name": "Thunderbird Ollama Organizer",
  "version": "0.1.0",
  "description": "Classify your emails with local AI via Ollama",
  "browser_specific_settings": {
    "gecko": {
      "id": "thunderbird-ollama-organizer@thunderbird-ai.github.io",
      "strict_min_version": "128.0"
    }
  }
}
```

## Permissions

| Permission | Reason |
|-----------|--------|
| `accountsRead` | Identify the account of the selected email |
| `messagesRead` | Read the selected email content |
| `messagesUpdate` | Apply tags to the email |
| `messagesTags` | Create and manage AI tags |
| `messagesTagsList` | List existing tags |
| `notifications` | Display classification results |
| `storage` | Store classification history |
| `menus` | Register context menu items |

## Host permissions

```json
"host_permissions": ["http://localhost:11434/*"]
```

Restricted exclusively to the local Ollama instance. No external hosts are accessed.

## Background script

```json
"background": {
  "scripts": ["background.js"]
}
```

A single background script handles toolbar button clicks, context menu actions, and message routing from the popup.

## Toolbar button

```json
"action": {
  "default_title": "Classify with Ollama",
  "default_icon": "icons/icon-32.svg"
}
```

The button appears in Thunderbird's toolbar. The `default_title` is shown as a tooltip.

## What the add-on does NOT request

- ❌ `accountsRead` for modifying accounts
- ❌ Sending, deleting, moving, or archiving emails
- ❌ Access to browser tabs (non-mail tabs)
- ❌ File system access
- ❌ Web navigation

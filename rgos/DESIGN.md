# RGOS interaction review

The comparison uses four available owner-supplied views of the chat, search, connections and settings, plus disposable RGOS browser runs at 1280, 390 and 375 pixels wide. One earlier screenshot was unavailable. The references stay outside the source tree. Phone checks used Chrome emulation. Motion, native gestures and physical device behavior still need a walkthrough.

## Keep the conversation central

The compact rail, colored initials, overlapping group portraits, dark message surfaces and rounded composer match the main visual choices in the references. The settings rail and searchable connection rows also fit. Keep the provider picker visible because choosing an eligible subscription is a core RGOS action. Use the actual client and account state for connection counts.

| Priority | What to verify or improve | Evidence |
|---|---|---|
| 1 | A search hit should open the exact message. Keep the search phrase off the URL, center the match even in a long answer, and let the owner return to the latest reply without losing a draft. | [Message and collaborate](https://docs.grok.com/grok-bot/chat-and-collaboration) and the supplied search view |
| 2 | Keep important conversations at the top. Hidden chats must stay findable by search and link, with a visible way to restore them even when everything is hidden. Explain that hiding leaves work and notifications running. | [Managing bots](https://docs.grok.com/grok-bot/bots) and [phone controls](https://docs.grok.com/grok-bot/mobile) |
| 3 | Keep active, paused and failed work distinguishable at avatar size. Include accessible text, time and a useful preview in the expanded list. Show specifics only when the owner opens a task. | [Grok Bot design notes](https://grok.com/news/designing-grok-bot) |
| 4 | Let the owner reply to one result, inspect a handoff and jump back to its origin. Keep authorization in a private conversation with the precise action, target and contents visible before confirmation. | [Collaboration guide](https://docs.grok.com/grok-bot/chat-and-collaboration) and [approvals guide](https://docs.grok.com/grok-bot/approvals-security-and-privacy) |
| 5 | Show the worker’s live resources and web reader status on desktop and phone. |

## Acceptance checks

- Use a keyboard and a narrow touch viewport to find two hits within one chat. Open a private message link after reload and check that an unavailable message explains the problem.
- Pin, hide, restore and reopen a chat across reloads. Recheck keyboard order, blank states, deeply linked conversations, incoming work and the visibility of drafts.
- Simulate a quota pause, a failed task and successful completion. Check text labels alongside color and movement. No control should imply a provider, call or remote session is active without evidence.
- Repeat on iPhone with the keyboard visible and a large text setting before claiming mobile parity. Physical alerts, real sign-ins, file attachments, live voice and desktop control need separate end-to-end proof.

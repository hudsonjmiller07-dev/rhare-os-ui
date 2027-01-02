// What's new, newest day first. Add a day on top with each release: a short
// title and one plain sentence per change, for the owner and not for builders.
export const news: { day: string; items: [string, string][] }[] = [
  {
    day: '2026-12-31',
    items: [
      ['A new look', 'The chat list, chats and Settings have new layouts for Mac and phone.'],
      ['Bot messages', 'Open Messaged or Message from in a chat to read the exchange between Bots.'],
      ['Mentions', 'Choose a Bot’s name in a message to open its chat.'],
      ['Find in chat', 'Use the arrows to move between matches without leaving the conversation.'],
      ['Updates', 'RGOS checks for updates and waits for a safe time to reopen the chat.'],
      ['More keys', 'On a Mac, open Keyboard shortcuts to learn how to switch between pinned chats, mark a chat as read or unread and start dictation when available.'],
    ],
  },
  {
    day: '2026-12-30',
    items: [
      ['Vault', 'Bots can see names and usage notes, so save passwords and keys only in the Password or Value field.'],
      ['Import memory', 'Choose text or Markdown files, pick the Bots and review each batch before saving the notes.'],
      ['Roles', 'Start a Bot from a role, such as a chief of staff or a content strategist, and change what you like.'],
    ],
  },
]

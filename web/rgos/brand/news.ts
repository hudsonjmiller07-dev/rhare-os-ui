// What's new, newest day first. Add a day on top with each release: a short
// title and one plain sentence per change, for the owner and not for builders.
export const news: { day: string; items: [string, string][] }[] = [
  {
    day: '2026-12-31',
    items: [
      ['A new look', 'The chat list, chats and Settings have new layouts for Mac and phone.'],
      ['Web search and research', 'Ask a Bot to search the web, read public pages and link to its sources.'],
      ['Files in chat', 'Bots can make and read Word, Excel, PowerPoint and PDF files, edit copies of Office files and add a page to a simple PDF.'],
      ['Reminders and routines', 'In a chat with one Bot, ask for a one-time reminder or a weekly task and approve the schedule if asked.'],
      ['Your yes comes first', 'Bots need your approval each time they send or change something through a connected app.'],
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

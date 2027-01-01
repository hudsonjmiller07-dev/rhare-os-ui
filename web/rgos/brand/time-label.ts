import type { Message } from '../client'

const pause = 15 * 60_000

// A label with the day and time opens the chat, a new day, and whatever follows
// a pause. Only the messages' own times count, so a label that is not there
// when a message arrives never turns up later.
export function opensBlock(m: Message, before?: Message) {
  return (
    !before ||
    m.createdAt - before.createdAt > pause ||
    new Date(before.createdAt).toDateString() !== new Date(m.createdAt).toDateString()
  )
}

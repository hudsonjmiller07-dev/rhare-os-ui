import { MessageCircleMore, TextQuote, X } from 'lucide-react'
import type { Message, QuoteRange } from '../client'
import { normalizedText } from '../passage'
import { plainText } from '../writing-tools'

// Longer than the row can show. The row itself cuts what does not fit.
const room = 90
function short(source: Message, range?: QuoteRange) {
  const text = range ? normalizedText(source.text).slice(...range) : source.text
  const letters = [...plainText(text.slice(0, 400)).replace(/#+\s*$/, '').replace(/\s+/g, ' ').trim()]
  return letters.length > room ? letters.slice(0, room).join('').trimEnd() + '…' : letters.join('')
}

// The first line of the message box while a reply is being written.
export function ReplyRow({
  source,
  author,
  range,
  disabled,
  jump,
  edit,
  remove,
}: {
  // Missing once the message can no longer be answered.
  source?: Message
  author: string
  range?: QuoteRange
  disabled: boolean
  jump: () => void
  edit: () => void
  remove: () => void
}) {
  return (
    <div className="reply-row" role="group" aria-label="Reply reference">
      <MessageCircleMore className="reply-row-mark" size={12} aria-hidden />
      {source ? (
        <button
          type="button"
          className="reply-row-quote"
          aria-label={'Jump to quoted message from ' + author}
          onClick={jump}
        >
          “<span>{short(source, range) || 'Attachment'}</span>”
        </button>
      ) : (
        <span className="reply-row-missing" role="status">
          Message unavailable for reply. Remove it or choose another.
        </span>
      )}
      {source && range && (
        <button
          type="button"
          className="reply-row-act"
          aria-label="Edit quoted passage"
          disabled={disabled}
          onClick={edit}
        >
          <TextQuote size={12} />
        </button>
      )}
      <button
        type="button"
        className="reply-row-act"
        aria-label="Remove reply"
        disabled={disabled}
        onClick={remove}
      >
        <X size={12} />
      </button>
    </div>
  )
}

import { useCallback, useState } from 'react'
import { TextQuote } from 'lucide-react'
import type { Message, QuoteRange } from './client'
import { Panel } from './panels'

export const normalizedText = (value: string) => value.replace(/\r\n?/g, '\n')

// Markdown rendering can change offsets. Only preselect a unique match inside
// this exact message. The owner can always refine it in the source editor.
export function selectedPassage(trigger: HTMLElement, message: Message): QuoteRange | undefined {
  const selection = window.getSelection()
  const root = trigger.closest('article')?.querySelector('.msg')
  if (
    !selection ||
    selection.isCollapsed ||
    !root?.contains(selection.anchorNode) ||
    !root.contains(selection.focusNode)
  )
    return
  const text = normalizedText(message.text)
  const selected = normalizedText(selection.toString())
  const start = text.indexOf(selected)
  if (!selected.trim() || start < 0 || start !== text.lastIndexOf(selected)) return
  return [start, start + selected.length]
}
export function PassagePicker({
  message,
  initial,
  close,
  apply,
}: {
  message: Message
  initial?: QuoteRange
  close: () => void
  apply: (range: QuoteRange) => void
}) {
  const text = normalizedText(message.text)
  const [range, set] = useState<QuoteRange>(initial ?? [0, 0])
  const [start, end] = range
  const portion = text.slice(start, end)
  const split = /[\uD800-\uDBFF]$|^[\uDC00-\uDFFF]/.test(portion)
  const valid = !!portion.trim() && !split && portion.length <= 4000
  const field = useCallback(
    (box: HTMLTextAreaElement | null) => {
      if (!box) return
      // React's synthetic select event can miss selection handles on a
      // read-only textarea. Listen to native updates on the field as well.
      const sync = () => {
        const { selectionStart: a, selectionEnd: b } = box
        if (a === b && document.activeElement !== box) return
        set((current) => (current[0] === a && current[1] === b ? current : [a, b]))
      }
      for (const name of ['select', 'selectionchange', 'keyup', 'pointerup']) box.addEventListener(name, sync)
      document.addEventListener('selectionchange', sync)
      if (initial) {
        box.focus()
        box.setSelectionRange(...initial)
      }
      return () => {
        for (const name of ['select', 'selectionchange', 'keyup', 'pointerup'])
          box.removeEventListener(name, sync)
        document.removeEventListener('selectionchange', sync)
      }
    },
    [initial],
  )
  return (
    <Panel
      title="Quote a passage"
      description="Select text from the original message. Your reply will link back to it."
      close={close}
    >
      <div className="rp-form">
        <textarea
          aria-label="Original message"
          className="passage-text"
          ref={field}
          value={text}
          readOnly
          spellCheck={false}
        />
        <div className="passage-preview" role="status">
          <span>
            {!portion.trim()
              ? 'Select the words you want to quote.'
              : split
                ? 'Select the whole character.'
                : portion.length > 4000
                  ? 'Shorten the selection to 4,000 characters.'
                  : portion}
          </span>
          <small>{portion.length.toLocaleString()} / 4,000</small>
        </div>
        <div className="rp-submit">
          <button type="button" disabled={!valid} onClick={() => apply(range)}>
            <TextQuote size={16} />
            Quote selection
          </button>
        </div>
      </div>
    </Panel>
  )
}

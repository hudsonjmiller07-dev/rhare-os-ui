import { useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { firstCharacters, type Extract } from './document-text'

export function ExcerptEditor({
  result,
  text,
  setText,
  capacity,
  label = 'Text to add',
  rows = 10,
}: {
  result: Extract
  text: string
  setText: (value: string) => void
  capacity: number
  label?: string
  rows?: number
}) {
  const [selection, select] = useState('')
  // Preserve leading whitespace, including indentation on a code selection.
  const excerpt = text.trimEnd()
  const length = excerpt.length
  const over = length > capacity
  function change(next: string) {
    setText(next)
    select('')
  }
  return (
    <>
      {result.note && (
        <p className="rp-detail" role="status">
          {result.note}
        </p>
      )}
      <div className="dr-review">
        <div className="dr-excerpt-line">
          <label htmlFor="dr-text">{label}</label>
          <span className={over ? 'dr-over' : 'rp-detail'}>
            {length.toLocaleString()} / {capacity.toLocaleString()}
          </span>
        </div>
        <textarea
          id="dr-text"
          className="rp-input"
          rows={rows}
          value={text}
          spellCheck={false}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          onSelect={({ currentTarget: field }) =>
            select(field.value.slice(field.selectionStart, field.selectionEnd))
          }
          onChange={(event) => change(event.target.value)}
        />
        <div className="dr-tools">
          <button type="button" disabled={!selection.trim()} onClick={() => change(selection)}>
            Keep selection
          </button>
          {over && capacity > 0 && (
            <button type="button" onClick={() => change(firstCharacters(excerpt, capacity))}>
              Trim to fit
            </button>
          )}
          {text !== result.text && (
            <button type="button" onClick={() => change(result.text)}>
              <RotateCcw size={13} /> Reset
            </button>
          )}
        </div>
      </div>
    </>
  )
}

import { Lexer, type MarkedToken, type Token } from 'marked'

// Export actual text, without Markdown punctuation or preview UI controls.
// Keep code and list structure. Reading the token tree never resolves a URL.
export function plainText(markdown: string) {
  let count = 0
  function read(tokens: Token[], depth = 0): string {
    if (depth > 40) throw Error()
    const children = (items: Token[]) => read(items, depth + 1)
    return tokens
      .map((token): string => {
        if (++count > 8192) throw Error()
        const item = token as MarkedToken
        switch (item.type) {
          case 'heading':
          case 'paragraph':
          case 'blockquote':
            return children(item.tokens).trimEnd() + '\n\n'
          case 'strong':
          case 'em':
          case 'del':
          case 'link':
            return children(item.tokens)
          case 'text':
            return item.tokens ? children(item.tokens) : item.text
          case 'html':
            return item.raw
          case 'image':
          case 'escape':
          case 'codespan':
            return item.text
          case 'list':
            return (
              item.items
                .map((row, index) => {
                  const prefix = item.ordered ? Number(item.start || 1) + index + '. ' : '• '
                  return prefix + children(row.tokens).trimEnd().replaceAll('\n', '\n  ')
                })
                .join('\n') + '\n\n'
            )
          case 'checkbox':
            return item.checked ? '[x] ' : '[ ] '
          case 'table':
            return (
              [item.header, ...item.rows]
                .map((row) => row.map((cell) => children(cell.tokens)).join('\t'))
                .join('\n') + '\n\n'
            )
          case 'code':
            return item.text + '\n\n'
          case 'br':
            return '\n'
          case 'hr':
            return '—\n\n'
          default:
            return ''
        }
      })
      .join('')
  }
  try {
    return read(Lexer.lex(markdown, { gfm: true })).trimEnd() || markdown
  } catch {
    return markdown
  }
}

export type Revision = { text: string; start: number; end: number }

export function styleText({ text, start, end }: Revision, left: string, right = ''): Revision {
  if (!right) {
    const first = start === 0 ? 0 : text.lastIndexOf('\n', start - 1) + 1
    const last = text.indexOf('\n', Math.max(start, end - 1))
    const lines = text.slice(first, last < 0 ? text.length : last).split('\n')
    const remove = lines.every((line) => line.startsWith(left))
    const next = lines.map((line) => (remove ? line.slice(left.length) : left + line)).join('\n')
    return {
      text: text.slice(0, first) + next + (last === -1 ? '' : text.slice(last)),
      start: first,
      end: first + next.length,
    }
  }
  const remove =
    start >= left.length &&
    text.slice(start - left.length, start) === left &&
    text.slice(end, end + right.length) === right
  const span = text.slice(start, end)
  const next = remove
    ? text.slice(0, start - left.length) + span + text.slice(end + right.length)
    : text.slice(0, start) + left + span + right + text.slice(end)
  const offset = remove ? -left.length : left.length
  return { text: next, start: start + offset, end: end + offset }
}

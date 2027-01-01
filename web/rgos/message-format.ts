// A deliberately small copy edit. Keep links visible and leave embedded code
// alone. The result stays in the editor and can be undone before review.
export function formatMessage(source: string, slack = false) {
  let fence = ''
  const bold = slack ? '*' : ''
  const strike = slack ? '~' : ''
  return source
    .split('\n')
    .map((line) => {
      const marker = line.match(/^ {0,3}(`{3,}|~{3,})/)?.[1]
      if (fence) {
        if (marker?.startsWith(fence)) fence = ''
        return line
      }
      if (marker) {
        fence = marker
        return line
      }
      if (line.startsWith('    ') || line.includes('`')) return line
      const header = line.match(/^#{1,6}\s+(.+)/)
      const content = (header?.[1] ?? line)
        .replace(/^(\s*)[-+*]\s+/, '$1• ')
        .replace(/\*\*([^*]+)\*\*/g, bold + '$1' + bold)
        .replace(/~~([^~]+)~~/g, strike + '$1' + strike)
      if (!slack || !header || content.startsWith('*')) return content
      return '*' + content + '*'
    })
    .join('\n')
}

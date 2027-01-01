const splitter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
export function wrap(ctx: CanvasRenderingContext2D, text: string, limit: number) {
  const lines: string[] = []
  for (const paragraph of text.trim().split('\n')) {
    let line = ''
    for (const word of paragraph.trim().split(/\s+/)) {
      const candidate = line ? line + ' ' + word : word
      if (ctx.measureText(candidate).width <= limit) {
        line = candidate
        continue
      }
      if (line) lines.push(line)
      line = ''
      if (ctx.measureText(word).width <= limit) {
        line = word
        continue
      }
      for (const { segment } of splitter.segment(word)) {
        if (line && ctx.measureText(line + segment).width > limit) {
          lines.push(line)
          line = ''
        }
        line += segment
      }
    }
    lines.push(line)
  }
  return lines
}

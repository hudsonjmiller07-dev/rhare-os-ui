// Keep layout work off the UI thread. Never mount model text as live SVG.
import { withLayoutAdapter } from './diagram-environment'
import { renderMermaidSVG } from 'beautiful-mermaid'

self.onmessage = ({ data: source }: MessageEvent<string>) => {
  try {
    if (
      !/^(?:graph|flowchart|sequenceDiagram|stateDiagram(?:-v2)?|classDiagram|erDiagram|xychart(?:-beta)?)\b/im.test(
        source.trim().split('\n')[0],
      ) ||
      /[<>]\s*(?:\/?(?:script|svg|image|iframe|foreignObject|style))\b|(?:^|\n)\s*(?:click|link|style|classDef|linkStyle|%%\{)|(?:javascript:|data:|@import|url\s*\()/i.test(
        source,
      )
    )
      throw Error()
    const svg = withLayoutAdapter(() =>
      renderMermaidSVG(source, {
        font: 'system-ui',
        bg: '#f7f8fa',
        fg: '#172030',
        accent: '#4269c9',
        surface: '#edf2fc',
        padding: 22,
      }),
    ).replace(/@import\s+url\([^\n]*\);/g, '')
    if (
      !svg.startsWith('<svg ') ||
      svg.length > 600000 ||
      /<(?:image|script|iframe|foreignObject|a)\b|\s(?:on\w+|(?:xlink:)?href)\s*=|@import|url\((?!#)/i.test(
        svg,
      )
    )
      throw Error()
    self.postMessage(svg)
  } catch {
    self.postMessage('')
  }
}

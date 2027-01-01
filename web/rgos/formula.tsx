import { useEffect, useRef } from 'react'
import katex from 'katex'

// Native MathML works offline and respects the current text size. Disallow
// commands which need a trusted author, including links and HTML extensions.
export default function Formula({ source, block, raw }: { source: string; block: boolean; raw: string }) {
  const node = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!node.current) return
    try {
      if (
        source.length > 1800 ||
        /\\(?:href|url|includegraphics|html\w+|def|gdef|newcommand|renewcommand|global)\b/.test(source)
      )
        throw Error()
      katex.render(source, node.current, {
        displayMode: block,
        output: 'mathml',
        throwOnError: true,
        strict: 'error',
        trust: false,
        maxSize: 15,
        maxExpand: 120,
      })
    } catch {
      node.current.textContent = raw
    }
  }, [source, block, raw])
  return <span className={block ? 'rg-formula rg-display' : 'rg-formula'} ref={node} />
}

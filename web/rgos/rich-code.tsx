import { memo, useState, useEffect, type ReactNode } from 'react'
import hljs from 'highlight.js/lib/core'
import javascript from 'highlight.js/lib/languages/javascript'
import typescript from 'highlight.js/lib/languages/typescript'
import python from 'highlight.js/lib/languages/python'
import bash from 'highlight.js/lib/languages/bash'
import json from 'highlight.js/lib/languages/json'
import sql from 'highlight.js/lib/languages/sql'
import css from 'highlight.js/lib/languages/css'
import xml from 'highlight.js/lib/languages/xml'

for (const [name, parser] of Object.entries({ javascript, typescript, python, bash, json, sql, css, xml }))
  hljs.registerLanguage(name, parser)

// Decode only the highlighter's own tokens as styled React text. If a
// language changes the original content, keep the unmodified source instead.
export const ColoredCode = memo(function ColoredCode({ lang, source }: { lang: string; source: string }) {
  if (source.length > 18000 || !hljs.getLanguage(lang)) return source
  let rendered: string
  try {
    rendered = hljs.highlight(source, { language: lang, ignoreIllegals: true }).value
  } catch {
    return source
  }
  const parts = rendered.split(/(<span class="[\w -]+">|<\/span>)/)
  if (parts.length > 8192) return source
  const stack: string[] = [],
    nodes: ReactNode[] = []
  const escapes: Record<string, string> = {
    '&lt;': '<',
    '&gt;': '>',
    '&amp;': '&',
    '&quot;': '"',
    '&#x27;': "'",
  }
  let check = ''
  for (const part of parts) {
    if (part.startsWith('<span class="')) stack.push(part.slice(13, -2))
    else if (part === '</span>') stack.pop()
    else if (part) {
      const text = part.replace(/&(?:lt|gt|amp|quot|#x27);/g, (v) => escapes[v])
      check += text
      nodes.push(
        stack.length ? (
          <span key={nodes.length} className={stack.join(' ')}>
            {text}
          </span>
        ) : (
          text
        ),
      )
    }
  }
  return check === source ? nodes : source
})

type Job = { source: string; done: (value: string) => void; stale: boolean }
let worker: Worker | undefined
const queue: Job[] = []
let running = false
function drain() {
  if (running) return
  while (queue[0]?.stale) queue.shift()
  const next = queue.shift()
  if (!next) return
  running = true
  const finish = (svg: string) => {
    clearTimeout(timeout)
    if (!next.stale) next.done(svg)
    running = false
    drain()
  }
  function abort() {
    worker?.terminate()
    worker = undefined
    finish('')
  }
  const timeout = setTimeout(abort, 5000)
  try {
    worker ??= new Worker(new URL('./diagram-worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (e) => finish(e.data)
    worker.onerror = (e) => {
      e.preventDefault()
      abort()
    }
    worker.postMessage(next.source)
  } catch {
    abort()
  }
}
export function Diagram({ source }: { source: string }) {
  const [image, render] = useState<{ source: string; url: string }>()
  useEffect(() => {
    if (
      source.length > 6000 ||
      source.split('\n').length > 110 ||
      source.split(/--|==|->/).length > 300 ||
      queue.length > 20
    )
      return
    let url = ''
    const job: Job = {
      source,
      stale: false,
      done: (svg) => {
        if (!svg) return
        url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
        render({ source, url })
      },
    }
    queue.push(job)
    drain()
    return () => {
      job.stale = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [source])
  if (!image || image.source !== source) return null
  return (
    <div className="rg-diagram" tabIndex={0} role="region" aria-label="Diagram preview">
      <img src={image.url} alt="Mermaid diagram. Source is shown below." />
    </div>
  )
}

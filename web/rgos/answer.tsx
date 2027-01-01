import {
  lazy,
  Suspense,
  Fragment,
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type ComponentType,
} from 'react'
import { Marked, type MarkedToken, type Token, type Tokens } from 'marked'
import { Check, Copy, ExternalLink, Square, SquareCheck } from 'lucide-react'
import './answer.css'
import { AppTile } from './app-icons'
import { Mentions } from './mentions'
import { VaultCode } from './brand/vault-names'
import { externalURL, fileKind, ReviewLink, TextLink } from './brand/links'
// Keep the underlying text readable if a lazy chunk has expired or can't load offline.
const ColoredCode = lazy<ComponentType<{ source: string; lang: string }>>(() =>
  import('./rich-code')
    .then((m) => ({ default: m.ColoredCode }))
    .catch(() => ({ default: ({ source }: { source: string; lang: string }) => source })),
)
const Diagram = lazy<ComponentType<{ source: string }>>(() =>
  import('./rich-code').then((m) => ({ default: m.Diagram })).catch(() => ({ default: () => null })),
)
const Formula = lazy<ComponentType<{ source: string; raw: string; block: boolean }>>(() =>
  import('./formula').catch(() => ({
    default: ({ raw }: { raw: string; source: string; block: boolean }) => raw,
  })),
)

// Have the renderers ready before a rich reply appears, so it opens at its full height.
declare const __BRANDED__: boolean
if (__BRANDED__)
  setTimeout(() => {
    void import('./rich-code').catch(() => {})
    void import('./formula').catch(() => {})
  }, 1500)

// Tokenize inside Markdown so escaped TeX survives but fences, code spans
// and literal link destinations remain untouched. Avoid pairing prices.
const markdown = new Marked({
  gfm: true,
  extensions: [
    {
      name: 'formula',
      level: 'inline',
      start(src) {
        return src.search(/\$|\\[([]/)
      },
      tokenizer(src) {
        const pair = src.startsWith('$$')
          ? ['$$', '$$']
          : src.startsWith('\\[')
            ? ['\\[', '\\]']
            : src.startsWith('\\(')
              ? ['\\(', '\\)']
              : src.startsWith('$')
                ? ['$', '$']
                : null
        if (!pair) return
        const block = pair[0] === '$$' || pair[0] === '\\['
        const end = src.slice(0, 1810).indexOf(pair[1], pair[0].length)
        if (end < 0) return
        const expr = src.slice(pair[0].length, end)
        if (
          !expr.trim() ||
          expr.length > 1800 ||
          (!block && expr.includes('\n')) ||
          (pair[0] === '$' && (/(^\s|\s$|^\d+[,.\d]*$)/.test(expr) || /\d/.test(src[end + 1] ?? '')))
        )
          return
        return { type: 'formula', raw: src.slice(0, end + pair[1].length), text: expr, block }
      },
    },
  ],
})
function CodeBlock({ token, children }: { token: Tokens.Code; children: ReactNode }) {
  const [status, setStatus] = useState('')
  const timer = useRef<number>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  async function copy() {
    try {
      await navigator.clipboard.writeText(token.text)
      setStatus('Copied')
    } catch {
      setStatus('Select the code to copy it manually.')
    }
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setStatus(''), 3000)
  }
  const lang = token.lang?.match(/^[\w+.#-]{1,32}(?=\s|$)/)?.[0]
  return (
    <div className="answer-code">
      <div className="answer-tools">
        <span>{lang || 'Code'}</span>
        <button type="button" onClick={copy}>
          {status === 'Copied' ? (
            <>
              <Check size={14} /> Copied
            </>
          ) : (
            <>
              <Copy size={14} /> Copy code
            </>
          )}
        </button>
      </div>
      {status && status !== 'Copied' && <p role="status">{status}</p>}
      {lang?.toLowerCase() === 'mermaid' && typeof children === 'string' && (
        <Suspense fallback={null}>
          <Diagram source={token.text} />
        </Suspense>
      )}
      <pre tabIndex={0} aria-label={lang ? lang + ' code' : 'Code'}>
        <code>
          {lang && lang !== 'mermaid' && typeof children === 'string' ? (
            <Suspense fallback={children}>
              <ColoredCode lang={lang} source={children} />
            </Suspense>
          ) : (
            children
          )}
        </code>
      </pre>
    </div>
  )
}

// The words a reader sees, without the Markdown around them.
const words = (tokens: Token[]): string =>
  tokens
    .map((t) =>
      'tokens' in t && t.tokens?.length ? words(t.tokens) : 'text' in t && t.type !== 'html' ? t.text : t.raw,
    )
    .join('')

// Arabic and Hebrew paragraphs start at the right.
const dir = __BRANDED__ ? 'auto' : undefined

type Props = { text: string; pattern?: RegExp; sender?: string }
function format({ text, pattern, sender }: Props, review: (url: URL) => void) {
  // Search uses the original Markdown. If syntax or a hidden destination was
  // matched, expose the matching source block so the chat still has its mark.
  let found = false
  function literal(value: string) {
    const hit = !found && pattern?.exec(value)
    if (!hit) return value
    found = true
    return (
      <>
        {value.slice(0, hit.index)}
        <mark>{hit[0]}</mark>
        {value.slice(hit.index + hit[0].length)}
      </>
    )
  }

  let count = 0,
    equations = 0
  function nodes(tokens: Token[], depth = 0, inLink = false): ReactNode {
    if (depth > 40) throw Error('Nested answer')
    return tokens.map((t, i) => {
      if (++count > 8192) throw Error('Large answer')
      const block =
        t.type === 'formula' && !inLink && ++equations <= 64 && !pattern?.test(t.raw) ? (
          <Suspense fallback={t.raw}>
            <Formula raw={t.raw} source={t.text as string} block={!!t.block} />
          </Suspense>
        ) : t.type === 'formula' ? (
          literal(t.raw)
        ) : (
          render(t as MarkedToken, depth, inLink)
        )
      const source = depth === 0 && !found && pattern?.test(t.raw)
      return (
        <Fragment key={i}>{source ? <div className="answer-source">{literal(t.raw)}</div> : block}</Fragment>
      )
    })
  }
  function render(t: MarkedToken, depth: number, inLink: boolean): ReactNode {
    const children = (tokens: Token[]) => nodes(tokens, depth + 1, inLink)
    switch (t.type) {
      case 'text':
        return t.tokens?.length ? (
          children(t.tokens)
        ) : (sender || __BRANDED__) && !inLink && !pattern ? (
          <Mentions sender={sender} text={t.text} names={!!sender} />
        ) : (
          literal(t.text)
        )
      case 'escape':
        return literal(t.text)
      case 'html':
        return literal(t.raw)
      case 'space':
      case 'def':
        return null
      case 'br':
        return <br />
      case 'hr':
        return <hr />
      case 'paragraph':
        return <p dir={dir}>{children(t.tokens)}</p>
      case 'strong':
        return <strong>{children(t.tokens)}</strong>
      case 'em':
        return <em>{children(t.tokens)}</em>
      case 'del':
        return <del>{children(t.tokens)}</del>
      case 'blockquote':
        return <blockquote>{children(t.tokens)}</blockquote>
      case 'heading': {
        const Heading = (['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const)[t.depth - 1]
        return <Heading dir={dir}>{children(t.tokens)}</Heading>
      }
      case 'list':
        return t.ordered ? (
          <ol start={t.start === '' ? undefined : t.start}>{children(t.items)}</ol>
        ) : (
          <ul>{children(t.items)}</ul>
        )
      case 'list_item':
        return (
          <li dir={dir} className={t.task ? 'answer-task' : undefined}>
            {children(t.tokens)}
          </li>
        )
      case 'checkbox': {
        const Icon = t.checked ? SquareCheck : Square
        return (
          <span role="img" aria-label={t.checked ? 'Completed' : 'Incomplete'}>
            <Icon size={15} />
          </span>
        )
      }
      case 'code':
        return <CodeBlock token={t}>{literal(t.text)}</CodeBlock>
      case 'codespan':
        if (__BRANDED__ && sender && !inLink && !pattern)
          return (
            <VaultCode text={t.text}>
              <code>{literal(t.text)}</code>
            </VaultCode>
          )
        return <code>{literal(t.text)}</code>
      case 'image':
        return <span className="answer-alt">{literal(t.text || 'Image omitted')}</span>
      case 'link': {
        // Markdown reads a plain "www." address as HTTP. Sites answer on HTTPS.
        const address = __BRANDED__ && /^www\./i.test(t.raw) ? 'https://' + t.raw : t.href
        const url = !inLink && externalURL(address)
        const kind = url && fileKind(url)
        const label =
          kind && t.text === t.href
            ? kind[1]
            : t.text.trim()
              ? nodes(t.tokens, depth + 1, true)
              : literal(url ? url.host : t.text)
        if (__BRANDED__ && url)
          return (
            <TextLink url={url} label={typeof label === 'string' ? label : t.text.trim() ? words(t.tokens) : url.host}>
              {label}
            </TextLink>
          )
        return url ? (
          <button
            type="button"
            className="answer-link"
            title={'Review link to ' + url.host}
            onClick={() => review(url)}
          >
            {kind && <AppTile slug={kind[0]} />}
            {label}
            <ExternalLink size={12} />
          </button>
        ) : (
          label
        )
      }
      case 'table': {
        function cell(c: Tokens.TableCell, i: number) {
          const Cell = c.header ? 'th' : 'td'
          return (
            <Cell key={i} scope={c.header ? 'col' : undefined} style={{ textAlign: c.align ?? 'start' }}>
              {children(c.tokens)}
            </Cell>
          )
        }
        return (
          <div className="answer-table" role="region" aria-label="Table" tabIndex={0}>
            <table>
              <thead>
                <tr>{t.header.map(cell)}</tr>
              </thead>
              <tbody>
                {t.rows.map((row, i) => (
                  <tr key={i}>{row.map(cell)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      }
    }
  }
  try {
    if (text.length <= 64000) {
      const formatted = nodes(markdown.lexer(text))
      if (found || !pattern?.test(text)) return formatted
    }
  } catch {
    // Keep unusually large or deeply nested responses readable.
    found = false
  }
  return <div className="answer-source">{literal(text)}</div>
}

export const Answer = memo(function Answer({ text, pattern, sender }: Props) {
  const [url, review] = useState<URL>()
  const body = useMemo(() => format({ text, pattern, sender }, review), [text, pattern, sender])
  return (
    <div className="answer">
      {body}
      {url && <ReviewLink url={url} close={() => review(undefined)} />}
    </div>
  )
})

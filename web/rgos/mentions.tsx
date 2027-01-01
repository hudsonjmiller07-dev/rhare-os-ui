import { createContext, Fragment, useContext, useMemo, type CSSProperties, type ReactNode } from 'react'
import type { Bot, Thread } from './client'
import { getBotColor } from './preferences'
import { Avatar, botColor } from './marks'
import { addresses, TextLink, unbroken } from './brand/links'
import { VaultNames, VaultText, type VaultLinks } from './brand/vault-names'

declare const __BRANDED__: boolean

type Lookup = {
  pattern: RegExp
  targets: Map<string, { thread: string; bot: Bot }>
  select: (id: string) => void
}
const Directory = createContext<Lookup | null>(null)

export function MentionLinks({
  bots,
  threads,
  select,
  vault,
  children,
}: {
  bots: Bot[]
  threads: Thread[]
  select: (id: string) => void
  vault?: VaultLinks
  children: ReactNode
}) {
  const index = useMemo(() => {
    const direct = new Map(threads.filter((t) => !t.group).map((t) => [t.botIds[0], t.id]))
    const targets: Lookup['targets'] = new Map()
    const seen = new Set<string>()
    for (const bot of bots) {
      const key = bot.name.toLowerCase()
      const thread = direct.get(bot.id)
      if (!thread || !key || key === 'everyone') continue
      if (seen.has(key)) targets.delete(key)
      else if (targets.size < 512) targets.set(key, { thread, bot })
      seen.add(key)
    }
    const names = Array.from(targets.values(), (v) => v.bot.name)
      .sort((a, b) => b.length - a.length)
      .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    if (!names.length) return null
    return {
      targets,
      select,
      pattern: new RegExp(
        String.raw`(?<![\p{L}\p{N}_@./])(@?)(${names.join('|')})(?![\p{L}\p{N}_@/])`,
        'giu',
      ),
    }
  }, [bots, threads, select])
  const names = <Directory.Provider value={index}>{children}</Directory.Provider>
  return __BRANDED__ && vault ? <VaultNames {...vault}>{names}</VaultNames> : names
}
type Props = { text: string; sender?: string; names?: boolean }
export function Mentions({ text, sender, names = true }: Props) {
  if (!__BRANDED__) return <Names text={text} sender={sender} />
  return addresses(text).map((piece, i) =>
    typeof piece === 'string' ? (
      names ? (
        // Only a bot's words. The owner's stay as they were written.
        sender ? (
          <VaultText key={i} text={piece}>
            {(rest) => <Names text={rest} sender={sender} />}
          </VaultText>
        ) : (
          <Names key={i} text={piece} />
        )
      ) : (
        piece
      )
    ) : (
      <TextLink key={i} url={piece.url} label={piece.text} />
    ),
  )
}
function Names({ text, sender }: Props) {
  const index = useContext(Directory)
  if (!index) return text
  let last = 0
  const parts: ReactNode[] = []
  for (const hit of text.matchAll(index.pattern)) {
    if (parts.length >= 80) break
    const item = index.targets.get(hit[2].toLowerCase())
    if (!item || item.bot.id === sender) continue
    // Bare names must match the displayed capitalization. Short names are
    // common words, so require an explicit @ for those.
    if (!hit[1] && (hit[2] !== item.bot.name || hit[2].length < 3)) continue
    if (__BRANDED__) {
      parts.push(
        <Fragment key={'t' + hit.index}>{text.slice(last, hit.index)}</Fragment>,
        <button
          className={'rl-bot' + unbroken(item.bot.name)}
          key={hit.index}
          type="button"
          style={{ '--bot': botColor(item.bot) } as CSSProperties}
          aria-label={'Open chat with ' + item.bot.name}
          title={'Chat with ' + item.bot.name}
          onClick={() => index.select(item.thread)}
        >
          <span className="rl-face" aria-hidden="true">
            <Avatar bot={item.bot} size={13} />
          </span>
          <bdi>{item.bot.name}</bdi>
        </button>,
      )
      last = hit.index + hit[0].length
      continue
    }
    const color = getBotColor(item.bot.id, item.bot.appearance) || 'var(--blue)'
    parts.push(
      text.slice(last, hit.index),
      <button
        className="rg-mention"
        key={hit.index}
        type="button"
        aria-label={'Open chat with ' + item.bot.name}
        title={'Chat with ' + item.bot.name}
        onClick={() => index.select(item.thread)}
      >
        <i style={{ backgroundColor: color }} />
        {hit[0]}
      </button>,
    )
    last = hit.index + hit[0].length
  }
  return last ? [...parts, text.slice(last)] : text
}

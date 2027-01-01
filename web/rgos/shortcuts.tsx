import { Fragment } from 'react'
import { Panel } from './panels'
import { usePreferences } from './preferences'

declare const __BRANDED__: boolean
const apple = /Mac|iPhone|iPad/.test(navigator.platform)
export const mod = apple ? '⌘' : 'Ctrl'
const alt = apple ? '⌥' : 'Alt'
const bindings = [
  [
    'Conversations',
    [
      ['Jump to', mod, 'K'],
      ['Find in chat', mod, 'F'],
      ['Search all chats', mod, 'Shift', 'F'],
      ['Previous or next chat', alt, '↑ / ↓'],
      ['Back or forward', mod, '[ / ]'],
      ['Visible chat', mod, '1–9'],
      ['Mark as unread', mod, 'Shift', 'U'],
    ],
  ],
  [
    'Workspace',
    [
      ['New bot', mod, 'N'],
      ['New group chat', mod, 'Shift', 'N'],
      ['Toggle sidebar', mod, 'B'],
      ['Toggle details', mod, alt, 'B'],
      ...(apple ? [['Toggle details', '⌘', 'Shift', 'I']] : []),
      ['Connect apps', mod, 'Shift', 'M'],
      ['Settings', mod, ','],
      ['Keyboard shortcuts', mod, '/'],
    ],
  ],
  [
    'Messages',
    [
      ['Focus message box', mod, 'L'],
      ['Send message', mod, 'Enter'],
      ['Skills', mod, 'Shift', 'K'],
      ['New line', 'Shift', 'Enter'],
      ...(__BRANDED__ ? [['All message actions', alt, 'Right-click']] : []),
    ],
  ],
] as const
// The branded sheet: two calm columns of what works on this device. A key is a
// cap with a sign to see and a word to hear. "/" and "or" part two ways.
const words: Record<string, string> = {
  '⌘': 'Command',
  '⇧': 'Shift',
  '⌥': 'Option',
  '⌃': 'Control',
  '↵': 'Return',
  '↑': 'Up',
  '↓': 'Down',
  '←': 'Left',
  '→': 'Right',
}
const shift = apple ? '⇧' : 'Shift'
const enter = apple ? '↵' : 'Enter'
type Row = { name: string; keys: string[]; hint?: string; hintKeys?: string[]; when?: boolean }
function sheet(cmdEnter: boolean): [string, Row[]][][] {
  // The Mac window keeps Shift, Command and W free. A browser closes with it.
  const ownWindow = document.documentElement.hasAttribute('data-mac')
  const phone = matchMedia('(max-width: 699px)').matches
  return [
    [
      [
        'Essentials',
        [
          { name: 'Search', keys: [mod, 'K', 'or', shift, mod, 'F'] },
          { name: 'New Bot', keys: [mod, 'N'] },
          { name: 'Send', keys: cmdEnter ? [mod, enter] : [enter], hint: 'for new line', hintKeys: cmdEnter ? [enter] : [shift, enter] },
          { name: 'Go to Bot', keys: [mod, '1–9'], hint: 'or group' },
          { name: 'Compact sidebar', keys: [mod, 'B'], hint: phone ? 'show or hide chats' : undefined },
          { name: 'Settings', keys: [mod, ','] },
          { name: 'Keyboard shortcuts', keys: [mod, '／'] },
        ],
      ],
      [
        'Chat',
        [
          { name: 'Focus chat', keys: [mod, 'L'], hint: 'message box' },
          { name: 'Find in chat', keys: [mod, 'F'] },
          { name: 'Mark as unread / read', keys: [shift, mod, 'U'] },
          { name: 'Dictate', keys: [mod, 'D'], hint: 'then press Start', when: 'SpeechRecognition' in window || 'webkitSpeechRecognition' in window },
          { name: 'All message actions', keys: [alt, 'Right-click'], hint: 'on a message' },
        ],
      ],
    ],
    [
      [
        'Navigation',
        [
          { name: 'Previous / next Bot', keys: [alt, '↑', '/', alt, '↓'], hint: 'or group' },
          { name: 'Left / right pinned Bot', keys: [alt, '←', '/', alt, '→'], hint: 'or group', when: apple },
          { name: 'Back / forward', keys: [mod, '[', '/', mod, ']'] },
        ],
      ],
      [
        'Panels',
        [
          { name: 'Details', keys: apple ? [shift, mod, 'I'] : [mod, alt, 'B'] },
          { name: 'Skills', keys: [shift, mod, ownWindow ? 'W' : 'K'] },
          { name: 'Connect apps', keys: [shift, mod, 'M'] },
        ],
      ],
      [
        phone ? 'On a computer' : 'Window',
        [
          { name: 'Zoom', keys: [mod, ownWindow ? '=' : '+', '/', mod, '−', '/', mod, '0'] },
          { name: 'Full screen', keys: apple ? ['⌃', mod, 'F'] : ['F11'] },
        ],
      ],
    ],
  ]
}
function Keys({ keys }: { keys: string[] }) {
  return keys.map((key, i) =>
    // A slash between keys parts them. The slash key itself is written wide.
    key === '/' || key === 'or' ? (
      <i key={i}>{key}</i>
    ) : (
      <kbd key={i}>
        {words[key] ? (
          <>
            <span aria-hidden="true">{key}</span>
            <span className="rb-hidden">{words[key]}</span>
          </>
        ) : (
          key.replace('／', '/')
        )}
      </kbd>
    ),
  )
}
function ShortcutSheet({ close }: { close: () => void }) {
  const { cmdEnter } = usePreferences()
  return (
    <Panel title="Keyboard shortcuts" close={close} quiet>
      <div className="ks">
        {sheet(cmdEnter || !matchMedia('(pointer: fine)').matches).map((column, i) => (
          <div key={i}>
            {column.map(([title, rows]) => (
              <Fragment key={title}>
                <h3>{title}</h3>
                <dl>
                  {rows.map(
                    ({ name, keys, hint, hintKeys, when = true }) =>
                      when && (
                        <div key={name}>
                          <dt>
                            {name}
                            {hint && (
                              <span className="ks-hint">
                                {hintKeys && <><Keys keys={hintKeys} />{' '}</>}
                                {hint}
                              </span>
                            )}
                          </dt>
                          <dd>
                            <Keys keys={keys} />
                          </dd>
                        </div>
                      ),
                  )}
                </dl>
              </Fragment>
            ))}
          </div>
        ))}
        <p>
          {matchMedia('(max-width: 699px)').matches && 'On a phone, use a separate keyboard. Right-click needs a mouse or trackpad. '}
          Close menus and dialogs first. Numbers count pinned chats first and skip hidden chats and closed sections.
          If you’ve typed a draft, leave the message box before using the arrow shortcuts.
          {!document.documentElement.hasAttribute('data-mac') && ' Your browser or device may use some shortcuts itself, including ' + mod + ' N.'}
        </p>
      </div>
    </Panel>
  )
}

export function Shortcuts({ close }: { close: () => void }) {
  if (__BRANDED__) return <ShortcutSheet close={close} />
  return (
    <Panel title="Keyboard shortcuts" close={close}>
      <div className="rg-keys">
        {bindings.map(([section, rows]) => (
          <section key={section}>
            <h3>{section}</h3>
            {rows.map(([name, ...keys]) => (
              <div key={keys.join()}>
                <span>{name}</span>
                <span>
                  {keys.map((key) => (
                    <kbd key={key}>{key}</kbd>
                  ))}
                </span>
              </div>
            ))}
          </section>
        ))}
        <p>
          Some shortcuts are reserved by your browser or operating system. You can also use the menus in chat.
        </p>
      </div>
    </Panel>
  )
}

export function binding(e: KeyboardEvent) {
  if (e.defaultPrevented || e.isComposing || e.getModifierState('AltGraph')) return
  const key = e.key.toLowerCase()
  const command = e.metaKey || e.ctrlKey
  if (!command) {
    if (e.altKey && !e.shiftKey && (key === 'arrowup' || key === 'arrowdown'))
      return key === 'arrowup' ? 'previous' : 'next'
    // Elsewhere Alt with an arrow is the browser's own Back and Forward.
    if (__BRANDED__ && apple && e.altKey && !e.shiftKey && (key === 'arrowleft' || key === 'arrowright'))
      return key === 'arrowleft' ? 'left' : 'right'
    return
  }
  // Control and Command together belong to the window, such as full screen.
  if (__BRANDED__ && e.metaKey && e.ctrlKey) return
  if (e.altKey) {
    if (!e.shiftKey && (e.code === 'KeyB' || key === 'b')) return 'details'
    if (!e.shiftKey && e.ctrlKey && key === 'u') return 'unread'
    return
  }
  if (key === '/' || key === '?' || e.code === 'Slash') return 'shortcuts'
  if (e.shiftKey) {
    if (key === 'i' && e.metaKey) return 'details'
    return ({ f: 'search', m: 'apps', n: 'group', u: 'unread' } as const)[key as 'f' | 'm' | 'n' | 'u']
  }
  if (/^[1-9]$/.test(key)) return Number(key)
  if (__BRANDED__ && key === 'd') return 'dictate'
  const map = {
    k: 'search',
    n: 'create',
    ',': 'settings',
    f: 'find',
    b: 'sidebar',
    l: 'focus',
    '[': 'back',
    ']': 'forward',
  } as const
  if (Object.hasOwn(map, key)) return map[key as keyof typeof map]
}

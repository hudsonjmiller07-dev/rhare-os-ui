import type { Plugin } from 'vite'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// The owner's name for this installation. It is applied while building, so the
// shared source keeps its original text and upstream updates merge cleanly.
// Set RGOS_BRAND=off to build the original for the shared browser tests.
export const branded = process.env.RGOS_BRAND !== 'off'
export const brandName = branded ? 'Rhare OS' : 'RGOS'

// Only the standalone name. Never RGOS_ settings, X-RGOS- headers or
// RGOSMac identifiers, which the worker and app rely on.
const visible = /(?<![\w./-])RGOS(?![\w/-])/g
export const rename = (text: string) => text.replace(visible, brandName)

// The color of an open chat on a phone, from its splash screen to its status bar.
export const ground = '#161616'
// iOS drops its splash screen as soon as the page arrives and shows a blank
// screen, white on a phone in light mode, until the page paints. A stylesheet
// in the head holds that paint back, and so does an empty page. So the page
// brings its own color and an invisible picture, which React replaces, and
// loads the stylesheet after them. The app itself still waits for it. The saved
// theme needs a script file, because the page allows no inline scripts.
const firstPaint =
  '<script src="/theme.js"></script>\n' +
  `    <style>html{background:${ground};color-scheme:dark}html[data-theme=light]{background:#fff;color-scheme:light}</style>\n  </head>`

// The day of the last change, for About. Without its history, the day of this build.
function built() {
  try {
    const day = execFileSync('git', ['log', '-1', '--format=%cs'], {
      cwd: fileURLToPath(new URL('.', import.meta.url)),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
    if (/^\d{4}-\d{2}-\d{2}$/.test(day)) return day
  } catch {
    // A release is built from a plain folder.
  }
  return new Date().toISOString().slice(0, 10)
}

const paintFirst: Plugin = {
  name: 'installation-first-paint',
  transformIndexHtml: {
    order: 'post',
    handler(html) {
      if (!branded) return html
      const sheets = html.match(/<link rel="stylesheet"[^>]*>/g) ?? []
      for (const sheet of sheets) html = html.replace(sheet, '')
      const picture = '<svg width="100" height="100" aria-hidden="true"></svg>'
      return html.replace('<div id="root"></div>', `<div id="root">${picture}</div>` + sheets.join(''))
    },
  },
}

export function brand(): Plugin[] {
  const source = fileURLToPath(new URL('./rgos/', import.meta.url))
  const buildTime = Date.now()
  const names: Plugin = {
    name: 'installation-brand',
    enforce: 'pre',
    // Give a newly built release its own entry even for a server, worker
    // or icon-only change. The browser can still reuse all unchanged chunks.
    augmentChunkHash(chunk) {
      if (branded && chunk.isEntry && chunk.name === 'index') return String(buildTime)
    },
    config: () => ({ define: { __BUILT__: JSON.stringify(built()) } }),
    transform(code, id) {
      if (!branded) return
      const file = id.split('?')[0]
      // After every other stylesheet the entry imports.
      if (file === source + 'main.tsx') code = code.replace(/(import '\.\/navigation\.css'\n)/, "$1import './brand/bots.css'\nimport './brand/auto-update.css'\nimport './brand/theme.css'\nimport './brand/shell.css'\nimport './brand/chat.css'\nimport './brand/dialogs.css'\nimport './brand/panels.css'\nimport './brand/connect-apps.css'\nimport './brand/connect-card.css'\nimport './brand/vault-box.css'\nimport './brand/bot-messages.css'\nimport './brand/links.css'\nimport './brand/about.css'\nimport './brand/edit-bot.css'\nimport './brand/desktop.css'\nimport './brand/hold.css'\nimport './brand/phone-match.css'\n")
      if (file === source + 'theme.ts') code = code.replace("'#111214'", `'${ground}'`)
      if (file.startsWith(source) && /\.tsx?$/.test(file)) return { code: rename(code), map: null }
    },
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        if (!branded) return html
        // The sign-in in front of the worker turns away icon requests that carry
        // no cookies, so the Home Screen icon travels inside the page.
        const icon = readFileSync(new URL('./rgos/brand/public/apple-touch-icon.png', import.meta.url), 'base64')
        const link = 'href="/apple-touch-icon.png"'
        if (!html.includes(link)) throw Error('The Home Screen icon link is missing from index.html.')
        return rename(html)
          .replace('src="/main.tsx"', 'src="/brand/launch.ts"')
          .replace('#121212', ground)
          .replace(link, `sizes="180x180" href="data:image/png;base64,${icon}"`)
          .replace('</head>', firstPaint)
      },
    },
  }
  return [names, paintFirst]
}

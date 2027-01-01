// Render the same Lucide mark as the RGOS header at Home Screen icon sizes.
import { chromium } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Layers2 } from 'lucide-react'

const dir = fileURLToPath(new URL('./public/', import.meta.url))
await mkdir(dir, { recursive: true })
const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage()
  for (const [file, size] of Object.entries({
    'icon-192': 192,
    'icon-512': 512,
    'icon-maskable-512': 512,
    'favicon-32': 32,
    'apple-touch-icon': 180,
    'badge-72': 72,
  })) {
    const logo = renderToStaticMarkup(
      createElement(Layers2, { size: Math.round(size * 0.62), strokeWidth: 2.45, color: 'white' }),
    )
    const background = file === 'badge-72' ? 'transparent' : '#1e1e22'
    await page.setViewportSize({ width: size, height: size })
    await page.setContent(
      '<style>body{margin:0;display:grid;place-items:center;height:100vh;background:' +
        background +
        '}svg{transform:rotate(-10deg)}</style>' +
        logo,
    )
    await page.screenshot({ omitBackground: true, path: dir + file + '.png' })
  }
} finally {
  await browser.close()
}

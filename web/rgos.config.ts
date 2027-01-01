import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { buildManifest } from './src/pwa/manifest'
import { brand, branded, brandName, ground } from './rgos.brand'

const fromWeb = (path: string) => fileURLToPath(new URL(path, import.meta.url))
// The portable RGOS build uses its own app colors without the upstream desktop stylesheet.
const background = branded ? ground : '#121212'
const manifest = buildManifest({ dark: background, light: '#ffffff' })

export default defineConfig({
  root: fromWeb('./rgos/'),
  publicDir: fromWeb(branded ? './rgos/brand/public' : './rgos/public'),
  resolve: { alias: { '@': fromWeb('./src') } },
  build: {
    outDir: fromWeb('../rgos/dist'),
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/node_modules/marked/')) return 'markdown'
          if (id.includes('/node_modules/react-dom/')) return 'react-dom'
        },
      },
    },
  },
  define: { __RGOS_VERSION__: JSON.stringify(appVersion()), __BRANDED__: JSON.stringify(branded) },
  plugins: [
    brand(),
    react(),
    tailwindcss(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'service',
      filename: 'sw.ts',
      injectRegister: false,
      registerType: 'prompt',
      includeManifestIcons: false,
      useCredentials: true,
      manifest: {
        ...manifest,
        name: brandName,
        short_name: brandName,
        description: 'Conversations with your personal team of bots.',
        theme_color: background,
        background_color: background,
        shortcuts: [],
      },
      injectManifest: {
        globPatterns: [
          'index.html',
          ...(branded ? ['theme.js'] : []),
          'assets/*.{js,css,woff2,svg}',
          'icon-*.png',
          'badge-72.png',
          'apple-touch-icon.png',
        ],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
      },
    }),
  ],
})

// The portable config reuses the build block and everything below it.
// Only the version label is compiled into the client.
function appVersion() {
  const fs = process.getBuiltinModule('node:fs')
  const source = fs.readFileSync(fromWeb('../rgos/mac/Info.plist'), 'utf8')
  const release = source.match(/<key>CFBundleShortVersionString<\/key>\s*<string>(\d+(?:\.\d+){0,2})<\/string>/)?.[1]
  const build = source.match(/<key>CFBundleVersion<\/key>\s*<string>(\d+)<\/string>/)?.[1]
  if (!release || !build) throw Error('Check the RGOS release and build in mac/Info.plist.')
  return brandName + ' ' + release + ' (build ' + build + ')'
}

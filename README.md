# Rhare OS · UX/UI

The look and screens of Rhare OS: every page, panel, stylesheet, icon and brand asset of the app, copied from the live version (`9b18521`, Jan 1, 2027). This is an export for design and front-end work. The worker that stores chats and talks to the bots is not part of it.

## What is here

| Path | What it holds |
|---|---|
| `web/rgos/` | The app's screens as React components (`*.tsx`) with one stylesheet each (`*.css`). `main.tsx` is the entry, `chat.tsx` the conversation, `styles.css` the shared base. |
| `web/rgos/brand/` | The Rhare layer: colors (`theme.css`), wordmark (`mark.tsx`), shell, chat, dialogs, panels and the phone layout. Loaded after the shared styles. |
| `web/rgos/brand/public/`, `web/rgos/public/` | App icons and the first-paint theme script. |
| `web/rgos/assets/` | The Geist font, provider logos and their licenses. |
| `web/rgos.brand.ts` | Applies the Rhare OS name and first-paint color while building. |
| `web/src/` | The API client types and the install-as-app (PWA) pieces the screens use. |
| `web/rgos/*-smoke.mjs` | Browser checks for each screen. They describe the expected behavior but need the full Rhare OS worker to run. |
| `rgos/DESIGN.md` | The interaction review and acceptance checks behind the design. |
| `rgos/server/` | Seven small shared helpers the screens import. Nothing else from the worker. |
| `rgos/mac/Info.plist` | Read only for the version label shown in About. |

## What changed since the last export

See `CHANGES.md` for the list, phone and desktop, with the files to look at.

## Build it

Node.js 24 or newer.

```sh
cd web
npm install
npm --prefix rgos install
npm run build
```

The built app lands in `rgos/dist`. It needs a running Rhare OS worker to sign in and show data, so on its own it is for reading, restyling and building, not for use.

Set `RGOS_BRAND=off` before building to get the unbranded original.

## License

Apache License 2.0. See `LICENSE`, `NOTICE` and `THIRD_PARTY_NOTICES.md` for the upstream credits this export keeps.

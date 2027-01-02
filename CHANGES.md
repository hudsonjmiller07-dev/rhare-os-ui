# What changed in the UX/UI

Export of Jan 1, 2027 (`9b18521`). The one before was Dec 31, 2026 (`6a069af`). Newest first.

## Phone

- **Swipe back from a chat.** iOS already animates the edge swipe, so the app no longer plays its own slide on top of it. The chat used to flash back for a moment. `web/rgos/brand/` phone layout and `panels.tsx`.
- **Voice messages.** Hold-free recording with cancel, send without review, and paste-to-edit. Words appear while you talk, the newest ones in the bot's color. The microphone is requested once per app opening. `chat.tsx`, the composer files and `live-speech` pieces.
- **Message box with the keyboard open.** 18 points from each side and closer to the keyboard.
- **A chat no longer jumps back** when scrolled right after opening. `brand/rows.tsx`, `chat.tsx`.
- **Phone back and list/chat split**, unread dots on avatars, pinned bots.

## Desktop

- **Model button next to the microphone** with the exact models each subscription reports, per chat, and proof of which model answered.
- **Usage dials** in the sidebar and a cleaner usage section in Settings.
- **Working line** under a bot's name while it works, in plain words.
- **Each device keeps its own place**: sidebar width, open chat and panels are remembered per device.

## Both

- **Update button.** Every device shows Update when a new version is in; tapping it on one device updates the others. A blue dot marks it in Settings. `brand/auto-update.ts`, `brand/handover.ts`, `brand/release.ts`.
- **Connect apps** gallery and flow, with service logos. `connections.tsx`.
- **Vault**: key icon, import keys from a file.
- **Alerts survive updates** on the phone.
- **Rhare brand layer** stays separate in `web/rgos/brand/`. Build with `RGOS_BRAND=off` for the unbranded original.

## Known, being worked on

- Cold start on the phone: a reload at launch when a newer version exists, and no startup image.
- Pinned bots wrap onto a second row when the desktop sidebar is dragged narrow.
- iOS shows its own accessory bar above the keyboard in a Home Screen web app.

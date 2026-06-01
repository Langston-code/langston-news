# Langston News

A native macOS desktop reader that brings **The Economist**, the **Financial Times**, and **Bloomberg** into one clean, distraction-free reading surface. Pick a source, browse the latest headlines, and read the full article in a consistent, typographically calm layout — no pop-ups, no autoplay video, no tab-juggling.

Built with Electron and packaged as a distributable macOS app.

## Features

- **Three sources, one feed** — aggregates The Economist, FT, and Bloomberg via their RSS feeds into a unified, browsable headline list.
- **Clean reader mode** — uses [Mozilla Readability](https://github.com/mozilla/readability) (the engine behind Firefox's Reader View) to extract and present just the article text.
- **Reads with your subscriptions** — manages a real signed-in session per outlet so full subscriber articles render in-app, using your own paid access (not paywall workarounds).
- **Trending & categorized** — a live "Trending Now" panel of recurring topics across feeds, plus automatic sorting into categories (Business, Technology, Politics, World, and more).
- **Search & keyboard-driven** — full-text search across headlines, arrow-key navigation, number keys to jump categories, Enter to open.
- **Light & dark themes** — toggleable from the toolbar.

## Architecture

The app follows Electron's recommended security model. The renderer (UI) has no direct access to Node.js or the system; a small `preload.js` uses `contextBridge` to expose a tight, explicit IPC API, and all privileged work (feed fetching, authentication, opening external links) runs in the main process behind that boundary.

```
Renderer (UI, sandboxed)
        ⇅  contextBridge — whitelisted IPC
Main process (Node.js)
        ├─ rss-parser            → fetch & parse feeds
        ├─ Readability + jsdom   → reader-mode extraction
        └─ per-outlet sessions   → authenticated article access
```

## Stack

Electron · Node.js · `@mozilla/readability` · `jsdom` · `rss-parser` · `electron-builder`

## Develop

```bash
npm install
npm start          # run in development
npm run build      # package a macOS (.dmg) build via electron-builder
```

## Notes

Personal project, built for my own daily reading. Not affiliated with The Economist, the Financial Times, or Bloomberg; it accesses content through subscriptions held by the user.

## License

MIT

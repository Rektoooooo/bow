# Handoff — 2026-11-28 — Widevine, pages that can't load, Local Network, and 0.2.2

Previous handoff: `2026-11-28-moving-macs.md`. Open work: `tasks/todo.md` ("Fixes (2026-11-28 …)", "Widevine").

## Why

The user moved to a new MacBook (one macOS account, Node from fnm; CLAUDE.md "The Macs") and hit two things on 0.2.1:
- A dev server on another Mac (`http://192.168.0.7:3000`) stayed white in Bow but loaded in other browsers.
- F1 TV live said "Video error (TM307)", later "(TM5000)".

## What changed (PRs #3 and #4, both merged)

- **Pages that can't load say why** (`loadErrors.ts`, `loadErrorPage.ts`, check-load-errors). Electron has no error
  pages, so every failed load was white. Bow fills Chromium's own error document, so Reload, Try Again and Back act on
  the real address; the tab records the failed address. Tips: Local Network for an unreachable address, "check that it
  is running" for a refused local one.
- **Local Network** (macOS 15+). Bow was never asked (macOS's rule for its bundle id: MulticastPreferenceSet false)
  and got ERR_ADDRESS_UNREACHABLE; its executables shared Electron 44.9.3's build UUIDs with the dev Electron.app,
  which was allowed (TN3179: "may behave weirdly"). Now: `NSLocalNetworkUsageDescription`, and packaging gives every
  executable its own UUID (`tools/build-uuids.mjs`, the packager's afterExtract hook in the new `tools/package-mac.mjs`).
- **Widevine** (`widevine.ts`, check-widevine). castLabs' Electron 44.9.3+wvcus; Google's module downloads on the
  first start. F1 TV's licence server refused castLabs' development signature (DEVELOPMENT_CERTIFICATE_NOT_ALLOWED,
  found in the player's worker messages), so packaging adds castLabs' production VMP signature (EVS, the owner's own
  account) before Apple's; the plain Bow Helper gets `disable-library-validation` on top of the defaults. F1 TV live
  played in a test run with it.
- check-overlay's capture checks follow the screen's scale (they failed on the MacBook's Retina display).

## Releasing 0.2.2 (done: v0.2.2 published from the MacBook on 2026-11-28, with the notes below plus pinch zoom)

The Developer ID key came over from the older Mac as a .p12 (into the login keychain, see `tasks/lessons.md`), and
the notarytool profile was saved again. The steps, for the next release on a Mac that lacks something:
1. `git pull`, `npm install`, then `node node_modules/electron/install.js` (castLabs' zip into the Electron cache).
2. castLabs EVS once: `python3 -m venv ~/.local/share/castlabs-evs && ~/.local/share/castlabs-evs/bin/pip install
   castlabs-evs`, then `~/.local/share/castlabs-evs/bin/python -m castlabs_evs.account reauth` (the owner types the
   account name and password). The release stops without it.
3. `npm run release`, then `node e2e/check-package.mjs` on the release build (it checks the production Widevine
   signature too).
4. Ask the owner, then publish v0.2.2 with the three files and the notes below. Installed 0.2.1 copies update
   themselves; the first start of 0.2.2 downloads Widevine (a few seconds) and macOS may ask about the local network.

### Draft release notes

> Watch F1 TV, Netflix and other protected video, and see why a page didn't load.
>
> ## Install
> Download **Bow-0.2.2-arm64.dmg** below, open it and drag Bow to Applications. Bow is signed and notarized by Apple.
> It needs a Mac with Apple silicon (M1 or newer) and macOS 13 or later. Already on 0.2.1? Bow updates itself: the
> sidebar says **Update ready** once it has downloaded.
>
> ## What's new
> ### Protected video
> - Sites with protected video play now: F1 TV (live too), Netflix, Disney+, Spotify on the web. On its first start
>   Bow downloads Google's Widevine module, like Chrome does, which takes a few seconds.
>
> ### Pages that don't load
> - A page that can't load says why instead of staying white: the site, the reason, and Try Again.
> - Reload, Try Again and Back work on the page that failed, and the sidebar shows its address.
>
> ### Devices on your network
> - macOS asks before Bow reaches devices on your network (a development server on another Mac, a NAS, a printer).
>   If such a page stays unreachable, turn on Bow in System Settings › Privacy & Security › Local Network; the page
>   now says so too.

## Watch out

- Not verified live: the Local Network question in a Developer ID build, and an update from 0.2.1 to 0.2.2. Check both
  on the first 0.2.2 install.
- A Bow signed with anything but the Developer ID (ad hoc, Apple Development) is another program to macOS: its
  Keychain item for cookies and Bow Passwords asks for the Mac's password once, permissions are asked again, and it
  does not update itself. Install a real release over it to get back.
- castLabs trails upstream Electron by about a month; updating Electron means the matching `+wvcus` tag, and the first
  package after it uploads the framework to EVS once (195 MB).
- e2e never sees macOS privacy (Local Network) or the licence server's verdict: an app started from a shell gets the
  shell's permissions, and only production licence servers check the VMP signature (tasks/lessons.md).

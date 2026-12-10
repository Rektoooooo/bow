# CLAUDE.md — Bow (formerly Sidebar Browser)

An Arc-style desktop browser in Electron + TypeScript, built after studying Arc 1.170.0 with REA.
Public repo: https://github.com/Rektoooooo/bow

## Start here

1. Read the newest file in `.handoffs/` (`2026-11-28-widevine-local-network.md`: Widevine with castLabs' production
   signature, pages that can't load, Local Network, 0.2.2 prepared; then `2026-11-28-moving-macs.md`: password export,
   extensions from a backup, self-closing pages, Spaces kept apart, 0.2.1; then `2026-11-03-chrome-gaps.md`: downloads, sign-in popups, Chrome-like form
   memory, Bow Passwords beyond tabs, HTTP sign-in, certificate warnings, Widevine still to do; then
   `2026-10-29-passwords.md`: onboarding v2 and 0.1.1, Google sign-in, Bow Passwords, Favorites per Space; then `2026-10-28-night.md`: open source, releases, auto-update, sleeping tabs,
   speed; then `2026-10-27-arc-polish.md`, `2026-10-27-multiple-windows.md`, `2026-10-26-arc-look.md`,
   `2026-10-26-arc-parity.md` and the oldest).
   They have the history, decisions, how the look is measured, status and next steps.
2. Arc research: `docs/research/arc-findings.md` (text), `docs/research/arc-data-model.md` (how Arc stores the
   sidebar and archive on disk) and `docs/arc-teardown.html` (feature map, all 54 features, with what is built here).
3. Reverse-engineering tools and how to resume the Ghidra pass: `docs/research/reverse-engineering-setup.md`.
4. Open work: `tasks/todo.md`.

## Commands

```bash
eval "$(fnm env --shell bash)" && fnm use   # the MacBook, agent shells: Node 24 from .nvmrc
source ~/.nvm/nvm.sh && nvm use   # the older Mac's Arc account only: Node 24 from .nvmrc
npm install
npm start            # build + open the browser
npm test             # Vitest unit tests (pure state rules, ranking, importers)
npm run e2e          # build + drive the real app: check-app, check-overlay, check-extensions, permission-check,
                     # check-motion (layout changes glide instead of jumping), check-live-folders (local feed + fake
                     # GitHub via --github-origin), check-performance (331-tab sidebar redraws within a frame),
                     # check-windows (⌘N, a Space and selection per window, restart restores every window),
                     # check-privacy (the privacy report, HTTPS-only mode, forgetting a profile's site data on quit),
                     # check-tab-sleep (a page off screen sleeps, its renderer ends, it wakes scrolled where it was;
                     # Sleep Tab, Keep Awake, Sleep Other Tabs, Task Manager; the minute timer's measuring; the
                     # reload offer for a heavy page that cannot sleep),
                     # check-backup (export, restore by replacing or adding, unsafe files refused),
                     # check-sync (two copies of Bow sync through one folder: join, both ways, stop),
                     # check-google-sign-in (Google's sign-in pages get Safari's user agent in headers, scripts and
                     # their frames, no brand headers, Google serves its current sign-in; a Google frame in another
                     # site and other sites keep Chrome's; after Google's refusal page the sign-in starts again under
                     # Electron's own name with the lighter sign-in; needs the network),
                     # check-widevine (castLabs' Electron; the first start downloads Google's Widevine module, a
                     # tab gets com.widevine.alpha, a restart keeps it; needs the network; every other check skips
                     # the download via BOW_E2E_SKIP_WIDEVINE),
                     # check-passwords (Bow Passwords: the save prompt, the list under a field, filling, form memory,
                     # Library › Passwords, CSV import, a restart, a vault that can't be opened; mock keychain),
                     # check-onboarding (the first-start onboarding in its own window: scenes, keys, real imports
                     # from a made-up home folder via --import-home (e2e/fixtures/importHome.mjs), a color, the
                     # tour, the defaults, replay from Help, fits a 760 × 520 window, no dashes in its text),
                     # check-downloads (the downloads card, quarantine mark, views a file link opened close again),
                     # check-popups (sized window.open keeps window.opener in tabs, Peek and Little Windows),
                     # check-fullscreen (a page's own fullscreen covers the whole window; Escape, the green button
                     # and another tab end it; in the background the window keeps its size, no fullscreen desktop),
                     # check-self-closing (a page that calls window.close() closes its tab, Peek or Little Window,
                     # a pinned one unloads; sleeping and quitting keep every tab; a start with one selected),
                     # check-http-sign-in (the card for sites that ask for a username and password),
                     # check-certificates (a self-signed site gets the warning page and card; HTTPS-only falls back),
                     # check-load-errors (a page that fails to load says why instead of staying white; Try Again,
                     # Back and Reload around it; a failed frame leaves its page alone),
                     # check-before-unload (a page with unsaved changes asks Leave / Stay on its window for ⌘R, the
                     # heavy page's Reload, ⌘L, links and Back, in tabs, Peek, Little Windows and popups; a pinned
                     # tab's link still opens a Peek after a slow Leave; closing, sleeping and quitting never ask),
                     # check-pinch-zoom (a trackpad pinch zooms a tab's page up to 3×, also after it moves to
                     # another site; the sidebar never zooms),
                     # check-passwords-windows (Bow Passwords in Little Windows, Peek and sign-in popups)
tools/e2e-remote.sh m1 start [check-<area>]  # the same on the older Mac over SSH (see The Macs), detached in tmux, so
                     # the MacBook stays free; status (each check's line so far), pull (log + screenshots →
                     # e2e/output/remote), stop. Sends only what git tracks; ssh to it runs outside the agent sandbox
node e2e/window-shot.mjs --open  # after npm run package: Bow on the sample profile, for the README's hand-taken
                                 # screenshots (docs/screenshot-*.png); without --open: the views → e2e/output/readme-shots
node e2e/arc-compare.mjs   # side-by-side crops with the user's Arc screenshots (reference/, local only) → e2e/output
npm run package      # release/Bow-darwin-arm64/Bow.app (ad-hoc signed, git-ignored); tools/package-mac.mjs runs the
                     # packager, whose afterExtract hook gives Electron's executables build UUIDs of their own
                     # (tools/build-uuids.mjs: macOS's Local Network privacy tracks programs by them, TN3179)
npm run release      # release/: Bow-<version>-arm64.dmg (Developer ID, hardened runtime, notarized + stapled), the
                     # updater's Bow-<version>-arm64.zip and update-darwin-arm64.json; upload all three to the release
                     # (needs the keychain's Developer ID certificate, the notarytool profile "bow-notary" and castLabs
                     # EVS signed in, for Widevine's production signature; see Widevine below). The
                     # disk image's window is ours (tools/make-dmg.sh: picture, icon places, Bow's disk icon); Finder
                     # lays it out, so the first run asks once to let the terminal control Finder
node e2e/check-package.mjs # checks that packaged app (Info.plist, menu, links from other apps)
tools/make-icon.sh   # redraws build/icon.icns from tools/make-icon.cjs (our own icon design)
tools/make-dmg-background.sh  # redraws build/dmg-background.tiff, the download window's picture (layout in
                              # tools/dmg-layout.cjs); light, because Finder draws its icon labels in black
```

`npm run e2e` runs the real app in the background (`e2e/background.mjs` → `src/main/backgroundTesting.ts`: no Dock
icon, invisible windows that never take the focus and let clicks pass), so the Mac stays usable during a run; every
check imports `./background.mjs` first. `BOW_E2E_FOREGROUND=1 node e2e/check-<area>.mjs` shows the windows to watch
a check. Checks drive pages through Chromium's DevTools protocol; window focus is simulated for the app's own
bookkeeping (focus/blur events, `isFocused`). Each run uses throwaway `--user-data-dir` folders under
`e2e/output/`, so the real state in `~/Library/Application Support/Sidebar Browser/` is never touched (the app was
renamed Bow on 2026-10-27; `main.ts keepDataFolder` keeps the folder's first name, and the bundle id stays
`io.github.rektoooooo.sidebar-browser`; `npm start` and the packaged app share the folder).
Playwright's `dragAndDrop` and `click` on links that open a Peek hang in Electron; see `tasks/lessons.md`.

## Architecture rules (keep them)

- **Pure core.** `state.ts`, `spaces.ts`, `split.ts`, `tree.ts`, `windows.ts`, `autoArchive.ts`, `commandBar.ts`,
  `history.ts`, `layout.ts`, `migrate.ts`, `backup.ts`, `sync.ts` and the Arc importers take data in and return a
  changed copy. No Electron, no
  `Date.now()` inside; `now` is a parameter. Return the *same object* when nothing changed.
- **Data model** (`src/shared/types.ts`, version 5) follows Arc's: every sidebar object is an item; order lives only
  in ordered id lists (Space Favorites, Pinned and Today, folder and split children). No parent pointers.
  A saved-shape change needs a version bump and an upgrade step in `migrate.ts`.
- **One way to change state.** Only `applyChange()` in `src/main/browserCore.ts` replaces the state; it saves, calls
  `syncTabViews()`, keeps floating layers (overlay, Peek) on top and pushes state to the sidebar. Runtime facts that
  are not saved (loading, sound, downloads, media, sidebar peek) go out separately as `RuntimeState`.
- **Several main windows** (⌘N, `mainWindows.ts`). The focused window's Space and selection are the usual
  `activeSpaceId` / `selectedTabIdBySpace`, so every pure function acts on "the focused window"; the other windows'
  are parked in `otherWindows` and swapped in on focus (`windows.ts`). Each sidebar gets the state projected for its
  window. `getWindow()` is the last focused main window (never `BrowserWindow.getFocusedWindow()`). A page view has
  one parent: it stays with the window that shows it, another window shows "Open in another window" (Notes and
  Easels follow the same one-window rule). The overlay, Peek and status bubble move to the focused window when they
  open. Each window also has its own sidebar (shown or hidden, width), collapsed Pinned sections and open folders,
  like Arc's StorableWindows; a new window takes the last closed window's sidebar. Items can be dragged from one
  window's sidebar into another's: sidebar items move with pointer events, not the system's drag and drop
  (`dragDrop.ts`; the user could not pick a tab up with the system's), and a release over another window goes to
  main (`dropItemInOtherWindow` → `handOverDrop` → that sidebar drops at the same spot).
- **Actions.** The sidebar sends one `BrowserAction` (`src/shared/actions.ts`) on one channel; `ipc.ts` checks every
  field (`parseAction`) and only from our own pages; `actionRunner.ts` runs it. Menu items live in `appMenu.ts`
  (accelerators = Arc's shortcuts) and `appMenuCommands.ts`; the Command Bar's actions reuse them.
- **Reconcile.** `syncTabViews()` (`tabViews.ts`) makes the web views match the state. Views are lazy: a tab gets a
  `WebContentsView` the first time it is shown, in its profile's session partition (`profiles.ts`). Pages unused for
  "Sleep unused tabs after" (default 30 min; a page whose process holds 1 GB or more: 5 min, measured every minute by
  `tabSleepController.measureAwakePages`, which leaves out pages sharing a process; `tabSleep.ts` decides; pages in
  use never, Favorites only with "Keep Favorites awake", off by default since 2026-11-30) sleep:
  `sleepTabView()` keeps the back/forward list with Chromium's page state and closes the page; the next view for that
  tab restores it (`navigationHistory.restore`). The same measuring feeds each tab's tooltip ("Memory: 640 MB",
  `RuntimeState.pageMemoryMegabytes`), and a page that never sleeps (in use, kept awake, "Never";
  `tabSleep.findTabsThatNeverSleep`) and holds 2 GB or more gets the sidebar's notice offering a reload, again only
  after it fell under 1 GB (`heavyPageNotice.ts`, `heavyPages.ts`); Bow never reloads a page by itself. Bow's own helpers in pages keep nothing that grows (a busy chat-like page measured flat, 2026-11-30). Saves are throttled (`STATE_SAVE_DELAY_MS`, flushed at `will-quit`)
  and the state push to the sidebars is coalesced per event-loop turn (a sidebar command flushes it first).
- **Floating UI** lives in one transparent overlay view (`overlay.ts` / `overlayController.ts`, pages in
  `src/overlay`): Command Bar, Library, site controls, Find, the Peek frame. Peek's page is its own view above it
  (`peek.ts`). Little Windows are separate windows (`littleWindow.ts`, bar page in `src/little`). The onboarding is
  a window of its own too (`onboardingWindow.ts`, page in `src/onboarding`, preload `onboardingPreload.ts`): at the
  first start the browser window stays hidden until it ends; Help › Welcome to Bow… opens it again. Its imports read
  first and count (`prepareArcImport` / `prepareBrowserImport`), then bring only the chosen parts
  (`applyArcImport` / `applyBrowserImport`); the File menu runs the same two steps with every part. A browser with
  several profiles (Dia keeps each space as one) comes over all at once, each profile as its own Space with its own
  Bow profile (`bookmarkImport.ts addProfilesAsSpaces`, `applyProfileImports`, the onboarding's `profilesImport.ts`). The browsers'
  logos ship in `src/onboarding/browser-logos/` (sources in its `SOURCES.md`). At the first start a see-through
  intro window (`onboardingIntro.ts`, page `src/onboarding/intro.*`) grows a glow into the onboarding window's place;
  the page's entrance waits for `onboarding:shown`. Window fades go through `windowFade.ts`, which does nothing in
  the e2e background mode (windows stay invisible).
- **Bow Passwords** (Electron has no password manager): one vault per profile, outside the state
  (`passwordVault.ts`: `<userData>/Passwords/<profile>.vault`, the whole JSON encrypted with safeStorage, key in the
  Keychain; a vault that can't be opened is never written; rules in `passwords.ts`, `formMemory.ts`,
  `passwordCsv.ts`). The save prompt (`passwordOffers.ts`, overlay panel `savePassword`, never holds the password) comes
  after a typed sign-in goes through; the list under a field is its own small view (`autofillPopup.ts`, page
  `src/autofill`), never focused, always inside the page's own area, and holds login ids only (the password is read at
  the pick). Form memory: `formMemoryRecorder.ts`. Library › Passwords: `passwordsLibrary.ts` / `passwordsView.ts`;
  Show, Copy password and Edit go through `passwordAuth.ts` (macOS's Touch ID or password prompt, unlocked 5 minutes,
  fails closed). Import: `passwordImport.ts` (CSV from the Library, File › Import From Browser, the onboarding).
  Export (the way to another Mac, whose Keychain lacks this one's key): `passwordExport.ts`, Library › Passwords ›
  Export passwords… for the shown profile: Touch ID first, Chrome's CSV (`buildPasswordsCsv`, which the import reads
  back unchanged), file mode 0600, a closing sheet saying it is not encrypted; only the profile id crosses IPC.
  Importing from Arc and the other Chromium browsers reads their saved passwords directly (`chromiumPasswords.ts`
  reads each profile's `Login Data`, `chromiumPasswordCrypto.ts` decrypts it, `chromiumPasswordsImport.ts` asks macOS
  once for the browser's "<Name> Safe Storage" Keychain secret and merges into the right profile's vault; it is one more
  part of the import, "Passwords"); under the mock keychain e2e uses `BOW_E2E_IMPORT_KEYCHAIN_SECRET` (e2e/background.mjs)
  instead of the Keychain, and Safari and Firefox keep the CSV way.
  It serves every page in `pageHosts.ts`: tabs, the Peek page, Little Window pages and sign-in popups opened from them
  (registered on their opener's `did-create-window`); the list sits over the page in whichever window holds it. The
  save offer is the overlay card for tabs (and for a popup opened from a tab, shown when the popup closes), and a
  native sheet for Peek (the overlay draws its frame) and Little Windows. Private Little Windows get nothing.
  Form memory remembers the 12 known kinds and, like Chrome's autocomplete, any other plain text field by its own name
  (`fieldKeyFor` in the helper; vault entries `{ kind: "field", field: "<key>" }`, which 0.2.0 skips one by one), offered
  on any site with the same field name. Never: passwords, sign-in names, card or code fields and values, search boxes,
  `autocomplete="off"` fields or forms, secrets and security answers (deny words). Sending is noticed for any form.
  Backups and Sync leave passwords out (another Mac can't decrypt them). e2e runs set `BOW_E2E_MOCK_KEYCHAIN`
  (e2e/background.mjs), so tests use Chromium's mock keychain and never touch the real Keychain; under it the Library
  skips Touch ID (no real vault can be opened with the test key).
- **Downloads** (`downloads.ts`): saved into the chosen folder with a unique name, marked with macOS's quarantine
  attribute (Electron does not add it; without it Gatekeeper never checks a downloaded app), shown on the sidebar's
  downloads card (`RuntimeState.downloadCard`, hides 60 s after the last one ends) and in Library › Downloads. A tab,
  Peek, Little Window or popup Bow opened *for a link* whose first load became a download goes away again
  (`linkDownloads.ts`; a ⌘T tab or a typed address stays).
- **New windows** (`windowOpenRule.ts`): a sized `window.open` becomes a real popup window in the same session with
  `window.opener` (sign-in popups post their result back), from tabs, Peek and Little Windows alike; other new windows
  become tabs (a Shift-click from a tab: a Peek). Bow learns of each popup through its opener's `did-create-window`.
- **Prompts for the page** (overlay cards in the focused main window, queued like the permission prompt):
  `httpSignIn.ts` answers `app.on("login")` for tab and Peek pages (sites and proxies that ask for a username and
  password; a saved login is filled by main and never reaches the overlay; new credentials are saved only when the
  site did not ask again); `certificateErrors.ts` turns a tab's certificate failure into our warning page
  (`src/certificate/`, Try Again) plus a card with Back to Safety / Visit Anyway (host + certificate fingerprint,
  this run only; `httpsOnlyController.ts` decides first for pages it upgraded). Any other failed load of a tab's page
  (a dev server that is down, a LAN device macOS's Local Network privacy keeps Bow from) shows why: `loadErrorPage.ts`
  writes `loadErrors.ts`'s page into Chromium's own error document, never a page of ours, so Reload, Try Again and
  Back act on the real address (Electron has no error pages; it used to be white). `unresponsivePages.ts`: a native
  Wait / Close Page sheet for a hung tab. `beforeUnload.ts`: a page whose `beforeunload` asks to stay (unsaved
  changes) gets a native Leave / Stay sheet on the window that holds it (tab, Peek, Little Window, popup); without it
  Electron cancelled ⌘R, typed addresses, links and Back silently. Electron reads the answer before the event returns,
  so this one sheet is `showMessageBoxSync` (e2e runs stub it). A Leave counts as the user's input (`tabViews.ts`), so
  a pinned tab's link still opens a Peek. Bow's own closing (tab, Peek, Little Window, sleep, quit) uses
  `webContents.close()`, which never runs `beforeunload`; while quitting, a popup's page is let go without a sheet
  too (a Stay would leave Bow half quit).
- **Render from state.** `src/renderer/sidebar.ts` redraws the sidebar and toolbar on every state; redraws wait while
  a drag is in progress.
- **Constants** live in `src/shared/settings.ts` with a comment on where each value comes from (measured from Arc,
  Arc's help center, or "our choice").
- **Channel names** live in `src/shared/ipcChannels.ts` and `src/shared/overlay.ts`. Sandboxed preloads cannot import
  our files, so they repeat the names typed as `typeof …` (the build fails on a mismatch).
- **Extensions.** `extensionList.ts` (pure, `BrowserState.extensions`, per profile) says what should run;
  `extensionHost.ts` makes each profile session match it on every state change (`onStateChanged`) and loads before
  the first page at startup. Electron runs content scripts and MV3 service workers; `electron-chrome-extensions`
  (MIT since 4.10.0, pinned; 4.9 and older are GPL with a license check) adds tabs, popups and context menus. Its
  `api` is private in the typings; we call `api.browserAction.activateClick` for our own toolbar menu. Test
  extensions are synthetic (`e2e/fixtures/`), never copied from a real profile. Web Store installs and updates are
  our own (`crx.ts` verifies CRX3 signatures, `webStoreInstall.ts` unpacks with `/usr/bin/unzip`, refuses symlinks
  and non-Chrome versions, writes the key so the id stays the Web Store id); copies live in
  `<userData>/Extensions/<id>/<version>/`, are shared by every profile that adds the extension (never downloaded
  again into a folder a session has loaded), and are deleted only one by one when nothing uses them. A backup only
  *names* extensions (id, profile, on/off): File › Install Extensions from Backup… and the restore question's checkbox
  (off by default) install the Web Store ones again from the Chrome Web Store, verified like Add Extension, after the
  user has seen their names (`backupController.installExtensionsFromBackup`, `extensionsController.addFromWebStoreQuietly`,
  one at a time). Nothing from the file is installed, and never an unpacked folder.
- **Security:** web pages stay sandboxed. Pages get at most these preloads, all in isolated worlds (page scripts see
  nothing new; `permission-check` proves it):
  - `googleSignInPreload.ts`, in every web page session (profiles and private windows), does nothing except on
    https://accounts.google.com: Google refuses to sign in a browser that says it is Chrome but fails desktop Chrome's
    checks ("This browser or app may not be secure", 2026-10-29), and Electron's own name gets an older-looking
    sign-in, so its sign-in pages get Safari's user agent (`GOOGLE_SIGN_IN_SAFARI_USER_AGENT`; a real sign-in went
    through, 2026-11-29) in the request headers, without Chromium's `Sec-CH-UA*` brand headers (`googleSignIn.ts`,
    `signInUserAgent.ts`), and in `navigator.userAgent`. The helper asks main which name to give
    (`SIGN_IN_NAME_CHANNEL`, one sync message); main answers "safari", "electron" or "none" only for a frame on that
    host under a sign-in page in a web session, so header and scripts always agree. A page that reaches Google's
    refusal page (`/signin/rejected`) puts its session on Electron's own name until Bow quits (never back, so no loop)
    and loads where that sign-in began again (the first sign-in address, not Google's redirects, which name the flow).
    Every other site sees Chrome's.
  - `formsPreload.ts` (Bow Passwords), in profile sessions only (never private windows), in every http(s) frame of a
    tab, embedded frames too (tab views set `nodeIntegrationInSubFrames`: Electron loads preloads in subframes only
    with it, and a sandboxed frame still gets no Node.js; many sign-in forms sit in a frame, Apple's does): it reports
    a field only after a real click, Tab or typing, reports sent forms with only allow-listed fields the user typed
    into, and fills only when main sends a login or value. `formsBridge.ts` trusts none of it: only a frame of a page
    registered in `pageHosts.ts` (a tab, the Peek, a Little Window, a sign-in popup) in a profile session, the site taken from the sending frame (never the message), rate limited, payloads
    parsed strictly (`formsMessages.ts`); a fill goes only to the frame that reported the field, by Chromium's frame
    ids, while it is still on the site the list was opened for. A frame's logins are its own site's (Apple's sign-in:
    idmsa.apple.com). To place the list under a field in a frame, main asks each parent frame in turn where its child
    frame sits (`locateFrame` / `frameLocated`; the frame posts a random key to its parent only once the user is in
    one of its fields, and the first post of a key wins). A lying parent can only misplace the list, and it is asked
    on every field focus before the vault is read, so it learns nothing about saved logins. Electron runs no preload
    in a same-origin frame whose first empty window Chromium keeps for the real page (Apple Developer's sign-in): the
    parent's helper handles such a frame's fields as its own (exactly the same origin, by `location.origin`), and it
    never touches a frame before the frame's first page has loaded, which is what makes Chromium keep that window.
    The helper marks its own window, in its isolated world only, with the document it watches, so a frame that has
    its own helper is never handled twice. It puts its listeners back after `document.open()` erases them.
  - `googleSignInPreload.ts` acts in a sign-in page and its own frames on that host only; a Google frame inside
    another site keeps Chrome's user agent in its scripts like its headers do (`usesSignInUserAgent`).
  - Sites asking for a username and password (`app.on("login")`, `httpSignIn.ts`) are answered only for tab and Peek
    pages, through an overlay card; every other request is left to Electron's default refusal. Certificate errors
    (`certificateErrors.ts`) are refused unless the user chose "Visit Anyway" for that host and certificate fingerprint
    in this run (never saved). Downloads get macOS's quarantine attribute.
  - In a profile that has extensions, the extension library's preload.
  The plain `Bow Helper` is signed with `disable-library-validation` (Widevine's Google-signed module loads there);
  the renderers that run pages keep osx-sign's defaults.
  A trackpad pinch zooms web pages (`pinchZoom.ts`: Electron's visual zoom, off by default, is turned on for every web
  contents outside the default session, once at creation); Bow's own pages, all in the default session, never zoom.
  Website permissions are installed per session in `profiles.ts`: `fullscreen` and `clipboard-sanitized-write`
  are allowed, camera, microphone, location, notifications and clipboard reading go to a prompt
  (`permissionPrompts.ts`, answers in `BrowserState.sitePermissions` per profile and origin; private windows never
  save), screen sharing goes to macOS's sharing picker (`setDisplayMediaRequestHandler` with `useSystemPicker`),
  everything else and anything from our own pages is refused. Our pages block `will-navigate` and `window.open`, with one exception: a window's
  sidebar page opens the card's two corner pages main asks it for (`cornerMasks.ts`, allowed by window name and
  address only), so they share its process. `e2e/permission-check.mjs` proves it. Keep it passing.
- **Widevine** (protected video: F1 TV, Netflix, Spotify on the web). Stock Electron has none, so Bow runs castLabs'
  Electron (ECS): `package.json` pins `github:castlabs/electron-releases#v<version>+wvcus`, same API, plus
  `components`. `widevine.ts` asks for the module once per start, before the windows (at most
  `WIDEVINE_READY_WAIT_MS`, only once it is installed); the first start downloads it from Google in the background,
  later starts have it at once. e2e runs switch Chromium's component updater off (`keepWidevineOutOfTests`), or
  castLabs' updater would download it into every check's profile on its own. Electron's package has no install
  script; `node node_modules/electron/install.js` fetches castLabs' zip into the Electron cache right away (otherwise
  the first start of Electron does). Packaging (`tools/package-mac.mjs`): the packager downloads from castLabs' releases with their
  checksums, `asarIntegrityDigest: false` (the digest rewrites the Electron Framework binary, which castLabs' VMP
  signature `Electron Framework.sig` covers, and only guards a fuse Bow leaves off), and a signed build gives the
  plain `Bow Helper` (where Chromium runs the module, `CdmServiceBroker`) `disable-library-validation`: under the
  hardened runtime the Google-signed module failed to load ("CreateCdmFunc not available"). Updating Electron means
  the matching `+wvcus` tag; castLabs trails upstream patches by about a month. ECS ships a development VMP signature,
  which only test servers accept: F1 TV's licence server answered "DEVELOPMENT_CERTIFICATE_NOT_ALLOWED" (2026-11-28).
  So packaging asks castLabs EVS for a production one: `tools/package-mac.mjs` packages unsigned, runs
  `castlabs_evs.vmp sign-pkg` + `verify-pkg`, then Apple's signature (osx-sign, same options the packager used, now
  stopping on failure); macOS wants VMP first. EVS is the owner's own free castLabs account, with the tool in
  its own Python environment: `python3 -m venv ~/.local/share/castlabs-evs && ~/.local/share/castlabs-evs/bin/pip
  install castlabs-evs`, then `… -m castlabs_evs.account reauth` (the owner types the password) on any Mac that builds;
  the sign-in is cached there (`BOW_EVS_PYTHON` points elsewhere). A release stops without it; a local package
  without it keeps the development signature with a warning. EVS caches signatures, so only a new Electron uploads
  the framework (195 MB). `npm start` plays F1 TV only after `… -m castlabs_evs.vmp sign-pkg node_modules/electron/dist`
  (again after every reinstall of Electron). `check-package` fails if a stock Electron, a missing signature file or,
  where the EVS tool is installed, a non-production signature slips into the package.
- **Updates** (`appUpdates.ts`): Electron's Squirrel.Mac reads `update-darwin-<arch>.json` from the newest published
  GitHub release (`releases/latest/download/…`, so drafts are invisible to installed apps), downloads the zip, checks
  its SHA-256, size and Developer ID signature, and installs on quit or "Restart to Update". Off for builds from
  source and for `--user-data-dir` runs (tests never reach GitHub); `--update-feed=<url>` points it at a local feed
  (check-package does). A real update was verified by hand on 2026-10-27: a signed 0.1.0 downloaded a signed 0.1.1
  from a local feed and installed it on quit. Never break the feed format: installed apps cannot update past it.
- Build output: `dist/node` (main + preloads, CommonJS) and `dist/web` (sidebar, overlay and Little Window pages,
  ES modules).

## Code style

The owner must be able to explain every line to a reviewer:

- Full descriptive names; no single letters or abbreviations.
- At most two levels of nesting; use early returns.
- No clever one-liners or chained calls on computed values; use named intermediate variables.
- No helper or abstraction before the third repetition.
- Comments explain why, not what. Every file starts with a header: WHY this file exists / Data source / Data flow.
- No magic numbers; name them in `settings.ts` (or at the top of the file) with their source.

## Working with this user

- Once a plan or skeleton is approved, implement it in one go, then build, test, run the app, and report once.
  No per-function explain-back checkpoints (the user asked for this explicitly).
- Commit after every verified step and push only tested code, so GitHub always has a working version (the user
  asked for this, 2026-10-26). Test by the size of the change (the user's choice, 2026-10-27):
  - A small visual change (CSS, how one part looks): build + `npm test` + the one e2e check for that area
    (`node e2e/check-<area>.mjs`, 1–3 minutes), then commit; do not push yet.
  - Before a push: one full `npm run e2e` for the whole batch of commits, not one per commit.
  - A change to the main process, the saved state, IPC, permissions/security or multiple windows: full suite
    before its push, always.
  Run the e2e on the older Mac, not the MacBook (the user's choice, 2026-11-30): `tools/e2e-remote.sh m1 start
  check-<area>` or `tools/e2e-remote.sh m1 start` for the full suite, then `status`. If it is unreachable or swapping
  hard, tell the user and wait instead of running it here. `npm test`, `check-package` and releases stay on the MacBook.
  Before each push, check that no personal data (the user's Arc bookmarks, names, `reference/` screenshots) is staged.
- Still ask before other outward-facing steps (publishing releases, installing new tools).

## Git and GitHub

- `main` tracks `origin` = `https://github.com/Rektoooooo/bow.git` (public).
- Commits in this repo use the repo-local author `Rektoooooo <95218813+Rektoooooo@users.noreply.github.com>`
  (already set in `.git/config`). Do not commit with the machine's global identity, which is a work address.
- Run `gh auth status` first. On the MacBook and on the older Mac's Arc account (below) the only gh account is
  Rektoooooo, so plain `git push` works. On the older Mac's other account, gh has two accounts and the **active one is a work account** that
  must stay active: do not `gh auth switch`; use the personal token per command:

  ```bash
  GH_TOKEN="$(gh auth token --user Rektoooooo)" gh repo view Rektoooooo/bow
  GH_TOKEN="$(gh auth token --user Rektoooooo)" git -c credential.helper= \
    -c 'credential.helper=!f() { echo username=x-access-token; echo "password=$GH_TOKEN"; }; f' push
  ```

## The Macs (gotchas)

Two Macs. Check which one you are on: the clone's folder and `whoami`.

- **The MacBook** (since 2026-11; clone at `~/Developer/bow`): one macOS account, 64 GB RAM, Homebrew at
  `/opt/homebrew`. Node 24 comes from fnm, which `~/.zshrc` loads; an agent's shell does not read that file, so
  `node`, `npm` and `npx` are missing there until a command starts with
  `eval "$(fnm env --shell bash)" && fnm use` (reads `.nvmrc`). There is no nvm. Arc, `reference/`, the Arc backup,
  REA and Ghidra are not on this Mac, so `e2e/arc-compare.mjs` cannot run here. `npm run release` works here (since
  2026-11-28): the Developer ID key is in the login keychain, the notarytool profile "bow-notary" and castLabs' EVS
  tool are set up (0.2.2 was released from here). One account, so the two-account
  `pgrep -u` lesson in `tasks/lessons.md` does not bite here.
- **The older Mac**, two macOS accounts:
  - **The Arc account** (the one that uses Arc and owns Homebrew; clone at `~/Developer/sidebar-browser`):
    Homebrew works. The default `node` is Homebrew 23.10, which Vitest 5 rejects; Node 24 is installed with nvm,
    which the shell does not load. Prefix commands with
    `source ~/.nvm/nvm.sh && nvm use` (reads `.nvmrc`). Arc's real data is here; a full copy is in
    `~/Arc-Backup-2026-10-26/` (personal, never commit it). REA and Ghidra are not installed on this account.
  - **The other account** (where milestone 1 was built): Homebrew belongs to the Arc account, so `brew install`
    fails. Tools live in `~/.local` (Node 24.22.1 first on PATH, JDK 21, Ghidra 12.1.4, REA).
  - 16 GB RAM and swap is often full. Check `sysctl vm.swapusage` before heavy work like a Ghidra import.
  - Since 2026-11-30 it is also the always-on build Mac for the MacBook: `ssh m1` (the Arc account, over Tailscale)
    and `tools/e2e-remote.sh m1 start` run the e2e there in `~/remote-work/bow` (the full suite passed there in 12
    minutes, Electron's windows open from SSH). The owner's rules for it are in `~/.claude/m1-server.md` on the
    MacBook: write only under `~/remote-work`, never touch its `main` tmux session or Claude Desktop, never reboot or
    sleep it, check `uptime` and swap before a run. While it swaps hard it drops off Tailscale; wait instead.
- Screenshots: `e2e/window-shot.mjs` composites window captures, so it works without Screen Recording permission.
- `reference/` (git-ignored) holds the user's Arc screenshots. They show personal bookmarks: never commit them.

## Arc material

Use Arc only to understand behavior. Never copy Arc's code, icons, Lottie files, sounds, videos, shaders, or rule
lists (tidy titles, ad-block list, keepalive list) into this project, and never use Arc's name or logo for it.
One exception, the user's choice (2026-10-29): Arc's app icon is the Arc tile in the onboarding's "Bring your things."
(`src/onboarding/browser-logos/arc.png`), only to name the browser an import comes from, like the other browsers'
logos there.

# Lessons

Rules learned while working on this repo, so the same mistake is not made twice.

## Version control
- **Commit and push after every verified step.** The user wants proper version control on GitHub, not one big push at
  the end (2026-10-26). A step counts as verified when build, unit tests, e2e and the permission check pass.
- Commit as the repo-local author (Rektoooooo noreply). A fresh clone does not have it: set it before the first commit.
- Never stage personal data: the user's Arc bookmarks/titles, their real name, `reference/` screenshots. Grep the
  staged diff before each push.
- Push in its own command, only after reading the suite's summary. Never chain `git push` after a command that
  merely prints the results: on 2026-10-27 a grep of an e2e log (3 FAIL lines, exit 1) and the push ran in one call,
  and a red run went to GitHub. Read the summary, then push.
- A push gets a command of its own too, and its result is read before anything builds on it: on 2026-10-28
  `git push … | tail -1 && npm run release` built and notarized a commit GitHub had refused (the owner had edited the
  README on github.com meanwhile), and the release could not point at it. `git fetch` first, and check
  `git merge-base --is-ancestor <commit> origin/main` before a release or a tag.
- The same for the personal-data grep: run it alone, read it, then push. On 2026-10-28 the grep printed two hits (the
  signing team's id and company name in a handoff's runbook) in the same call as the push, and they went public.
  Team ids, certificate names and Apple IDs never go into the repo, not even in docs: write placeholders.
- Comments count as personal data too: a comment that named the user's tab titles as measurement samples had to be
  reworded before a push. Write "three of the user's titles", never the titles.

## Testing
- A failure that "only happens sometimes" is a bug until proven otherwise. A peek opened during check-motion's ⌘S
  before the test had moved its own pointer (2026-11-29); I blamed the user's real pointer over the invisible test
  window and moved on. It was a real bug the user then recorded: the reveal strip moves with the card while the
  sidebar hides and passed under a resting pointer (Chromium's pointer, wherever it last was). Look at the failing
  numbers first (here the page slid to 101 and bounced back to 252: a peek) and reproduce before explaining it away.
- Two halves of one animation must start from the same event: the page view glides from main at once, while the
  sidebar page moved the card only on the 50 ms runtime push, so the toolbar trailed the page by up to 116 pt
  (2026-11-29). Compare both sides at the same wall-clock moments (check-motion's `gapsWhileMoving`).
- Check that what should be seen is visible, not only where it is: a picture-in-picture video passed "fixed and
  filling the window" while a broader selector had made it `visibility: hidden` (2026-10-28; the test tone has no
  picture, so nothing else could notice). In injected style sheets full of `!important`, specificity decides: write the
  winning rule's selector so it is more specific than the rule it must beat.
- Synthetic drag events (and Playwright's) prove nothing about a real macOS drag: our HTML drag and drop passed every
  test while the user could not pick a tab up at all (2026-10-27). Sidebar items now move with pointer events, which
  Playwright's mouse drives for real; keep it that way.
- Playwright's mouse leaves each page's pointer where it last was, and a hover-driven panel that later opens under
  that spot gets a `mouseenter` (removing an unrelated click made the ⌃Tab switcher start on the wrong card). Move
  the pointer somewhere neutral before checking anything that reacts to hover.
- Window dragging cannot be driven from a test (Playwright's mouse never reaches the native window, and posting real
  mouse events needs a permission we do not have). Check drag regions with `ELECTRON_DEBUG_DRAGGABLE_REGIONS=1`
  (Electron 44.3+): it paints the regions main hit-tests on the page, and a window capture shows them. Since
  Electron 44 `-webkit-app-region` is inherited, so a no-drag container makes everything inside it no-drag.
- Playwright's `dragAndDrop` hangs inside Electron on macOS (it starts a real OS drag). Simulate HTML drag events in
  the page instead (`simulateDrag` in `e2e/check-app.mjs`).
- Vitest picks up test files in agent worktrees under `.claude/`; `vitest.config.ts` excludes them.
- Chromium logs a 404 for a missing `/favicon.ico` as a console error; that is expected, not a page bug.
- Electron's `findInPage` option `findNext` means "start a new find session": **true for the first request**, false
  for next/previous. Passing false on the first request makes Chromium silently ignore it (no `found-in-page` at all).
  Read the option's doc comment in `node_modules/electron/electron.d.ts` before trusting a name.
- When the same failure survives two different fixes, stop changing remedies: run an experiment that splits the
  possibilities (same object? same call? same options?), and compare a working call with the failing one field by field.
- example.com's body text no longer contains "Example" (only its title does); search for "domain" in tests.
- `webContents.removeInsertedCSS()` does not remove CSS inserted with `{ cssOrigin: "user" }` (Electron 44). Insert
  Boost CSS with the default author origin, and serialize insert/remove per page.

- `addAfterSyncHook` hooks run only when the set of *shown page views* changes, not on every state change. Anything
  that must follow the state (extensions turning on/off) listens with `onStateChanged` in `browserCore.ts`.
- An e2e check that passes without the fix it is meant to cover proves nothing: run it against the old code first.
  Playwright's separate `fill` and `press` calls are slower than our IPC, so "fast typing" races need same-tick
  events, and a stale result only matters if its id also exists in the new results.

- Load-dependent races: reproduce them with `for n in $(seq 1 12); do (yes > /dev/null &); done` around the run
  (then `pkill -x yes`), and record the observed value in the check's detail so a failure says what it saw.
- Electron's session `extension-ready` fires in the same tick `loadExtension` resolves; neither means the content
  scripts are ready. Test what we guarantee (loaded before the window), not Chromium's internal timing.

- An uncaught exception in the main process shows a modal error dialog, and that dialog keeps the app from quitting.
  Page events still arrive while quitting: `getWindow()` returns null once the window is destroyed; never hold a
  `BrowserWindow` reference across that without `isDestroyed()`. Install an `uncaughtException` listener in a
  throwaway check to see the stack.
- On macOS, `getUserMedia` waits on the system's camera/microphone dialog before our permission handler runs, so
  e2e checks use notifications for the prompt flow.

- `webContents.executeJavaScript` on a window that is closing never resolves, so an `app.evaluate` that asks every
  window something hangs the whole check (no timeout, no output). Skip destroyed windows and race such calls with a
  short timeout (`describeWindows` in `e2e/check-windows.mjs`). Pipe a check through `| tail` and a hang shows nothing
  at all: write to a log file and watch it instead (`E2E_DEBUG=1` streams the main process there).
- Electron 44 facts, checked with a throwaway script: `addChildView` into another window moves the view out of its
  old parent, and closing a window does not destroy its child views' pages.

- A saved-shape version bump also breaks `e2e/check-app.mjs`, which asserts the upgraded file's version: grep
  `e2e/` for `version ===` with every bump (missed twice on 2026-10-27).
- A check that needs a real site's address must not load the real site: the Web Store sends a made-up extension id
  to Google's consent page within a second, so the toolbar pill vanished and looked like a bug. Network emulation
  "offline" does not stop page navigations; `session.protocol.handle("https", …)` serving a stand-in page does
  (plus `app.on("session-created")` for profiles made during the check). Main's `net.fetch` can be replaced from
  `app.evaluate` (checked 2026-10-27), which is how check-extensions serves its CRX.

- This checkout can be shared with other sessions that leave uncommitted edits. Stage explicit paths only (never
  `git add -A` or a file you did not change: one commit swept in another session's CLAUDE.md edit), and when their
  edits block a pull, integrate in a temporary `git worktree` on origin/main (symlink node_modules), test there and
  push from it, instead of stashing their work.
- Rerun a lone `check-performance` failure before suspecting the code: under heavy machine load (load average ~28)
  a redraw measured 22 ms, then 8 ms twice on the same build.

## Matching Arc from screenshots
- Screen captures: Claude Desktop runs our commands through its own "Claude Code" app (com.anthropic.claude-code,
  started via a `disclaimer` helper), so Screen Recording must be granted to that app, not only to Claude. The list
  in System Settings may not show it after adding; test with `screencapture -l <window number>` (the number is in
  `BrowserWindow.getMediaSourceId()`). Captures carry the display's colour profile while the reference shots are
  sRGB: convert with PIL's ImageCms before comparing pixel values.
- When a reference screenshot shows a state I don't recognize, ask the user what it shows before deriving a feature
  from it. (Shot 5 was Arc's per-site Developer Mode; I had planned it as a global "Show full URL" option.)
- The user's screenshots are 1 px per point (macOS window shadow: window at 56, 38). Measure with
  `node e2e/arc-compare.mjs` and pixel scans, never by eye; a wrong scale (I first assumed 0.985) shifts everything.
- Chromium blends translucent colors in the display's color space, so an rgba overlay comes out brighter than the
  sRGB arithmetic says. Calibrate alphas against the reference pixels, not by computing them.
- `View.setBounds(…, { animate })` reports the end place at once and cannot be verified without screen recording;
  step the bounds ourselves when motion must be provable.
- Check the traffic lights before calibrating colors: grey lights mean the window was inactive. All five of the
  user's shots are inactive, so every token is matched to an inactive Arc; what Arc changes when active is unknown
  until there is an active shot. Ask for one before tuning "too dim" / "too bright" differences.
- Compare every state a shot shows, not only the resting one: with the Command Bar or Control Center open, Arc's
  frame stays #313131 (no dimming). I had a 30 % backdrop under both for a whole session; measuring the frame pixel
  of shots 3 and 4 found it.

## Electron APIs
- `webContents.removeInsertedCSS(key)` only removes **author** style sheets: a sheet inserted with
  `cssOrigin: "user"` stays for good (the picture-in-picture takeover left pages blank). Insert author sheets with
  `!important`, and scope injected rules to a mark you can take off, so the page recovers even if removal fails.
- A view's corner radius is all four corners or none (`View.setBorderRadius`), and a rounded plain `View` does not
  clip a `WebContentsView` inside it on macOS (tried 2026-10-27). Hiding a corner behind a sampled colour fails
  whenever the colour is unknown or the page dims or changes its top; draw what lies behind instead (cornerMasks.ts).
- `ELECTRON_DEBUG_DRAGGABLE_REGIONS=1` froze the app when a `type: "panel"` window opened; check drag regions in other
  windows only.
- Electron hit-tests the drag regions of **every** view in a window, whatever lies on top (`NativeWindow::
  NonClientHitTest` loops over all providers): a button in the overlay above the sidebar's `app-region: drag` toolbar
  moves the window instead of being clicked. Turn the regions underneath to `no-drag` while a floating layer covers
  them. Playwright's clicks go to the page directly and never meet this, so e2e checks cannot catch it.
- Playwright's mouse never moves the system pointer: `screen.getCursorScreenPoint()` is wherever the real mouse is.
  Code that needs "what was clicked" should ask the page (by address, focus) and use the pointer only as a hint.

- An e2e seed must not start on a page that fails to load (an `.invalid` address selected at launch): Chromium swaps
  in its error page while Playwright attaches, and `_electron.launch` can hang until its timeout (seen 3 times in
  check-backup / check-sync on 2026-10-28; suites that start on a note, about:blank or nothing never hung).
- `check-extensions`' native messaging, `check-tab-sleep`'s renderer count and `check-performance`'s redraw time fail
  under concurrent e2e load and pass alone: run suites in a quiet window (no other session's e2e) before treating one
  of them as a regression.
- A check that needs a real-looking host (a site's name in its address) can use a `.localhost` name: Chromium sends
  `wikipedia.localhost` to this machine without DNS or `/etc/hosts`, so a local test server answers it
  (check-overlay's Wikipedia-shaped Reader view page, 2026-10-28).

- `permission-check` leaves macOS's screen-sharing picker open on purpose until it quits the app. If a run's quit
  hangs with the picker up, the next run can get "shared without asking" from that picker session (or from someone
  clicking it on screen). Rerun the check alone, and the previous commit's build too, before calling it a regression
  (2026-10-28: both passed on rerun).

- e2e windows on screen took the user's keyboard and mouse for the whole run, and the user's typing and clicks broke
  checks (2026-10-28: a capture drag ending 300 px off, a Settings form never filled). Checks now run in the
  background (`backgroundTesting.ts`); a new check imports `./background.mjs` first. A check that needs real OS
  focus or real mouse events cannot work there: drive the page through Playwright (CDP) instead.

- Page helpers in embedded frames (Bow Passwords, 2026-11-01): `document.open()` erases every listener on the window
  and the page (a frame that rewrites itself loses the helper's listeners; a MutationObserver survives and sees the
  root element swap). A `load` event never reaches `window`, not even in the capture phase: listen on the document.
  Touching a same-origin frame's window before its first page loads (even reading `contentWindow.location`) makes
  Chromium keep that empty window for the page, and Electron then runs no preload in it at all; Apple Developer's
  sign-in frame is built that way by Apple's own page. Prove where a helper runs with the DevTools protocol
  (`webContents.debugger`, which follows the tab across processes: execution contexts per frame and
  `DOMDebugger.getEventListeners` on `window` in Electron's isolated context), not by reasoning.

- Every packaged Bow on this Mac has the same bundle id, so macOS may open any of them, also for a link from another
  app, and without `--user-data-dir` that copy runs on the real data folder (2026-11-04: macOS opened an old signed
  build in the main checkout's `release/`, which could not read data version 5, set the user's sidebar aside as
  `browser-state.broken-*.json` and started empty, then auto-updated itself to 0.2.0 and hid the evidence;
  `log show` on runningboardd and the ShipIt log proved it). Keep no old build lying around, and when a sidebar looks
  empty check `browser-state.broken-*.json` before anything else. To update the user's own Bow without a release:
  `BOW_SIGN_IDENTITY="Developer ID Application" tools/package-mac.sh` in their Terminal panel (an ad-hoc build has
  another signature, so the Keychain would stop trusting it, and it cannot update itself), then move it to
  /Applications so no second copy stays.

- A throwaway probe that downloads anything must seed its own download folder in the state file, like
  `e2e/check-downloads.mjs` (2026-11-03: a probe called a `setDownloadFolder` action that does not exist, swallowed
  the error, and saved its test file into the user's real ~/Downloads; it was moved to the Trash). Never `.catch()` a
  setup step of a probe: let it fail loudly.

- A runtime import in `src/shared/` must end in `.js` (`from "./settings.js"`): the pages load shared files as ES
  modules in the browser, which cannot resolve a bare `./settings`, and the whole sidebar script fails (an empty
  window; check-app times out on `.space-title`). Main's CommonJS build accepts both, so the main typecheck passes.

## Dependencies
- Check a package's license **per version** and diff a just-published release against the previous one before
  adding it (electron-chrome-extensions 4.9 was GPL with a runtime license check; 4.10, one day old, is MIT and only
  removed that check). Pin exact versions.

## This Mac
- Never `pkill -f` with a pattern that also appears in the command line running it: it kills its own shell (happened
  twice on 2026-10-27). Find the pid with `pgrep` first and `kill` that pid.
- macOS has no `timeout` command (a GNU tool): `timeout 100 npx …` fails silently and prints nothing. Use the tool's
  own time limit instead. And a `cat > file` with no input waits for ever: write test files with `printf` or Write.
- The `pkill -f` rule above was broken again on 2026-10-28 (the pattern sat in the same command line): look the pid
  up with `pgrep -fl` in one call, kill it by number in the next.
- Two Macs, and the older one has two macOS accounts; facts differ per Mac and account (Homebrew owner, Node
  location, gh accounts). Check the clone's folder, `whoami` and "The Macs" section of `CLAUDE.md` before installing
  anything (2026-11-28: on the MacBook, CLAUDE.md's nvm line failed; Node comes from fnm there).
- `npm ci` in a fresh worktree (2026-10-28, npm 11 printing install-scripts warnings) left `node_modules/electron`
  without its binary (no `dist/`, no `path.txt`), so no check could start the app. `node
  node_modules/electron/install.js` fetches it from the download cache.

- Background e2e runs must never make Bow the active app (the user, 2026-10-28: "every time I type it tabs into
  the test window"). Patching show()/focus() is not enough: `webContents.focus()` focuses the window natively on
  macOS and activates the app; detached developer tools activate themselves when they show a panel; a window made
  with `show: true` is activated by macOS before any patch runs; system pickers and dialogs take the keyboard.
  Verify with the frontmost-app watcher, not by reasoning: `/private/tmp/claude-501/bin/watch-front.sh <log> <stop>
  <check log>` logs every change of `lsappinfo front` with the check that had just passed. Any new window: make it
  with `show: false`.

- Never `cd` out of the worktree in a Bash call (2026-10-28, twice: once into the main checkout, once into
  `/private/tmp/...` to build an old commit). The harness resets the shell to the main checkout and the session's
  working directory moves there. For another folder, use `npm --prefix <dir> run build` or a subshell
  `(cd <dir> && …)`, and absolute paths.
- Every `cd` goes inside `( … )`, no exceptions, even into a subfolder of the worktree (2026-10-29: a plain
  `cd src/onboarding/browser-logos && …` moved the session's working directory there, a third time). Better still,
  no `cd` at all: absolute paths, `git -C`, `npm --prefix`.
- "Real logos" means each browser's recognizable brand mark for every option, the same on every Mac, not an icon
  macOS draws from whatever is installed (2026-10-29: macOS 26 boxes Chrome's own icon file into a grey tile, and
  browsers that are not installed had none). Ask early where brand assets come from and whether they may ship.
- Never write an absolute local path into a committed file (2026-10-29: a to-do entry named the plan file under
  `/Users/<name>/.claude/plans/`, which carries the macOS user name; the personal-data check before the push caught
  it). Describe where something lives in words, or use a path inside the repo.
- Read `sysctl -n vm.loadavg` before an e2e suite, and re-run a failed timing check alone before suspecting the change
  (2026-10-29: at load averages of 60 to 127, "the app quits when the last window closes" (10 s), the Control Center
  refresh and the ⌃Tab pictures each failed once and passed on re-runs; three times the change was not the cause).
- A page in a WebContentsView can end without Bow closing it: `window.close()` destroys its contents, and the view's
  `webContents` then reads as undefined although Electron's types say it is always there (2026-11-19: a NetSuite
  sign-in page did it, and every runtime push threw in the main process, again after each restart). Read a view's
  page through `getLiveContents`, and give every view that holds a page a "destroyed" handler; take a view out of its
  map before closing it yourself, so that handler can tell the two apart.
- Both macOS accounts run the same `/Applications/Bow.app`, and `pgrep -f` lists the other account's processes too
  (2026-11-26: a quit loop waited on the other account's Bow, which macOS then refused to signal). Look for this
  account's Bow with `pgrep -u "$(whoami)"`. Swapping the app leaves the other account's running Bow on the old
  version until it restarts there; say so to the user.
- An app started from a shell, a terminal or Claude runs under that app's macOS privacy permissions, Local Network
  included (2026-11-28: the same Bow.app reached a LAN device when started from the shell and got
  ERR_ADDRESS_UNREACHABLE when macOS started it). e2e can never show a Local Network problem. To see what the user's
  Bow sees, start it with `open -n -g /Applications/Bow.app --env BOW_E2E_BACKGROUND=1 --args --user-data-dir=<scratch>
  --skip-welcome --inspect=<port>` and ask from its main process (`session.defaultSession.fetch`). macOS's answer per
  app is in `/Library/Preferences/com.apple.networkextension.plist` (the rule whose SigningIdentifier is the bundle id:
  MulticastPreferenceSet false means never asked).
- Moving the Developer ID key to another Mac: export it with its private key (Keychain Access › My Certificates ›
  Export as .p12) and import it into the **login** keychain: `security import <file>.p12 -k
  ~/Library/Keychains/login.keychain-db -T /usr/bin/codesign`. A double-clicked .p12 landed in the System keychain
  (2026-11-28), where codesign asks for an administrator's password for every file it signs, with no "Always Allow"
  (the user got some 20 prompts); remove that copy with `sudo security delete-identity -Z <SHA-1>
  /Library/Keychains/System.keychain`, or codesign finds the identity twice. Check with `security find-identity -v -p
  codesigning <keychain>` per keychain. A certificate can sit in a keychain without its key (it did on the MacBook):
  only `find-identity` shows whether it can sign. notarytool's saved profile cannot be moved; save it again with
  `xcrun notarytool store-credentials` (its Apple ID prompt wants the email, not the team id). Before publishing from
  a new key, check that the build satisfies the last release's designated requirement (`codesign --verify
  -R="<requirement of the old app>" <new app>`), or installed copies refuse the update.
- A page that goes elsewhere without a user gesture is skipped by Chromium's Back (its history intervention), so an
  e2e navigation that Back must return to needs `executeJavaScript(code, true)` (2026-11-28, check-load-errors).
- The packager's command line read `--tmpdir=<folder>` as a yes/no flag, i.e. "no temporary folder" (found
  2026-11-28). Before trusting a CLI flag, look at what it parses into; tools/package-mac.mjs now calls the API.
- Ask for DRM (`navigator.requestMediaKeySystemAccess`) only from a secure page (https or 127.0.0.1): from a `data:`
  page even ClearKey never answered (2026-11-28), which looked like "no Widevine" for the wrong reason. Check the
  probe with ClearKey first.
- Widevine's module runs in the plain helper (`--utility-sub-type=media.mojom.CdmServiceBroker`), not the Plugin
  helper, so osx-sign's default entitlements block it under the hardened runtime ("CreateCdmFunc not available").
  A dev run from node_modules is not hardened and hides this; test DRM in a build signed with the hardened runtime
  (the MacBook's Apple Development certificate is enough to see it).
- A player whose core runs in a Web Worker (F1 TV's Tiledmedia player) makes its requests there: the page's DevTools
  session shows neither the playlist nor the licence request, and its errors only travel as worker messages
  (2026-11-28: "no licence request" was wrong; the licence server had answered 403). Wrap `window.Worker` in the page
  and log messages that mention an error, or auto-attach to worker targets, before concluding what a player did.
- Electron's `setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })` on macOS calls `app.dock.hide()` for the
  whole app unless `skipTransformProcessType: true` is passed: Bow lost its Dock dot and menu bar and macOS brought the
  next app forward each time picture-in-picture opened (the user's recording, 2026-12-09). e2e could not see it because
  background mode already makes Bow an accessory app; check-overlay now switches to "regular" around the window. Read
  an Electron call's macOS notes in `electron.d.ts` for app-wide side effects before using it on one window.

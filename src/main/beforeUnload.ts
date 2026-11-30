/**
 * WHY this file exists:
 *   A page with unsaved changes (an editor, a half-filled form) asks to stay with a `beforeunload` handler. Electron
 *   turns that into a `will-prevent-unload` event and, when nobody answers it, cancels the unload without a word. So on
 *   such a page ⌘R, the heavy page notice's Reload, a typed address, Back and the page's own links did nothing at all,
 *   and a sign-in popup with typing in it could not be closed and kept ⌘Q from quitting (tried 2026-11-30,
 *   e2e/check-before-unload.mjs). Chrome asks "Leave site?". Bow now asks too, with a native sheet on the window that
 *   holds the page: Leave lets the page go, Stay keeps it as it is.
 *
 *   The answer has to be given before the event returns: Electron reads event.preventDefault() at once, and allowing
 *   the unload one tick later changes nothing (tried). So this sheet is dialog.showMessageBoxSync, unlike the sheet in
 *   unresponsivePages.ts: the main process waits while it is open, as in Electron's own example for this event.
 *
 *   Pages Bow closes itself are not asked: closing a tab, a Peek or a Little Window, putting a tab to sleep and quitting
 *   close the page with webContents.close(), which skips `beforeunload` (tried). That stays as it was, on purpose.
 *   Quitting closes a popup's window, which does run its `beforeunload`; that page is let go without a sheet too, like
 *   the tabs. A Stay there would cancel the quit halfway: windows already closed, and Bow still marked as quitting
 *   (mainWindows.ts), so a page closing itself would no longer close its tab and the next quit would skip forgetting a
 *   profile's site data. Only a popup's page: a window Bow does not watch (a popup's own popup) can still stop a quit,
 *   Bow stays marked as quitting after that, and a tab must not lose its changes without a word then (tried).
 *
 * Data source:
 *   The `will-prevent-unload` event of tab pages (tabViews.ts), the Peek's page (peek.ts), Little Window pages
 *   (littleWindow.ts) and the popups they open (windowOpenRule.ts).
 *
 * Data flow:
 *   the page's beforeunload asks to stay → Chromium → `will-prevent-unload` → askToLeave() → a popup while quitting:
 *   let go; otherwise findWindowHolding() → dialog.showMessageBoxSync(window, …) → Leave: event.preventDefault(), the
 *   unload goes on; Stay: nothing, Electron cancels the unload
 *   (tabViews.ts counts a Leave as the user's input, for the pinned tab's rule that a clicked link opens a Peek)
 */
import { BrowserWindow, dialog } from "electron";
import type { Event, WebContents } from "electron";
import { findMainWindowShowingTab, getWindow } from "./browserCore";
import { isAppQuitting } from "./mainWindows";
import { findPageHost } from "./pageHosts";
import { findTabIdOfContents } from "./tabViews";

/** The sheet's buttons, in the order they appear. Leave is the default, as in Chrome; Escape means Stay. */
const LEAVE_BUTTON_INDEX = 0;
const STAY_BUTTON_INDEX = 1;

/** A title longer than this is cut in the sheet's headline. Our choice (the same as unresponsivePages.ts). */
const TITLE_DISPLAY_LIMIT = 60;

/** Pages already listened to: a Peek that becomes a tab is watched by both peek.ts and tabViews.ts, but asks once. */
const watchedContents = new WeakSet<WebContents>();

/** True while a sheet is open. The sheet waits in a nested loop, where another page could ask too. */
let isAsking = false;

/**
 * Starts listening to one page. Called once for each tab page, Peek, Little Window page and popup; more calls for the
 * same page do nothing.
 */
export function askBeforeLeaving(contents: WebContents): void {
  if (watchedContents.has(contents)) {
    return;
  }
  watchedContents.add(contents);
  contents.on("will-prevent-unload", (event) => askToLeave(contents, event));
}

/**
 * The window to put the sheet on, found when the page asks (a Peek may have become a tab meanwhile): a tab's window
 * when it is on screen, otherwise the last focused main window (the heavy page notice can reload a tab that is not on
 * screen); the Peek's or Little Window's window; a popup's own window.
 */
function findWindowHolding(contents: WebContents): BrowserWindow | null {
  const tabId = findTabIdOfContents(contents);
  if (tabId !== null) {
    return findMainWindowShowingTab(tabId) ?? getWindow();
  }
  const host = findPageHost(contents);
  if (host !== null && host.window !== null) {
    return host.window;
  }
  return BrowserWindow.fromWebContents(contents);
}

/**
 * True for a popup: it is its window's own page. Tabs, the Peek and Little Window pages are views inside a window.
 */
function isPopupPage(contents: WebContents): boolean {
  const window = BrowserWindow.fromWebContents(contents);
  return window !== null && window.webContents === contents;
}

/**
 * Asks whether to leave a page that wants to stay. While quitting a popup's page goes without asking (see the
 * header). Without a window to ask on, or while another sheet is open, the page stays: nothing is lost that way.
 */
function askToLeave(contents: WebContents, event: Event): void {
  if (isAppQuitting() && isPopupPage(contents)) {
    event.preventDefault();
    return;
  }
  const window = findWindowHolding(contents);
  if (isAsking || window === null || window.isDestroyed()) {
    return;
  }
  // The sheet may sit on a window that shows another page (a tab off screen), so it names the page.
  const title = contents.getTitle() === "" ? contents.getURL() : contents.getTitle();
  const shortTitle = title.length > TITLE_DISPLAY_LIMIT ? `${title.slice(0, TITLE_DISPLAY_LIMIT)}…` : title;
  isAsking = true;
  let answer = STAY_BUTTON_INDEX;
  try {
    answer = dialog.showMessageBoxSync(window, {
      type: "question",
      message: `Leave “${shortTitle}”?`,
      detail: "Changes you made may not be saved.",
      buttons: ["Leave", "Stay"],
      defaultId: LEAVE_BUTTON_INDEX,
      cancelId: STAY_BUTTON_INDEX,
    });
  } finally {
    isAsking = false;
  }
  if (answer === LEAVE_BUTTON_INDEX) {
    event.preventDefault();
  }
}

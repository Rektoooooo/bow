/**
 * WHY this file exists:
 *   A trackpad pinch zooms into a web page in Chrome and Safari, but did nothing in Bow (the user, 2026-11-28):
 *   Electron turns this "visual zoom" off for every page. This turns it back on for web pages, wherever they are shown
 *   (tabs, Peek, Little Windows, popups, private windows), and leaves it off for Bow's own pages (sidebar, overlay,
 *   Little Window bar), which must never zoom. ⌘+ and ⌘− stay the page zoom of siteZoom.ts.
 *
 * Data source:
 *   Every web contents Electron creates; its session tells web pages from Bow's own pages (ours use the default
 *   session, web pages a profile's or a private window's).
 *
 * Data flow:
 *   app "web-contents-created" → not the default session → setVisualZoomLevelLimits(PINCH_ZOOM_MINIMUM,
 *   PINCH_ZOOM_MAXIMUM), once: it holds for every later page in that contents, other sites too (measured 2026-11-28)
 */
import { app, session } from "electron";
import type { WebContents } from "electron";
import { PINCH_ZOOM_MAXIMUM, PINCH_ZOOM_MINIMUM } from "../shared/settings";

/**
 * Lets a pinch zoom every web page from now on. Runs once at startup, before the first page.
 */
export function enablePinchZoomForWebPages(): void {
  app.on("web-contents-created", (_event, contents) => {
    const isBowsOwnPage = contents.session === session.defaultSession;
    if (isBowsOwnPage) {
      return;
    }
    allowPinchZoom(contents);
  });
}

function allowPinchZoom(contents: WebContents): void {
  // The promise settles only once the page has a renderer, which a new contents does not have yet; the limits are
  // kept and applied then, so nothing waits for it.
  contents.setVisualZoomLevelLimits(PINCH_ZOOM_MINIMUM, PINCH_ZOOM_MAXIMUM).catch(() => undefined);
}

/**
 * WHY this file exists:
 *   The sidebar's notice for a page that holds a lot and cannot sleep: "Twitch uses 4.3 GB of memory · Reload". Bow
 *   never reloads it by itself (a stream or a call would stop); the user decides. heavyPages.ts decides which page.
 *
 * Data source:
 *   What each awake page uses and the pages in use (main.ts measures every minute), the tabs' titles (the state).
 *
 * Data flow:
 *   main.ts every minute → offerHeavyPageNotice(pageKilobytes, inUseTabIds) → sidebarNotice.offerSidebarNotice →
 *   Reload → the tab's page reloads and starts again from nothing; × or HEAVY_PAGE_NOTICE_SHOWN_MS → it goes
 */
import { getState } from "./browserCore";
import { findHeavyPageToOffer, keepOfferedWhileHeavy } from "./heavyPages";
import { isSidebarNoticeShown, offerSidebarNotice } from "./sidebarNotice";
import { getTabContents } from "./tabViews";
import { HEAVY_PAGE_NOTICE_KILOBYTES, HEAVY_PAGE_NOTICE_SHOWN_MS } from "../shared/settings";
import { formatMemory, KILOBYTES_PER_MEGABYTE } from "../shared/memoryText";
import type { ItemId } from "../shared/types";

/** Heavy pages offered already: not again until they are under the mark (reloaded, asleep, closed). */
let offeredTabIds = new Set<ItemId>();

/**
 * Offers a reload for the heaviest page in use over HEAVY_PAGE_NOTICE_KILOBYTES, once per heavy spell of a page. Waits
 * while another notice is on screen (an Undo must not be pushed away).
 */
export function offerHeavyPageNotice(pageKilobytes: Map<ItemId, number>, inUseTabIds: ItemId[]): void {
  offeredTabIds = keepOfferedWhileHeavy(offeredTabIds, pageKilobytes, HEAVY_PAGE_NOTICE_KILOBYTES);
  if (isSidebarNoticeShown()) {
    return;
  }
  const tabId = findHeavyPageToOffer(pageKilobytes, inUseTabIds, offeredTabIds, HEAVY_PAGE_NOTICE_KILOBYTES);
  const item = tabId === null ? undefined : getState().items[tabId];
  if (tabId === null || item === undefined || item.kind !== "tab") {
    return;
  }
  offeredTabIds.add(tabId);
  const kilobytes = pageKilobytes.get(tabId) ?? 0;
  const megabytes = Math.round(kilobytes / KILOBYTES_PER_MEGABYTE);
  const name = item.customTitle ?? item.title;
  offerSidebarNotice(`${name} uses ${formatMemory(megabytes)} of memory`, "Reload", () => reloadPage(tabId), HEAVY_PAGE_NOTICE_SHOWN_MS);
}

/**
 * The notice's Reload: the tab's page loads again, which frees what it held (nothing happens if it went to sleep or
 * closed meanwhile).
 */
function reloadPage(tabId: ItemId): void {
  const contents = getTabContents(tabId);
  contents?.reload();
}

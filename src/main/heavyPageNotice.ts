/**
 * WHY this file exists:
 *   The sidebar's notice for a page that holds a lot and never sleeps: "4.3 GB of memory used by Twitch · Reload"
 *   (the size first, so a long title cut short still leaves the reason). Bow never reloads it by itself (a stream or a
 *   call would stop); the user decides. heavyPages.ts decides which page.
 *
 * Data source:
 *   What each awake page uses and the pages in use (main.ts measures every minute), the awake pages (tabViews.ts), the
 *   sleep rules and the tabs' titles (the state).
 *
 * Data flow:
 *   main.ts every minute → offerHeavyPageNotice(pageKilobytes, inUseTabIds) → tabSleep.findTabsThatNeverSleep →
 *   heavyPages.findHeavyPageToOffer → sidebarNotice.offerSidebarNotice →
 *   Reload → the tab's page reloads and starts again from nothing; × or HEAVY_PAGE_NOTICE_SHOWN_MS → it goes
 */
import { getState } from "./browserCore";
import { findHeavyPageToOffer, keepOfferedWhileHeavy } from "./heavyPages";
import { isSidebarNoticeShown, offerSidebarNotice } from "./sidebarNotice";
import { findTabsThatNeverSleep } from "./tabSleep";
import { getTabContents, getTabViews } from "./tabViews";
import { HEAVY_PAGE_NOTICE_KILOBYTES, HEAVY_PAGE_NOTICE_SHOWN_MS, HEAVY_TAB_MEMORY_KILOBYTES } from "../shared/settings";
import { formatMemory, KILOBYTES_PER_MEGABYTE } from "../shared/memoryText";
import type { ItemId } from "../shared/types";

/**
 * Heavy pages offered already, each with the mark it must fall under before it may be offered again:
 * HEAVY_TAB_MEMORY_KILOBYTES after the notice (a page swinging around HEAVY_PAGE_NOTICE_KILOBYTES is not offered on
 * every swing), HEAVY_PAGE_NOTICE_KILOBYTES after its Reload (the page starts over, but its process may hand memory back
 * slowly, so not before one measuring under the offer's mark). Asleep or closed: forgotten.
 */
let offeredTabIds = new Map<ItemId, number>();

/**
 * Offers a reload for the heaviest page that never sleeps over HEAVY_PAGE_NOTICE_KILOBYTES, once per heavy spell of a
 * page. Waits while another notice is on screen (an Undo must not be pushed away).
 */
export function offerHeavyPageNotice(pageKilobytes: Map<ItemId, number>, inUseTabIds: ItemId[]): void {
  const awakeTabIds = Array.from(getTabViews().keys());
  offeredTabIds = keepOfferedWhileHeavy(offeredTabIds, pageKilobytes, awakeTabIds);
  if (isSidebarNoticeShown()) {
    return;
  }
  const neverSleepingTabIds = findTabsThatNeverSleep(getState(), awakeTabIds, inUseTabIds);
  const tabId = findHeavyPageToOffer(pageKilobytes, neverSleepingTabIds, offeredTabIds, HEAVY_PAGE_NOTICE_KILOBYTES);
  const item = tabId === null ? undefined : getState().items[tabId];
  if (tabId === null || item === undefined || item.kind !== "tab") {
    return;
  }
  offeredTabIds.set(tabId, HEAVY_TAB_MEMORY_KILOBYTES);
  const kilobytes = pageKilobytes.get(tabId) ?? 0;
  const megabytes = Math.round(kilobytes / KILOBYTES_PER_MEGABYTE);
  const name = item.customTitle ?? item.title;
  offerSidebarNotice(`${formatMemory(megabytes)} of memory used by ${name}`, "Reload", () => reloadPage(tabId), HEAVY_PAGE_NOTICE_SHOWN_MS);
}

/**
 * The notice's Reload: the tab's page loads again, which frees what it held (nothing happens if it went to sleep or
 * closed meanwhile). The page starts over, so it may be offered again once a measuring finds it under the offer's mark.
 */
function reloadPage(tabId: ItemId): void {
  const contents = getTabContents(tabId);
  if (contents === null) {
    return;
  }
  if (offeredTabIds.has(tabId)) {
    offeredTabIds.set(tabId, HEAVY_PAGE_NOTICE_KILOBYTES);
  }
  contents.reload();
}

/**
 * WHY this file exists:
 *   A page that cannot sleep (on screen, playing, in a call) can grow for as long as it stays open: a live Twitch page
 *   held 4.3 GB after a day (the user's Mac, 2026-11-30). Bow never reloads it by itself, since a stream or a call
 *   would stop, so it offers a reload once (heavyPageNotice.ts). This decides which page to offer, and when a page may
 *   be offered again.
 *
 * Data source:
 *   What each awake page uses (tabSleepController.measureAwakePages), the pages in use (activity.ts) and the pages
 *   offered already.
 *
 * Data flow:
 *   heavyPageNotice.offerHeavyPageNotice → keepOfferedWhileHeavy() → findHeavyPageToOffer() → the notice
 *
 * Rules: pure.
 */
import type { ItemId } from "../shared/types";

/**
 * The page to offer a reload for: the heaviest page in use holding at least minimumKilobytes that was not offered
 * yet, or null. A heavy page that is not in use sleeps instead (tabSleep.ts), so it is never offered.
 * Example: Twitch at 4.4 GB on screen, offered never → Twitch's tab id
 */
export function findHeavyPageToOffer(pageKilobytes: Map<ItemId, number>, inUseTabIds: ItemId[], offeredTabIds: ReadonlySet<ItemId>, minimumKilobytes: number): ItemId | null {
  let heaviestTabId: ItemId | null = null;
  let heaviestKilobytes = 0;
  for (const tabId of inUseTabIds) {
    const kilobytes = pageKilobytes.get(tabId);
    if (kilobytes === undefined || kilobytes < minimumKilobytes || offeredTabIds.has(tabId)) {
      continue;
    }
    if (kilobytes > heaviestKilobytes) {
      heaviestTabId = tabId;
      heaviestKilobytes = kilobytes;
    }
  }
  return heaviestTabId;
}

/**
 * The offered pages that are still heavy: a page under the mark again (reloaded), asleep or closed may be offered
 * again once it grows back. A copy; the input stays as it was.
 */
export function keepOfferedWhileHeavy(offeredTabIds: ReadonlySet<ItemId>, pageKilobytes: Map<ItemId, number>, minimumKilobytes: number): Set<ItemId> {
  const stillHeavy = new Set<ItemId>();
  for (const tabId of offeredTabIds) {
    const kilobytes = pageKilobytes.get(tabId);
    if (kilobytes !== undefined && kilobytes >= minimumKilobytes) {
      stillHeavy.add(tabId);
    }
  }
  return stillHeavy;
}

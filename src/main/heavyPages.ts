/**
 * WHY this file exists:
 *   A page that never sleeps (on screen, playing, in a call, kept awake) can grow for as long as it stays open: a live
 *   Twitch page held 4.3 GB after a day (the user's Mac, 2026-11-30). Bow never reloads it by itself, since a stream or
 *   a call would stop, so it offers a reload once (heavyPageNotice.ts). This decides which page to offer, and when a
 *   page may be offered again.
 *
 * Data source:
 *   What each awake page uses (tabSleepController.measureAwakePages), the pages that never sleep
 *   (tabSleep.findTabsThatNeverSleep) and the pages offered already.
 *
 * Data flow:
 *   heavyPageNotice.offerHeavyPageNotice → keepOfferedWhileHeavy() → findHeavyPageToOffer() → the notice
 *
 * Rules: pure.
 */
import type { ItemId } from "../shared/types";

/**
 * The page to offer a reload for: the heaviest page that never sleeps holding at least minimumKilobytes that was not
 * offered yet, or null. Any other heavy page sleeps soon instead (tabSleep.ts), so it is never offered.
 * Example: Twitch at 4.4 GB on screen, offered never → Twitch's tab id
 */
export function findHeavyPageToOffer(pageKilobytes: Map<ItemId, number>, neverSleepingTabIds: ItemId[], offeredTabIds: ReadonlySet<ItemId>, minimumKilobytes: number): ItemId | null {
  let heaviestTabId: ItemId | null = null;
  let heaviestKilobytes = 0;
  for (const tabId of neverSleepingTabIds) {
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
 * The offered pages that still hold at least releaseKilobytes. The caller passes a mark well under the offer's, so a
 * page swinging around the offer's mark is not offered again on every swing; one that was reloaded (under the lower
 * mark), went to sleep or closed may be offered again once it grows back. A copy; the input stays as it was.
 */
export function keepOfferedWhileHeavy(offeredTabIds: ReadonlySet<ItemId>, pageKilobytes: Map<ItemId, number>, releaseKilobytes: number): Set<ItemId> {
  const stillHeavy = new Set<ItemId>();
  for (const tabId of offeredTabIds) {
    const kilobytes = pageKilobytes.get(tabId);
    if (kilobytes !== undefined && kilobytes >= releaseKilobytes) {
      stillHeavy.add(tabId);
    }
  }
  return stillHeavy;
}

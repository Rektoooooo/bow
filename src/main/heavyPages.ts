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
 *   (the offered pages: tab id → the mark it must fall under before it may be offered again)
 *
 * Rules: pure.
 */
import type { ItemId } from "../shared/types";

/**
 * The page to offer a reload for: the heaviest page that never sleeps holding at least minimumKilobytes that was not
 * offered yet, or null. Any other heavy page sleeps soon instead (tabSleep.ts), so it is never offered.
 * Example: Twitch at 4.4 GB on screen, offered never → Twitch's tab id
 */
export function findHeavyPageToOffer(pageKilobytes: Map<ItemId, number>, neverSleepingTabIds: ItemId[], offeredTabIds: ReadonlyMap<ItemId, number>, minimumKilobytes: number): ItemId | null {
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
 * The offered pages to keep, each with the mark it must fall under before it may be offered again (heavyPageNotice.ts
 * sets a mark well under the offer's after the notice, so a page swinging around the offer's mark is not offered on
 * every swing, and the offer's own mark after a Reload). A page without a measurement is kept while it is awake (it
 * may share its process for a moment) and forgotten once it slept or closed: it comes back as a fresh page. A copy;
 * the input stays as it was.
 * Example: offered with a 1 GB mark, measured 1.9 GB → kept; measured 0.8 GB → forgotten
 */
export function keepOfferedWhileHeavy(offeredTabIds: ReadonlyMap<ItemId, number>, pageKilobytes: Map<ItemId, number>, awakeTabIds: ItemId[]): Map<ItemId, number> {
  const awakeTabSet = new Set(awakeTabIds);
  const stillOffered = new Map<ItemId, number>();
  for (const [tabId, releaseKilobytes] of offeredTabIds) {
    const kilobytes = pageKilobytes.get(tabId);
    const isAwakeWithoutMeasurement = kilobytes === undefined && awakeTabSet.has(tabId);
    const isStillHeavy = kilobytes !== undefined && kilobytes >= releaseKilobytes;
    if (isAwakeWithoutMeasurement || isStillHeavy) {
      stillOffered.set(tabId, releaseKilobytes);
    }
  }
  return stillOffered;
}

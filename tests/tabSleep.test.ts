// Which pages may sleep: unused for longer than the setting (a heavy page: 5 minutes), not in use, not a Favorite
// kept awake, not a site kept awake; and the settings themselves.
import { describe, expect, it } from "vitest";
import { DEFAULT_TAB_SLEEP_AFTER_MS, HEAVY_TAB_SLEEP_AFTER_MS, MINUTE_MS } from "../src/shared/settings";
import type { BrowserState, ItemId } from "../src/shared/types";
import { findTabsAllowedToSleep, findTabsThatNeverSleep, findTabsToSleep, isKeptAwake, readTabSleepAfter, setFavoritesKeptAwake, setSiteKeptAwake, setTabSleepAfter } from "../src/main/tabSleep";
import { ONE_PM, openTabs } from "./builders";

/** Sets one tab's lastActiveAt, as auto-archive's minute refresh would have left it. */
function lastUsedAt(state: BrowserState, tabId: ItemId, time: number): BrowserState {
  const tab = state.items[tabId];
  if (tab === undefined || tab.kind !== "tab") {
    throw new Error(`Test setup problem: tab ${tabId} is missing`);
  }
  return { ...state, items: { ...state.items, [tabId]: { ...tab, lastActiveAt: time } } };
}

/** Makes a tab a Favorite of the first Space. */
function makeFavorite(state: BrowserState, tabId: ItemId): BrowserState {
  const spaces = state.spaces.map((space, index) => (index === 0 ? { ...space, favoriteIds: [...space.favoriteIds, tabId] } : space));
  return { ...state, spaces: spaces };
}

describe("findTabsToSleep", () => {
  const { state: builtState, tabIds } = openTabs(["https://a.example/", "https://b.example/", "https://c.example/", "https://d.example/"]);
  const [idleTab, recentTab, inUseTab, favoriteTab] = tabIds as [ItemId, ItemId, ItemId, ItemId];
  const now = ONE_PM + 10 * 60 * MINUTE_MS;
  let state = lastUsedAt(builtState, idleTab, now - DEFAULT_TAB_SLEEP_AFTER_MS - MINUTE_MS);
  state = lastUsedAt(state, recentTab, now - DEFAULT_TAB_SLEEP_AFTER_MS + MINUTE_MS);
  state = lastUsedAt(state, inUseTab, now - 5 * DEFAULT_TAB_SLEEP_AFTER_MS);
  state = makeFavorite(lastUsedAt(state, favoriteTab, now - 5 * DEFAULT_TAB_SLEEP_AFTER_MS), favoriteTab);
  const awakeTabIds = [idleTab, recentTab, inUseTab, favoriteTab];

  it("puts to sleep the awake pages unused for longer than the default 30 minutes, a Favorite too", () => {
    expect(findTabsToSleep(state, awakeTabIds, [inUseTab], now, [])).toEqual([idleTab, favoriteTab]);
  });

  it("never puts a page in use (on screen, playing sound, in picture-in-picture) to sleep", () => {
    expect(findTabsToSleep(state, awakeTabIds, [inUseTab], now, [])).not.toContain(inUseTab);
  });

  it("only looks at pages that are awake", () => {
    expect(findTabsToSleep(state, [recentTab, inUseTab], [inUseTab], now, [])).toEqual([]);
  });

  it("follows the setting, and Never keeps every page awake", () => {
    const sooner = setTabSleepAfter(state, 15 * MINUTE_MS);
    expect(findTabsToSleep(sooner, awakeTabIds, [inUseTab], now, [])).toEqual([idleTab, recentTab, favoriteTab]);
    const never = setTabSleepAfter(state, null);
    expect(findTabsToSleep(never, awakeTabIds, [], now, [])).toEqual([]);
  });

  it("skips ids that are not tabs", () => {
    expect(findTabsToSleep(state, ["no-such-tab"], [], now, [])).toEqual([]);
  });
});

describe("heavy pages", () => {
  const { state: builtState, tabIds } = openTabs(["https://twitch.example/", "https://news.example/", "https://docs.example/"]);
  const [heavyTab, lightTab, heavyInUseTab] = tabIds as [ItemId, ItemId, ItemId];
  const now = ONE_PM + 10 * 60 * MINUTE_MS;
  const sixMinutesAgo = now - HEAVY_TAB_SLEEP_AFTER_MS - MINUTE_MS;
  let state = lastUsedAt(builtState, heavyTab, sixMinutesAgo);
  state = lastUsedAt(lastUsedAt(state, lightTab, sixMinutesAgo), heavyInUseTab, sixMinutesAgo);
  const awakeTabIds = [heavyTab, lightTab, heavyInUseTab];
  const heavyTabIds = [heavyTab, heavyInUseTab];

  it("a heavy page sleeps after 5 minutes unused, a light one keeps the setting's 30", () => {
    expect(findTabsToSleep(state, awakeTabIds, [heavyInUseTab], now, heavyTabIds)).toEqual([heavyTab]);
  });

  it("not before 5 minutes, and never while in use", () => {
    const fourMinutesAgo = lastUsedAt(state, heavyTab, now - HEAVY_TAB_SLEEP_AFTER_MS + MINUTE_MS);
    expect(findTabsToSleep(fourMinutesAgo, awakeTabIds, [heavyInUseTab], now, heavyTabIds)).toEqual([]);
  });

  it("a shorter setting wins, and Never keeps heavy pages awake too", () => {
    const twoMinutes = lastUsedAt(lastUsedAt(setTabSleepAfter(state, 2 * MINUTE_MS), heavyTab, now - 3 * MINUTE_MS), lightTab, now - 3 * MINUTE_MS);
    expect(findTabsToSleep(twoMinutes, awakeTabIds, [heavyInUseTab], now, heavyTabIds)).toEqual([heavyTab, lightTab]);
    const never = setTabSleepAfter(state, null);
    expect(findTabsToSleep(never, awakeTabIds, [], now, heavyTabIds)).toEqual([]);
  });
});

describe("the Sleep unused tabs after setting", () => {
  const { state } = openTabs(["https://a.example/"]);

  it("is 30 minutes when it was never set", () => {
    expect(readTabSleepAfter(state.settings)).toBe(DEFAULT_TAB_SLEEP_AFTER_MS);
  });

  it("returns the same state when the value does not change", () => {
    expect(setTabSleepAfter(state, DEFAULT_TAB_SLEEP_AFTER_MS)).toBe(state);
    const never = setTabSleepAfter(state, null);
    expect(readTabSleepAfter(never.settings)).toBeNull();
    expect(setTabSleepAfter(never, null)).toBe(never);
  });
});

describe("keeping pages awake", () => {
  const { state: builtState, tabIds } = openTabs(["https://mail.example.com/inbox", "https://news.example.org/", "https://docs.example.net/"]);
  const [mailTab, newsTab, favoriteTab] = tabIds as [ItemId, ItemId, ItemId];
  const now = ONE_PM + 10 * 60 * MINUTE_MS;
  const longAgo = now - 5 * DEFAULT_TAB_SLEEP_AFTER_MS;
  let state = lastUsedAt(lastUsedAt(builtState, mailTab, longAgo), newsTab, longAgo);
  state = makeFavorite(lastUsedAt(state, favoriteTab, longAgo), favoriteTab);
  const awakeTabIds = [mailTab, newsTab, favoriteTab];

  it("a site on the Keep Awake list never sleeps by itself, on any of its addresses", () => {
    const kept = setSiteKeptAwake(state, "example.com", true);
    expect(isKeptAwake(kept, "https://mail.example.com/other")).toBe(true);
    expect(findTabsToSleep(kept, awakeTabIds, [], now, [])).toEqual([newsTab, favoriteTab]);
  });

  it("taking a site off the list lets it sleep again, and repeating a change changes nothing", () => {
    const kept = setSiteKeptAwake(state, "example.com", true);
    expect(setSiteKeptAwake(kept, "example.com", true)).toBe(kept);
    const released = setSiteKeptAwake(kept, "example.com", false);
    expect(findTabsToSleep(released, awakeTabIds, [], now, [])).toEqual([mailTab, newsTab, favoriteTab]);
  });

  it("Favorites sleep like other tabs unless kept awake (off unless turned on)", () => {
    expect(findTabsToSleep(state, awakeTabIds, [], now, [])).toContain(favoriteTab);
    const favoritesKept = setFavoritesKeptAwake(state, true);
    expect(findTabsToSleep(favoritesKept, awakeTabIds, [], now, [])).not.toContain(favoriteTab);
    expect(setFavoritesKeptAwake(state, false)).toBe(state);
  });

  it("Sleep Other Tabs may put recently used pages to sleep, but not pages in use or kept awake", () => {
    const recent = lastUsedAt(setSiteKeptAwake(state, "example.net", true), newsTab, now);
    expect(findTabsAllowedToSleep(recent, awakeTabIds, [mailTab])).toEqual([newsTab]);
  });

  it("the pages that never sleep are the ones in use, kept awake, or Favorites kept awake", () => {
    expect(findTabsThatNeverSleep(state, awakeTabIds, [newsTab])).toEqual([newsTab]);
    const kept = setFavoritesKeptAwake(setSiteKeptAwake(state, "example.com", true), true);
    expect(findTabsThatNeverSleep(kept, awakeTabIds, [])).toEqual([mailTab, favoriteTab]);
  });

  it("with Never, every awake page never sleeps", () => {
    const never = setTabSleepAfter(state, null);
    expect(findTabsThatNeverSleep(never, awakeTabIds, [])).toEqual(awakeTabIds);
  });
});

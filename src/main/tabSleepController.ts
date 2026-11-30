/**
 * WHY this file exists:
 *   Putting pages to sleep when you ask (a tab's menu, the Command Bar, the Task Manager) instead of waiting for
 *   "Sleep unused tabs after", and measuring what the awake pages cost for Library › Task Manager. tabSleep.ts decides
 *   which pages may sleep; tabViews.ts does the sleeping.
 *
 * Data source:
 *   The state (browserCore.ts), the awake pages and what is on screen (tabViews.ts), the pages in use (activity.ts,
 *   pictureInPicture.ts), and the app's processes (Electron's app.getAppMetrics).
 *
 * Data flow:
 *   Sleep Tab → sleepTabNow(tabId) → tabViews.sleepTabView → runtime push (the sidebar dims the tab)
 *   Sleep Other Tabs → sleepOtherTabsNow() → findTabsAllowedToSleep → sleepTabView each → runtime push
 *   the last main window closes (mainWindows.ts) → sleepAudiblePagesNow() → pages playing sound sleep
 *   Library › Task Manager → collectTaskList() → taskList.buildTaskList
 *   main.ts every minute → measureAwakePages() → findHeavyTabIds() → tabSleep.findTabsToSleep
 */
import { app } from "electron";
import { findTabsInUse } from "./activity";
import { getState, scheduleRuntimePush } from "./browserCore";
import { getPictureInPictureTabId } from "./pictureInPicture";
import { findTabsAllowedToSleep } from "./tabSleep";
import { buildTaskList } from "./taskList";
import type { AwakePage, ProcessUse } from "./taskList";
import { findWindowShowingTab, getShownTabIds, getSleepingTabIds, getTabViews, sleepTabView } from "./tabViews";
import { getLiveContents } from "./liveContents";
import { HEAVY_TAB_MEMORY_KILOBYTES } from "../shared/settings";
import type { TaskListData } from "../shared/overlay";
import type { ItemId } from "../shared/types";

/**
 * The pages in use now: on screen, playing sound, in picture-in-picture or in a call.
 */
function findInUseTabIds(): ItemId[] {
  return findTabsInUse(getTabViews(), getShownTabIds(), getPictureInPictureTabId());
}

/**
 * Sleep Tab: puts one page to sleep now, whatever the timer says (a page on screen or in a call refuses).
 */
export function sleepTabNow(tabId: ItemId): boolean {
  const isAsleep = sleepTabView(tabId);
  if (isAsleep) {
    scheduleRuntimePush();
  }
  return isAsleep;
}

/**
 * Sleep Other Tabs: puts every page to sleep that may sleep at all (not on screen, not in use, not kept awake).
 */
export function sleepOtherTabsNow(): number {
  const awakeTabIds = Array.from(getTabViews().keys());
  const tabIdsToSleep = findTabsAllowedToSleep(getState(), awakeTabIds, findInUseTabIds());
  let sleptCount = 0;
  for (const tabId of tabIdsToSleep) {
    if (sleepTabView(tabId)) {
      sleptCount += 1;
    }
  }
  if (sleptCount > 0) {
    scheduleRuntimePush();
  }
  return sleptCount;
}

/**
 * Every main window closed (Bow keeps running, like other Mac apps): pages still playing sound go to sleep, since
 * nothing on screen could stop them any more. The page in picture in picture plays on in its own window, and a page in
 * a call refuses (sleepTabView). Every other page stays awake until the timer's rules say otherwise, so a mail page's
 * notifications keep coming meanwhile.
 */
export function sleepAudiblePagesNow(): void {
  const pictureInPictureTabId = getPictureInPictureTabId();
  const audibleTabIds: ItemId[] = [];
  for (const [tabId, view] of getTabViews()) {
    const contents = getLiveContents(view);
    const isAudible = contents !== null && contents.isCurrentlyAudible();
    if (isAudible && tabId !== pictureInPictureTabId) {
      audibleTabIds.push(tabId);
    }
  }
  // Collected first: sleeping a page takes it out of the map being read above.
  let sleptCount = 0;
  for (const tabId of audibleTabIds) {
    if (sleepTabView(tabId)) {
      sleptCount += 1;
    }
  }
  if (sleptCount > 0) {
    scheduleRuntimePush();
  }
}

/**
 * Whether a page could be put to sleep now: it is awake, not on screen and not in use.
 */
export function canSleepNow(tabId: ItemId): boolean {
  const isAwake = getTabViews().has(tabId);
  const inUseTabIds = findInUseTabIds();
  return isAwake && findWindowShowingTab(tabId) === null && !inUseTabIds.includes(tabId);
}

/**
 * What each awake page's process holds now, in kilobytes, for the pages that have a process of their own. Pages that
 * share one (Chromium may put pages of one site together) are left out: the process's figure is no one page's, and
 * sleeping or reloading one of them frees little, so they get neither the heavy rule, the reload offer nor a tooltip
 * figure (the Task Manager marks them as shared). Sharing is rare: two tabs of one site each had their own process
 * (check-tab-sleep, 2026-11-30), so the heavy rule rarely misses a page through it. Only tabs are counted, so a sized
 * popup in its opener's process (windowOpenRule.ts) adds to that tab's figure while it is open. Electron measures the
 * processor use since its last measuring too,
 * so the Task Manager's next figure covers less time after this ran; it is still the recent use.
 */
export function measureAwakePages(): Map<ItemId, number> {
  const kilobytesByProcess = new Map<number, number>();
  for (const metric of app.getAppMetrics()) {
    kilobytesByProcess.set(metric.pid, metric.memory.workingSetSize);
  }
  const tabIdsByProcess = new Map<number, ItemId[]>();
  for (const [tabId, view] of getTabViews()) {
    const contents = getLiveContents(view);
    if (contents === null) {
      continue;
    }
    const processId = contents.getOSProcessId();
    const tabIdsInProcess = tabIdsByProcess.get(processId) ?? [];
    tabIdsInProcess.push(tabId);
    tabIdsByProcess.set(processId, tabIdsInProcess);
  }
  const kilobytesByTab = new Map<ItemId, number>();
  for (const [processId, tabIdsInProcess] of tabIdsByProcess) {
    const kilobytes = kilobytesByProcess.get(processId);
    const onlyTabId = tabIdsInProcess[0];
    if (kilobytes === undefined || onlyTabId === undefined || tabIdsInProcess.length > 1) {
      continue;
    }
    kilobytesByTab.set(onlyTabId, kilobytes);
  }
  return kilobytesByTab;
}

/**
 * The awake pages holding at least HEAVY_TAB_MEMORY_KILOBYTES: they sleep sooner (tabSleep.findTabsToSleep).
 */
export function findHeavyTabIds(pageKilobytes: Map<ItemId, number>): ItemId[] {
  const heavyTabIds: ItemId[] = [];
  for (const [tabId, kilobytes] of pageKilobytes) {
    if (kilobytes >= HEAVY_TAB_MEMORY_KILOBYTES) {
      heavyTabIds.push(tabId);
    }
  }
  return heavyTabIds;
}

/**
 * What the Task Manager shows: each awake page's memory and processor use, and Bow's own.
 */
export function collectTaskList(): TaskListData {
  const inUseTabIds = new Set(findInUseTabIds());
  const pages: AwakePage[] = [];
  for (const [tabId, view] of getTabViews()) {
    const contents = getLiveContents(view);
    if (contents === null) {
      continue;
    }
    const isOnScreen = findWindowShowingTab(tabId) !== null;
    pages.push({ tabId: tabId, processId: contents.getOSProcessId(), canSleep: !isOnScreen && !inUseTabIds.has(tabId) });
  }
  const processes: ProcessUse[] = app.getAppMetrics().map((metric) => ({
    processId: metric.pid,
    memoryKilobytes: metric.memory.workingSetSize,
    cpuPercent: metric.cpu.percentCPUUsage,
  }));
  return buildTaskList(getState(), pages, processes, getSleepingTabIds().length);
}

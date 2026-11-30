/**
 * WHY this file exists:
 *   The app's starting point. It wires the parts together once Electron is ready: state, windows, overlay, menus,
 *   IPC, history, downloads and the auto-archive timers. The work itself lives in the modules it imports.
 *
 * Data source:
 *   Electron's app, the saved state (browserCore.ts), and the clock for the timers.
 *
 * Data flow:
 *   app ready → initializeState() → registerIpcHandlers() → restoreMainWindows() → createOverlayView() → timers
 *   page events → tabViewEvents → applyChange() / history / menus
 *   a link or an HTML file from another app (open-url / open-file) → handleExternalUrl() → Little Window or a Space
 */
import { app, nativeTheme, session } from "electron";
import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import {
  ARCHIVE_PRUNE_INTERVAL_MS,
  ARCHIVE_SWEEP_INTERVAL_MS,
  APP_ICON_DRAW_DELAY_MS,
  EXTENSION_UPDATE_FIRST_CHECK_MS,
  EXTENSION_UPDATE_INTERVAL_MS,
  IN_USE_REFRESH_INTERVAL_MS,
} from "../shared/settings";
import type { ItemId } from "../shared/types";
import { menuHost, runAction, runActionFromWindow } from "./actionRunner";
import { findTabsInUse, markTabsActive } from "./activity";
import { offerMoveToApplications, startAppUpdates } from "./appUpdates";
import { appMenuCommands } from "./appMenuCommands";
import { findTabsArchivingSoon, findTabsToArchive, pruneArchive } from "./autoArchive";
import { archiveUnusedTabsWithUndo } from "./archiveUndoController";
import { applySiteZoom } from "./pageCommands";
import { keepTestRunInBackground } from "./backgroundTesting";
import {
  applyChange,
  collectRuntimeState,
  findMainWindowIdOf,
  getState,
  getStateForWindow,
  getWindow,
  handlePageFullscreenChanged,
  initializeState,
  onStateChanged,
  saveStateNow,
  scheduleRuntimePush,
  setArchivingSoon,
  setPageMemory,
  setTabViewEvents,
  syncViews,
} from "./browserCore";
import { isAppQuitting, restoreMainWindows, showMainWindow } from "./mainWindows";
import { createCommandActionRegistry } from "./commandBarActions";
import { onDownloadStarted, startTrackingDownloads } from "./downloads";
import { forgetLinkTab, startClosingEmptyLinkViews } from "./linkDownloads";
import { getExtensionMenuItems, initializeExtensionHost, prepareExtensions } from "./extensionHost";
import { initializeAutofill } from "./autofillPopup";
import { initializePasswordOffers } from "./passwordOffers";
import { initializeFormMemory } from "./formMemoryRecorder";
import { initializePermissionPrompts } from "./permissionPrompts";
import { initializeHttpSignIn } from "./httpSignIn";
import { initializeCertificateErrors, noticeCertificateFailure } from "./certificateErrors";
import { registerFormsHelper, registerFormsIpc } from "./formsBridge";
import { registerSymbolIpc } from "./symbols";
import { getPictureInPictureTabId, registerPictureInPictureIpc } from "./pictureInPicture";
import { loadToolbarColors } from "./toolbarTint";
import { initializeFaviconAccents, refreshFaviconAccents } from "./faviconAccents";
import { updateExtensionsFromWebStore } from "./extensionsController";
import { isRecordableUrl } from "./history";
import { saveAllVaultsNow, useMockKeychainInTests } from "./passwordVault";
import { addVisit, loadHistory, saveHistoryNow, setVisitTitle } from "./historyStore";
import { registerIpcHandlers } from "./ipc";
import { archiveIdleLittleWindows, handleExternalUrl, registerLittleWindowIpc } from "./littleWindow";
import { readFrontApp } from "./linkSourceApps";
import { startGlobalShortcut } from "./globalShortcutController";
import { handleBowUrl } from "./bowUrlController";
import { loadPrivacyReport, savePrivacyReportNow } from "./privacyReportStore";
import { noticeLoadFailed } from "./httpsOnlyController";
import { showLoadErrorPage } from "./loadErrorPage";
import { keepWidevineOutOfTests, prepareWidevine } from "./widevine";
import { enablePinchZoomForWebPages } from "./pinchZoom";
import { clearForgettingProfiles, clearSiteDataOnQuit } from "./siteDataCleaner";
import { reinstallAppMenu, startShortcutEditing } from "./shortcutEditor";
import { loadTabHistories, saveTabHistoriesNow, startSavingTabHistories } from "./tabHistoryStore";
import { getReaderArticle, noticeReaderPageChanged, probeReaderPage } from "./readerController";
import type { LinkSourceApp } from "../shared/routingRules";
import { showPageContextMenu } from "./menus";
import { applyBoostToPage, runBoostJavaScript } from "./boostPages";
import { createStatusBubble, showLinkStatus, showToast } from "./statusBubble";
import { initializePeek, openPeek } from "./peek";
import { createOverlayView, getOverlayContents } from "./overlay";
import { openPasswords, refreshOpenPanel, registerOverlayIpc, setCommandActionRegistry } from "./overlayController";
import { getOnboardingContents, openOnboarding, refreshOnboarding, registerOnboardingIpc } from "./onboardingWindow";
import { startHandoff } from "./handoff";
import { noticeVisitedPage, startLiveFolderRefreshing } from "./liveFolderRefresher";
import { markSnapshotNeeded, startAutomaticSnapshots } from "./backupController";
import { flushSyncNow, markSyncedFileSaved, startSync } from "./syncController";
import { getProfileSession, onProfileSessionCreated, restrictWebPermissions, useChromeUserAgent } from "./profiles";
import { retakeCapture } from "./liveCaptures";
import { linkNativeMessagingHosts, listOtherBrowserHostFolders } from "./nativeMessagingHosts";
import { setNoteTitle, updateTabFavicon, updateTabPage } from "./state";
import { getStateFilePath } from "./store";
import { closeTabByUser, openLinkInNewTab } from "./tabActions";
import { getShownTabIds, getTabViews, refreshShownSnapshots, sleepTabView } from "./tabViews";
import { findTabsToSleep } from "./tabSleep";
import { findHeavyTabIds, measureAwakePages } from "./tabSleepController";
import { offerHeavyPageNotice } from "./heavyPageNotice";
import { KILOBYTES_PER_MEGABYTE } from "../shared/memoryText";
import { SNAPSHOT_REFRESH_MS } from "./tabSnapshots";
import { listCaptures, loadCaptures, readCaptureAsDataUrl } from "./captures";
import { initializeEaselsStore, readEasel, writeEasel } from "./easelsStore";
import { initializeNotesStore, readNote, writeNote } from "./notesStore";
import { createNoteUrl } from "../shared/notes";
import { applyCosmeticFilters, initializeAdBlocking, installAdBlocker } from "./adBlock";
import { initializeGoogleSignIn, installGoogleSignIn } from "./googleSignIn";
import { applyAppIcon, followSystemAppearance } from "./appIcon";
import { findRootLocation, findTab, getActiveSpace } from "./tree";
import { isSameSite } from "./urls";
import type { TabViewEvents } from "./tabViews";

/** The data folder's name in ~/Library/Application Support: the app's name before it became Bow. */
const DATA_FOLDER_NAME = "Sidebar Browser";

/** Command-line flag that skips the first-start tour (the end-to-end checks start with empty data folders). */
const SKIP_WELCOME_FLAG = "--skip-welcome";

/** How many of the Library's captures an easel offers to place. Our choice. */
const EASEL_CAPTURE_CHOICES = 40;

/** When this run of the app started. Auto-archive counts inactivity from here at the earliest. */
const launchedAt = Date.now();

/** Where the per-site toolbar colors are remembered (like Arc's TopBarColorCache). */
const TOOLBAR_COLORS_FILE_NAME = "toolbar-colors.json";

/** Links from other apps that arrived before the app was ready; null once they have been opened. */
let pendingExternalUrls: { url: string; sourceApp: LinkSourceApp | null }[] | null = [];

/** bow:// addresses that arrived before the app was ready; null once they have been carried out. */
let pendingBowUrls: string[] | null = [];

/** What tabViews.ts calls when a page does something. */
const tabViewEvents: TabViewEvents = {
  onPageChanged: (tabId, url, title) => {
    forgetLinkTab(tabId);
    noticeReaderPageChanged(tabId, url);
    const isOnScreen = getShownTabIds().includes(tabId);
    applyChange((state) => updateTabPage(state, tabId, url, title, isOnScreen));
    setVisitTitle(url, title);
  },
  onNavigated: (url, title) => {
    addVisit(url, title, Date.now());
    noticeVisitedPage(url);
  },
  onFaviconChanged: (tabId, faviconUrl) => applyChange((state) => updateTabFavicon(state, tabId, faviconUrl)),
  onRuntimeChanged: () => scheduleRuntimePush(),
  onOpenInNewTab: (tabId, url, disposition) => {
    if (shouldOpenInPeek(tabId, url)) {
      openPeek(url, tabId);
      return;
    }
    openLinkInNewTab(url, disposition, { sourceTabId: tabId });
  },
  onOpenInPeek: (tabId, url) => openPeek(url, tabId),
  onWillNavigate: (tabId, url, isUserInitiated) => {
    if (!isUserInitiated || !shouldOpenInPeek(tabId, url)) {
      return false;
    }
    openPeek(url, tabId);
    return true;
  },
  onContextMenu: (tabId, contents, params) => showPageContextMenu(menuHost, contents, params, getExtensionMenuItems(contents, params), tabId),
  onLoadFinished: (tabId, contents) => probeReaderPage(tabId, contents),
  onLoadFailed: (_tabId, contents, errorCode, errorName, validatedUrl, isMainFrame) => {
    // Exactly one of them decides: a page Bow upgraded to https falls back to http; a refused certificate warns; any
    // other failure of the page shows why, instead of a white page.
    const isHandledByHttpsOnly = noticeLoadFailed(contents, errorCode, validatedUrl, isMainFrame);
    if (isHandledByHttpsOnly) {
      return;
    }
    const isHandledByCertificateWarning = noticeCertificateFailure(contents, errorCode, validatedUrl, isMainFrame);
    if (isHandledByCertificateWarning) {
      return;
    }
    showLoadErrorPage(contents, errorCode, errorName, validatedUrl, isMainFrame);
  },
  onDomReady: (_tabId, contents) => {
    applySiteZoom(contents);
    applyBoostToPage(contents, getState()).catch(() => undefined);
    runBoostJavaScript(contents, getState());
    applyCosmeticFilters(contents).catch(() => undefined);
  },
  onLinkHover: (tabId, url) => {
    showLinkStatus(tabId, url).catch(() => undefined);
  },
  // Like a tab a script opened in Chrome: the tab goes (a Today tab to the Archive, ⇧⌘T brings it back). Pages end
  // while quitting too, and those must stay.
  onPageClosedItself: (tabId) => {
    if (!isAppQuitting()) {
      closeTabByUser(tabId);
    }
  },
  onPageFullscreenChanged: (tabId) => handlePageFullscreenChanged(tabId),
};

/**
 * Arc's rule: a link from a Pinned tab or Favorite to another site opens in a Peek, so the pinned page stays put.
 */
function shouldOpenInPeek(tabId: ItemId, url: string): boolean {
  const state = getState();
  const tab = findTab(state, tabId);
  const root = findRootLocation(state, tabId);
  // Links to apps (mailto:, zoommtg:, …) are not pages; they go to the app prompt instead.
  if (tab === undefined || root === null || root.kind === "today" || !isRecordableUrl(url)) {
    return false;
  }
  return !isSameSite(tab.url, url);
}

/**
 * Refreshes lastActiveAt for tabs in use and returns their ids. Runs more often than the sweep,
 * so a video you watch for two hours never looks unused.
 */
async function refreshTabsInUse(): Promise<ItemId[]> {
  const inUseTabIds = findTabsInUse(getTabViews(), getShownTabIds(), getPictureInPictureTabId());
  const now = Date.now();
  applyChange((state) => markTabsActive(state, inUseTabIds, now));
  return inUseTabIds;
}

/**
 * One auto-archive pass: refresh tabs in use first, then archive the ones past the threshold with reason "auto".
 * Little Windows left alone for 6 hours are archived too, like Arc's Little Arc.
 */
async function runArchiveSweep(): Promise<void> {
  const inUseTabIds = await refreshTabsInUse();
  const now = Date.now();
  archiveIdleLittleWindows(now);
  const tabIdsToArchive = findTabsToArchive(getState(), now, launchedAt, inUseTabIds);
  if (tabIdsToArchive.length === 0) {
    return;
  }

  console.log(`Auto-archived ${tabIdsToArchive.length} tab(s).`);
  archiveUnusedTabsWithUndo(tabIdsToArchive);
}

/**
 * Tells the sidebar which Today tabs archive soon (autoArchive.ts), so their rows can say so.
 */
function updateArchivingSoon(inUseTabIds: ItemId[], now: number): void {
  setArchivingSoon(findTabsArchivingSoon(getState(), now, launchedAt, inUseTabIds));
}

/**
 * Puts pages left alone for longer than "Sleep unused tabs after" (heavy pages: HEAVY_TAB_SLEEP_AFTER_MS) to sleep
 * (tabSleep.ts), freeing their memory. The sidebar hears about it with the next runtime push (a sleeping tab has no
 * page facts).
 */
function sleepIdleTabs(inUseTabIds: ItemId[], pageKilobytes: Map<ItemId, number>, now: number): void {
  const awakeTabIds = Array.from(getTabViews().keys());
  const heavyTabIds = findHeavyTabIds(pageKilobytes);
  const tabIdsToSleep = findTabsToSleep(getState(), awakeTabIds, inUseTabIds, now, heavyTabIds);
  let sleptCount = 0;
  for (const tabId of tabIdsToSleep) {
    if (sleepTabView(tabId)) {
      sleptCount += 1;
    }
  }
  if (sleptCount === 0) {
    return;
  }
  console.log(`${sleptCount} page(s) went to sleep.`);
  scheduleRuntimePush();
}

/**
 * Hands each awake page's memory to the sidebar, in whole megabytes, for the tabs' tooltips.
 */
function showPageMemory(pageKilobytes: Map<ItemId, number>): void {
  const megabytesByTab: Record<ItemId, number> = {};
  for (const [tabId, kilobytes] of pageKilobytes) {
    megabytesByTab[tabId] = Math.round(kilobytes / KILOBYTES_PER_MEGABYTE);
  }
  setPageMemory(megabytesByTab);
}

/**
 * Trims the archive to the newest ARCHIVE_LIMIT entries.
 */
function pruneOldArchiveEntries(): void {
  applyChange((state) => pruneArchive(state));
}

/**
 * Logs a failed timer run. The next run tries again, so one failure never stops auto-archive for good.
 */
function logTimerError(error: unknown): void {
  console.error("Auto-archive timer failed:", error);
}

/**
 * Starts the three timers: refresh tabs in use (every minute), archive sweep (every 5 minutes)
 * and archive pruning (every hour). Intervals come from shared/settings.ts.
 */
function startAutoArchiveTimers(): void {
  setInterval(() => {
    refreshTabsInUse()
      .then((inUseTabIds) => {
        const now = Date.now();
        const pageKilobytes = measureAwakePages();
        sleepIdleTabs(inUseTabIds, pageKilobytes, now);
        showPageMemory(pageKilobytes);
        offerHeavyPageNotice(pageKilobytes, inUseTabIds);
        updateArchivingSoon(inUseTabIds, now);
      })
      .catch(logTimerError);
  }, IN_USE_REFRESH_INTERVAL_MS);

  setInterval(() => {
    runArchiveSweep().catch(logTimerError);
  }, ARCHIVE_SWEEP_INTERVAL_MS);

  setInterval(pruneOldArchiveEntries, ARCHIVE_PRUNE_INTERVAL_MS);
}

/** Where the extension library looks for native messaging host manifests besides Chrome's folders. */
const NATIVE_MESSAGING_HOSTS_FOLDER_NAME = "NativeMessagingHosts";

/**
 * Links the native messaging hosts of other Chromium browsers into ours (nativeMessagingHosts.ts). A failure only
 * means fewer hosts; it never stops the start.
 */
function linkHostsOfOtherBrowsers(): void {
  try {
    const ourFolder = path.join(app.getPath("userData"), NATIVE_MESSAGING_HOSTS_FOLDER_NAME);
    linkNativeMessagingHosts(listOtherBrowserHostFolders(app.getPath("home")), ourFolder);
  } catch (error) {
    console.warn("Could not link the native messaging hosts of other browsers:", error);
  }
}

/**
 * Keeps Web Store extensions current: a first check shortly after startup, then every few hours, like Chrome.
 */
function startExtensionUpdates(): void {
  const runUpdates = (): void => {
    updateExtensionsFromWebStore().catch((error) => console.error("Extension updates failed:", error));
  };
  setTimeout(runUpdates, EXTENSION_UPDATE_FIRST_CHECK_MS);
  setInterval(runUpdates, EXTENSION_UPDATE_INTERVAL_MS);
}

/**
 * Shows the chosen Dock icon once the first window has loaded: drawing one blocks the main process for a moment, and
 * the sidebar's first picture waits for answers from it.
 */
function drawAppIconAfterStart(): void {
  const applyChosenIcon = (): void => {
    applyAppIcon(getState().settings.appIcon).catch((error) => console.warn("Could not show the chosen app icon:", error));
  };
  const firstWindow = getWindow();
  if (firstWindow === null || !firstWindow.webContents.isLoading()) {
    setTimeout(applyChosenIcon, APP_ICON_DRAW_DELAY_MS);
    return;
  }
  firstWindow.webContents.once("did-finish-load", () => setTimeout(applyChosenIcon, APP_ICON_DRAW_DELAY_MS));
}

/**
 * Returns the first web address in a list of command-line arguments, or null.
 */
function findUrlArgument(argumentList: string[]): string | null {
  const url = argumentList.find((argument) => isRecordableUrl(argument));
  return url ?? null;
}

/**
 * Runs once Electron is ready: loads the state, opens the window and overlay, connects IPC and menus,
 * shows the selected tab and starts the timers.
 */
async function handleAppReady(): Promise<void> {
  // A start without a saved state is the first one: the welcome tour shows (tests pass --skip-welcome).
  const isFirstStart = !fs.existsSync(getStateFilePath()) && !process.argv.includes(SKIP_WELCOME_FLAG);
  initializeState(getStateFilePath(), Date.now());
  loadHistory();
  loadPrivacyReport();
  // Each tab's back/forward list from the last run (scroll positions included), used the first time it is shown.
  loadTabHistories();
  loadToolbarColors(path.join(app.getPath("userData"), TOOLBAR_COLORS_FILE_NAME), scheduleRuntimePush);
  // The selected Favorite's border takes its icon's colour, like Arc's.
  initializeFaviconAccents(scheduleRuntimePush);
  onStateChanged(refreshFaviconAccents);
  refreshFaviconAccents(getState());
  loadCaptures(app.getPath("userData"));
  initializeNotesStore(app.getPath("userData"));
  initializeEaselsStore(app.getPath("userData"));
  // Pictures of the pages on screen stay fresh for the recent-tab switcher and previews.
  setInterval(refreshShownSnapshots, SNAPSHOT_REFRESH_MS);

  // Our own pages (sidebar, overlay, Little Window bar) use the default session; lock it down like the profiles.
  restrictWebPermissions(session.defaultSession);
  // A trackpad pinch zooms into web pages (not Bow's own), like in Chrome and Safari.
  enablePinchZoomForWebPages();
  // Sites ask before using the camera, microphone, location, notifications or the clipboard.
  initializePermissionPrompts();
  initializePasswordOffers();
  // Sites that ask for a username and password (HTTP authentication).
  initializeHttpSignIn();
  // Sites with a certificate Bow cannot trust: a warning page in the tab and a card with the choices.
  initializeCertificateErrors();
  // The list under a sign-in or address field (saved logins, remembered values).
  initializeAutofill((profileId) => openPasswords(profileId));
  // Bow Passwords: what the user types into forms (emails, names, addresses) is remembered and offered again.
  initializeFormMemory();
  // Ad blocking checks requests in every profile session; the lists load now when it is on.
  initializeAdBlocking(app.getPath("userData"), getState, () => refreshOpenPanel());
  onProfileSessionCreated(installAdBlocker);
  // Google's sign-in refuses Bow's Chrome user agent; its pages get Safari's, or Electron's own after a refusal
  // (googleSignIn.ts).
  initializeGoogleSignIn();
  onProfileSessionCreated(installGoogleSignIn);
  // Bow Passwords: the helper that notices sign-in forms runs in every profile session's pages (not private ones).
  onProfileSessionCreated(registerFormsHelper);
  startTrackingDownloads(
    () => {
      scheduleRuntimePush();
      refreshOpenPanel();
    },
    () => getState().settings,
  );
  startClosingEmptyLinkViews();
  // With the sidebar hidden its downloads card is not there, so a toast says that the file is coming.
  onDownloadStarted((_contents, fileName) => {
    if (!getState().settings.isSidebarVisible) {
      showToast(`Downloading ${fileName}`).catch(() => undefined);
    }
  });
  registerIpcHandlers({
    isTrustedSender: (sender) => findMainWindowIdOf(sender) !== null || sender === getOverlayContents() || sender === getOnboardingContents(),
    // The overlay is always in the focused window, so it gets the focused window's state.
    getState: (sender) => getStateForWindow(findMainWindowIdOf(sender) ?? getState().focusedWindowId),
    getRuntimeState: (sender) => collectRuntimeState(findMainWindowIdOf(sender) ?? getState().focusedWindowId),
    runAction: (action, sender) => {
      runActionFromWindow(action, findMainWindowIdOf(sender));
      refreshOpenPanel();
      refreshOnboarding();
    },
    readNote: (noteId) => readNote(noteId),
    saveNote: (noteId, html, title) => {
      markSnapshotNeeded();
      markSyncedFileSaved();
      if (writeNote(noteId, html)) {
        applyChange((state) => setNoteTitle(state, createNoteUrl(noteId), title));
      }
    },
    readEasel: (easelId) => readEasel(easelId),
    readReaderArticle: (tabId) => getReaderArticle(tabId),
    saveEasel: (easelId, json) => {
      markSnapshotNeeded();
      markSyncedFileSaved();
      writeEasel(easelId, json);
    },
    listCaptures: () =>
      listCaptures(EASEL_CAPTURE_CHOICES).map((record) => ({ id: record.id, title: record.title, url: record.url, thumbnailUrl: record.thumbnailUrl, source: record.source ?? null })),
    readCapture: (captureId) => readCaptureAsDataUrl(captureId),
    // The easel on screen belongs to the active Space: its profile's sign-ins see the page as the user does.
    retakeCapture: (source) => retakeCapture(source, getProfileSession(getActiveSpace(getState()).profileId)),
  });
  registerOverlayIpc();
  registerOnboardingIpc();
  registerLittleWindowIpc();
  registerSymbolIpc();
  registerFormsIpc();
  registerPictureInPictureIpc();
  setCommandActionRegistry(createCommandActionRegistry({ commands: appMenuCommands, runAction: runAction, getState: getState }));
  // The menu bar, with your own keys (Library › Shortcuts), built again when they change.
  startShortcutEditing(appMenuCommands, () => refreshOpenPanel());
  // Hosts that password managers registered for other Chromium browsers (Arc, Brave, …) are found by extensions here.
  linkHostsOfOtherBrowsers();
  // Profiles that forget their site data start clean, even after a crash or an update restart skipped the quit's
  // clearing; before extensions and pages, so nothing reads the old data first.
  await clearForgettingProfiles();
  clearSiteDataOnQuit();
  // Extensions load before the first page, so their content scripts reach the pages restored at startup.
  initializeExtensionHost(tabViewEvents);
  await prepareExtensions();
  // Protected video (F1 TV, Netflix): the Widevine module is ready before pages restored at startup ask for it.
  await prepareWidevine();

  setTabViewEvents(tabViewEvents);
  // Every window of the last session opens again, each with its own Space and selection (mainWindows.ts). At the
  // first start the onboarding's window comes first and the browser window shows when it ends.
  const showsOnboarding = isFirstStart && getState().settings.hasSeenWelcome !== true;
  restoreMainWindows(showsOnboarding);
  drawAppIconAfterStart();
  followSystemAppearance(() => getState().settings.appIcon);
  initializePeek(tabViewEvents);
  createOverlayView();
  createStatusBubble();
  syncViews();

  const startupUrl = findUrlArgument(process.argv.slice(1));
  if (startupUrl !== null) {
    openLinkInNewTab(startupUrl, "foreground");
  }

  const waitingLinks = pendingExternalUrls ?? [];
  pendingExternalUrls = null;
  for (const link of waitingLinks) {
    handleExternalUrl(link.url, link.sourceApp);
  }
  const waitingBowUrls = pendingBowUrls ?? [];
  pendingBowUrls = null;
  for (const url of waitingBowUrls) {
    handleBowUrl(url);
  }

  pruneOldArchiveEntries();
  startAutoArchiveTimers();
  startExtensionUpdates();
  // Once an update has downloaded, the app menu offers the restart instead of a check.
  startAppUpdates(() => reinstallAppMenu());
  if (!showsOnboarding) {
    offerMoveToApplications().catch((error) => console.error("Moving to Applications failed:", error));
  }
  startLiveFolderRefreshing();
  startGlobalShortcut();
  startSavingTabHistories();
  startAutomaticSnapshots();
  // The Library's Sync row shows how the last read or write went.
  startSync(() => refreshOpenPanel());
  startHandoff();
  // The onboarding's default-browser row: macOS asks in its own window, and Bow is active again once it is answered.
  app.on("did-become-active", () => refreshOnboarding());
  // The onboarding follows the system's light or dark while the Space's look is automatic.
  nativeTheme.on("updated", () => refreshOnboarding());
  if (showsOnboarding) {
    // Moving to Applications (from the disk image) restarts Bow there, so it is asked first; then the onboarding.
    offerMoveToApplications(false)
      .catch((error) => console.error("Moving to Applications failed:", error))
      .finally(() => openOnboarding(true));
  }
}

/**
 * A bow:// address: carried out now, or kept until the app is ready.
 */
function receiveBowUrl(url: string): void {
  if (pendingBowUrls === null) {
    handleBowUrl(url);
    return;
  }
  pendingBowUrls.push(url);
}

/**
 * A link from another app, once its sender is known: opened now, or kept until the app is ready.
 */
function receiveExternalUrl(url: string, sourceApp: LinkSourceApp | null): void {
  if (pendingExternalUrls === null) {
    handleExternalUrl(url, sourceApp);
    return;
  }
  pendingExternalUrls.push({ url: url, sourceApp: sourceApp });
}

/**
 * The data folder keeps the app's first name. Electron names it after the app, so the rename to Bow (2026-10-27)
 * would otherwise have started everyone with an empty browser. A run given its own folder (--user-data-dir, the
 * tests' throwaway profiles) keeps that one.
 */
function keepDataFolder(): void {
  if (app.commandLine.hasSwitch("user-data-dir")) {
    return;
  }
  app.setPath("userData", path.join(app.getPath("appData"), DATA_FOLDER_NAME));
}

/**
 * Entry point: one instance only (a second launch with a link opens it in a Little Window, like Arc),
 * then start once Electron is ready. Keeps running when the last main window closes, like other Mac apps
 * (mainWindows.ts); ⌘Q quits.
 */
function startApp(): void {
  // e2e runs only: windows stay invisible and never take the focus (backgroundTesting.ts).
  keepTestRunInBackground();
  // e2e runs only: safeStorage uses a test key instead of the real Keychain (passwordVault.ts).
  useMockKeychainInTests();
  // e2e runs only: no Widevine download from Google (widevine.ts).
  keepWidevineOutOfTests();
  // Before anything reads the data folder (the single-instance lock lives in it).
  keepDataFolder();
  useChromeUserAgent();
  const isFirstInstance = app.requestSingleInstanceLock();
  if (!isFirstInstance) {
    app.quit();
    return;
  }
  app.on("second-instance", (_event, argumentList) => {
    const url = findUrlArgument(argumentList);
    if (url !== null) {
      readFrontApp().then((sourceApp) => handleExternalUrl(url, sourceApp));
      return;
    }
    // Opening Bow again (Finder, Spotlight) brings its window forward, or the last one back after all were closed.
    showMainWindow();
  });
  // Links from other apps (when this browser is the default) open in a Little Window, like Arc. A link that
  // launched the app arrives before it is ready and waits in pendingExternalUrls.
  app.on("open-url", (event, url) => {
    event.preventDefault();
    // bow:// addresses drive Bow from other apps (bowUrls.ts); one that launched the app waits until it is ready.
    if (url.toLowerCase().startsWith("bow:")) {
      receiveBowUrl(url);
      return;
    }
    if (!isRecordableUrl(url)) {
      return;
    }
    // The app in front sent the link: read it before Bow comes forward, so Air Traffic Control can route by app.
    readFrontApp().then((sourceApp) => receiveExternalUrl(url, sourceApp));
  });
  // An HTML file opened from Finder (or dropped on the Dock icon) comes like a link from another app: macOS sends
  // it to the default browser, and lists Bow as one only because it declares HTML files (build/extend-info.plist).
  app.on("open-file", (event, filePath) => {
    event.preventDefault();
    const url = pathToFileURL(filePath).href;
    readFrontApp().then((sourceApp) => receiveExternalUrl(url, sourceApp));
  });
  app.whenReady().then(handleAppReady);
  app.on("before-quit", () => {
    saveHistoryNow();
    saveAllVaultsNow();
    savePrivacyReportNow();
    // Before the windows close their pages, which takes the lists with them.
    saveTabHistoriesNow();
  });
  // After the windows have closed (closing one changes the state), so the last change reaches the file.
  app.on("will-quit", () => {
    saveStateNow();
    flushSyncNow();
  });
  // Bow keeps running with every window closed, like other Mac apps: without a listener here Electron would quit.
  // ⌘Q quits; the Dock icon, ⌘N or a link opens the last window again (mainWindows.ts showMainWindow).
  app.on("window-all-closed", () => undefined);
}

startApp();

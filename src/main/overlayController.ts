/**
 * WHY this file exists:
 *   Opens and runs the overlay panels: the Command Bar (rank results while typing, act on the chosen line), the
 *   Library (archive, history, downloads, settings), site controls and Find in page. It answers the overlay page's
 *   messages, and only from the overlay page itself.
 *
 * Data source:
 *   browserCore.ts (state), historyStore.ts, downloads.ts, the selected page (tabViews.ts), DuckDuckGo's
 *   suggestion service for search suggestions, and the action registry (commandBarActions.ts).
 *
 * Data flow:
 *   ⌘T → openCommandBar() → showOverlay → overlay types → "overlay:query" → rankCommandBarResults → lines
 *   (suggestions arrive later as "overlay:results") → "overlay:choose" → close overlay → run the result
 */
import { app, clipboard, ipcMain, Menu, nativeTheme, net, ShareMenu } from "electron";
import type { IpcMainInvokeEvent, MenuItemConstructorOptions, Rectangle, WebContents } from "electron";
import { LIBRARY_SECTIONS, OVERLAY_CHANNELS } from "../shared/overlay";
import type { CommandBarLine, CommandBarMode, LibraryData, LibrarySection, LibrarySpaceItem, OverlayPanel, OverlayRect, SiteCommand, SiteInfo, SwitcherTab, TaskListData } from "../shared/overlay";
import { getSnapshot } from "./tabSnapshots";
import { copyPngToClipboard, listCaptures, runCaptureCommand, saveCapture } from "./captures";
import { describeCaptureSource } from "./liveCaptures";
import type { CaptureCommand } from "./captures";
import type { BrowserState, ItemId, ProfileId, SitePermissionKind, SpaceTemplateItem, SpaceTheme } from "../shared/types";
import {
  applyChange,
  getLayoutOptions,
  getLibraryWidth,
  getRecentTabIds,
  getState,
  getWindow,
  listMainWindows,
  sendSidebarCommand,
  getLibrarySection,
  setLibrarySection,
  setLibraryWindow,
  setNewTabPending,
} from "./browserCore";
import { rankCommandBarResults, rankTabSearchResults } from "./commandBar";
import { isChainableActionId } from "./commandChains";
import { listKnownSourceApps, refreshRunningApps } from "./linkSourceApps";
import { getGlobalShortcutStatus } from "./globalShortcutController";
import { getPrivacySummary } from "./privacyReportStore";
import { buildShortcutEditorData, cancelShortcutRecording } from "./shortcutEditor";
import { describeSpaceIconAsText } from "../shared/spaceIcons";
import { RESTART_TO_UPDATE_ID } from "./commandBarActions";
import { closeAutofillPopup } from "./autofillPopup";
import { MAX_LOGIN_FIELD_LENGTH } from "./passwords";
import { onVaultChanged } from "./passwordVault";
import { buildPasswordsData, choosePasswordsProfile, copyPassword, copyUsername, revealPassword, saveEditedLogin } from "./passwordsLibrary";
import { focusMainWindow, showMainWindow } from "./mainWindows";
import type { CommandBarResult } from "./commandBar";
import type { CommandActionRegistry } from "./commandBarActions";
import * as os from "node:os";
import { getDownloadFolder, getDownloads, showDownloadInFolder } from "./downloads";
import { getSyncStatus } from "./syncController";
import { collectShortcutGroups } from "./shortcutSheet";
import { matchSearchKeyword } from "../shared/searchKeywords";
import { activateExtensionOfActiveProfile, getExtensionIconUrl, getExtensionLoadError, listExtensionTiles } from "./extensionHost";
import { searchHistory } from "./history";
import { clearHistory, getHistory } from "./historyStore";
import { computeCardBounds } from "./layout";
import { THEME_PRESETS } from "./themePresets";
import { addZappedSelector, findBoostForUrl } from "./boosts";
import { reapplyBoostsToAllPages, zapElements } from "./boostPages";
import { getSiteKey } from "./urls";
import {
  DEFAULT_PROFILE_ID,
  FOLDER_LIST_CLOSE_DELAY_MS,
  FOLDER_LIST_EDGE_PX,
  FOLDER_LIST_GAP_PX,
  FOLDER_LIST_MAX_HEIGHT_PX,
  FOLDER_LIST_ROW_HEIGHT_PX,
  FOLDER_LIST_SEARCH_HEIGHT_PX,
  FOLDER_LIST_WIDTH_PX,
  SIDEBAR_WIDTH_PX,
  TASK_MANAGER_REFRESH_MS,
} from "../shared/settings";
import { buildFolderList } from "./folderList";
import type { Bounds } from "./layout";
import { getOverlayContents, hideOverlay, sendToOverlay, setOverlayBounds, showOverlay } from "./overlay";
import { closePeek, finishPeekCloseOf, finishPeekGrow, isPeekClosing, isPeekOpen, navigatePeek, openPeekAsTab, openPeekInSplit } from "./peek";
import { toggleDevTools, translatePage, zoomPage } from "./pageCommands";
import { splitTabs } from "./split";
import { getSelectedTabId, openTab, restoreArchivedTab, selectTab } from "./state";
import { areFavoritesKeptAwake, isKeptAwake, readTabSleepAfter } from "./tabSleep";
import { collectTaskList } from "./tabSleepController";
import { loadUrlInTab, openLinkInNewTab, openOrSwitchToTab, setMuted } from "./tabActions";
import { findWindowShowingTab, getFocusedContents, getShownTabIdsInWindow, getTabContents, getTabViews } from "./tabViews";
import { showToast } from "./statusBubble";
import { findProfileIdOfItem, findTab, getActiveSpace } from "./tree";
import { getPermissionOrigin, getSitePermissions } from "./sitePermissions";
import { looksLikeWebAddress, normalizeTypedInput } from "./urls";
import { buildSuggestUrl, findSearchEngine, findSpaceSearchEngine } from "../shared/searchEngines";
import { DEFAULT_APP_ICON_ID } from "../shared/appIconDrawing";
import { isDeveloperModeOn } from "../shared/developerMode";
import { listImportSources } from "./browserImportController";
import { addMenuIcons } from "./menuIcons";
import { describeAdBlock, getBlockedCount, isAdBlockActiveFor } from "./adBlock";

/** Most suggestions mixed into the results. */
const SUGGESTIONS_LIMIT = 4;

/** Give up on suggestions after this long; results without them are already on screen. */
const SUGGESTION_TIMEOUT_MS = 1500;

/** Most history lines sent to the Library at once. */
const LIBRARY_HISTORY_LIMIT = 300;

/** The Task Manager's numbers are measured only while it is shown. */
const EMPTY_TASK_LIST: TaskListData = { lines: [], pagesMemoryMb: 0, bowMemoryMb: 0, sleepingCount: 0 };

/** Size of the Find bar, which sits in the top-right corner of the page card. Our choice. */
const FIND_BAR_WIDTH_PX = 380;
const FIND_BAR_HEIGHT_PX = 56;
const FIND_BAR_MARGIN_PX = 10;

/** Size of a permission prompt, at the page card's top left. Must fit overlay.css's .permission-prompt. */
const PERMISSION_PROMPT_WIDTH_PX = 360;
const PERMISSION_PROMPT_HEIGHT_PX = 116;
const PERMISSION_PROMPT_MARGIN_PX = 10;

/** Size of the "Save password?" card, in the same place. Must fit overlay.css's .password-prompt. Our choice. */
const SAVE_PASSWORD_PROMPT_WIDTH_PX = 360;
const SAVE_PASSWORD_PROMPT_HEIGHT_PX = 132;

/** Size of the HTTP sign-in card in the same place: the base is the title, realm, two fields and buttons; a saved login and the save box add a row each. Must fit overlay.css's .http-sign-in. Our choice. */
const HTTP_SIGN_IN_WIDTH_PX = 360;
const HTTP_SIGN_IN_BASE_HEIGHT_PX = 196;
const HTTP_SIGN_IN_SAVED_LOGIN_ROW_PX = 38;
const HTTP_SIGN_IN_SAVE_BOX_ROW_PX = 28;

/** Size of the certificate warning card, in the same place: a title and two buttons one above the other. Must fit overlay.css's .certificate-warning. Our choice. */
const CERTIFICATE_WARNING_WIDTH_PX = 360;
const CERTIFICATE_WARNING_HEIGHT_PX = 128;

/** Why a panel went away: closed (Escape, a click outside, an answer) or replaced by another panel. */
export type PanelEndReason = "closed" | "replaced";

/** Functions to run when a panel goes away (permissionPrompts.ts shows a waiting prompt or notes a dismissal). */
const panelEndListeners: ((panel: OverlayPanel, reason: PanelEndReason) => void)[] = [];

/**
 * Registers a function to run whenever a panel closes or another panel replaces it.
 */
export function onPanelEnded(listener: (panel: OverlayPanel, reason: PanelEndReason) => void): void {
  panelEndListeners.push(listener);
}

/**
 * Tells the listeners that a panel went away.
 */
function notifyPanelEnded(panel: OverlayPanel, reason: PanelEndReason): void {
  for (const listener of panelEndListeners) {
    listener(panel, reason);
  }
}

/**
 * True while the overlay shows any panel.
 */
export function isPanelShown(): boolean {
  return shownPanel !== null;
}

/** The panel on screen, or null. */
let shownPanel: OverlayPanel | null = null;

/** The results of the last query, by id, so a chosen id can be turned back into a result. */
let lastResults = new Map<string, CommandBarResult>();

/** The newest query; late suggestion answers for older queries are dropped. */
let latestQuery = "";

/** The text the Find bar last searched for, so ⌘G can search again. */
let lastFindText = "";

/** Pages whose "found-in-page" event already reports to the Find bar. */
const findListeners = new WeakSet<WebContents>();

/** The action list for the Command Bar. Set once at startup. */
let actionRegistry: CommandActionRegistry | null = null;

/**
 * Gives the controller the Command Bar's action list. Runs once at startup.
 */
export function setCommandActionRegistry(registry: CommandActionRegistry): void {
  actionRegistry = registry;
}

/**
 * Runs a Command Bar action from elsewhere (Library › Chains' Run), the panel closed first so it acts on the page.
 */
export function runCommandBarAction(actionId: string): void {
  closeOverlay();
  actionRegistry?.run(actionId);
}

/**
 * The actions a chain step may run (Library › Chains): the Command Bar's, without the chains themselves and without
 * Restart to Update (a restart would cut the chain short).
 */
function listChainableActions(): { id: string; title: string }[] {
  const actions = actionRegistry === null ? [] : actionRegistry.list();
  const chainable = actions.filter((action) => isChainableActionId(action.id) && action.id !== RESTART_TO_UPDATE_ID);
  return chainable.map((action) => ({ id: action.id, title: action.title }));
}

/**
 * True when the active Space draws dark: its own setting, or the system's for "automatic".
 */
function isActiveSpaceDark(state: BrowserState): boolean {
  const appearance = getActiveSpace(state).theme.appearance;
  if (appearance === "auto") {
    return nativeTheme.shouldUseDarkColors;
  }
  return appearance === "dark";
}

/**
 * Where the overlay goes: the whole window for modal panels, a small corner of the card for the Find bar.
 */
function computeOverlayBounds(panel: OverlayPanel): Bounds | null {
  const window = getWindow();
  if (window === null) {
    return null;
  }
  const contentSize = window.getContentSize();
  const contentWidth = contentSize[0] ?? 0;
  const contentHeight = contentSize[1] ?? 0;
  if (panel.kind === "library") {
    // Arc's Library takes the sidebar column, which widens for it (layout.ts); the page stays usable beside it.
    return { x: 0, y: 0, width: getLibraryWidth(), height: contentHeight };
  }
  if (panel.kind === "folderList") {
    return panel.frame;
  }
  if (panel.kind === "tabTooltip") {
    // Kept inside the window (the sidebar placed it beside the pointer; the window may have shrunk since).
    const width = Math.min(panel.frame.width, contentWidth);
    const height = Math.min(panel.frame.height, contentHeight);
    const x = Math.max(0, Math.min(panel.frame.x, contentWidth - width));
    const y = Math.max(0, Math.min(panel.frame.y, contentHeight - height));
    return { x: x, y: y, width: width, height: height };
  }
  if (panel.kind === "savePassword") {
    const pageCard = computeCardBounds(contentWidth, contentHeight, getLayoutOptions());
    return { x: pageCard.x + PERMISSION_PROMPT_MARGIN_PX, y: pageCard.y + PERMISSION_PROMPT_MARGIN_PX, width: SAVE_PASSWORD_PROMPT_WIDTH_PX, height: SAVE_PASSWORD_PROMPT_HEIGHT_PX };
  }
  if (panel.kind === "certificateWarning") {
    const pageCard = computeCardBounds(contentWidth, contentHeight, getLayoutOptions());
    return { x: pageCard.x + PERMISSION_PROMPT_MARGIN_PX, y: pageCard.y + PERMISSION_PROMPT_MARGIN_PX, width: CERTIFICATE_WARNING_WIDTH_PX, height: CERTIFICATE_WARNING_HEIGHT_PX };
  }
  if (panel.kind === "httpSignIn") {
    const pageCard = computeCardBounds(contentWidth, contentHeight, getLayoutOptions());
    const savedLoginHeight = panel.savedUsername === null ? 0 : HTTP_SIGN_IN_SAVED_LOGIN_ROW_PX;
    const saveBoxHeight = panel.canSave ? HTTP_SIGN_IN_SAVE_BOX_ROW_PX : 0;
    const height = HTTP_SIGN_IN_BASE_HEIGHT_PX + savedLoginHeight + saveBoxHeight;
    return { x: pageCard.x + PERMISSION_PROMPT_MARGIN_PX, y: pageCard.y + PERMISSION_PROMPT_MARGIN_PX, width: HTTP_SIGN_IN_WIDTH_PX, height: height };
  }
  if (panel.kind === "permission") {
    // Under the toolbar at the page's top left, like Chromium's permission bubble; the page stays usable around it.
    const pageCard = computeCardBounds(contentWidth, contentHeight, getLayoutOptions());
    return { x: pageCard.x + PERMISSION_PROMPT_MARGIN_PX, y: pageCard.y + PERMISSION_PROMPT_MARGIN_PX, width: PERMISSION_PROMPT_WIDTH_PX, height: PERMISSION_PROMPT_HEIGHT_PX };
  }
  if (panel.kind !== "find") {
    return { x: 0, y: 0, width: contentWidth, height: contentHeight };
  }
  const card = computeCardBounds(contentWidth, contentHeight, getLayoutOptions());
  return {
    x: card.x + card.width - FIND_BAR_WIDTH_PX - FIND_BAR_MARGIN_PX,
    y: card.y + FIND_BAR_MARGIN_PX,
    width: FIND_BAR_WIDTH_PX,
    height: FIND_BAR_HEIGHT_PX,
  };
}

/** Most rows a Space's column in Library › Spaces lists, and how deep it follows folders. Our choice. */
const LIBRARY_SPACE_ITEMS_LIMIT = 80;
const LIBRARY_SPACE_DEPTH_LIMIT = 3;

/**
 * A Space's pinned folders and tabs for its column in Library › Spaces: each folder followed by what it holds, a split
 * view's tabs in its place. Adds to `items` and returns it.
 */
function listSpaceItems(state: BrowserState, itemIds: ItemId[], depth: number, items: LibrarySpaceItem[]): LibrarySpaceItem[] {
  if (depth > LIBRARY_SPACE_DEPTH_LIMIT) {
    return items;
  }
  for (const itemId of itemIds) {
    const item = state.items[itemId];
    if (item === undefined || items.length >= LIBRARY_SPACE_ITEMS_LIMIT) {
      continue;
    }
    if (item.kind === "tab") {
      items.push({ id: item.id, kind: "tab", title: item.customTitle ?? item.title, url: item.url, faviconUrl: item.faviconUrl, depth: depth });
    }
    if (item.kind === "folder") {
      items.push({ id: item.id, kind: "folder", title: item.title, url: "", faviconUrl: null, depth: depth });
      listSpaceItems(state, item.childIds, depth + 1, items);
    }
    if (item.kind === "split") {
      listSpaceItems(state, item.childIds, depth, items);
    }
  }
  return items;
}

/**
 * A path as Finder people read it: the home folder as "~" ("~/Downloads").
 */
function shortenHomePath(folder: string): string {
  const home = os.homedir();
  return folder === home || folder.startsWith(`${home}/`) ? `~${folder.slice(home.length)}` : folder;
}

/**
 * Library › Privacy's profiles: each with the Spaces that use it and its Forget Site Data on Quit choice.
 */
function listPrivacyProfiles(state: BrowserState): LibraryData["privacy"]["profiles"] {
  const profiles: LibraryData["privacy"]["profiles"] = [];
  for (const profile of state.profiles) {
    const spaceNames: string[] = [];
    for (const space of state.spaces) {
      if (space.profileId === profile.id) {
        spaceNames.push(`${describeSpaceIconAsText(space.icon)} ${space.name}`);
      }
    }
    profiles.push({ id: profile.id, name: profile.name, spaces: spaceNames.join(", "), forgetsSiteDataOnQuit: profile.forgetsSiteDataOnQuit === true });
  }
  return profiles;
}

/**
 * How many Pinned items (tabs and folders, inside folders too) a template makes.
 */
function countTemplateItems(items: SpaceTemplateItem[]): number {
  let count = 0;
  for (const item of items) {
    count += item.kind === "folder" ? 1 + countTemplateItems(item.children) : 1;
  }
  return count;
}

/**
 * Collects what the Library shows.
 */
function buildLibraryData(state: BrowserState): LibraryData {
  const historyLines = getHistory()
    .slice(0, LIBRARY_HISTORY_LIMIT)
    .map((entry) => ({ url: entry.url, title: entry.title, lastVisitAt: entry.lastVisitAt }));
  return {
    archive: state.archive,
    spaces: state.spaces.map((space) => ({
      id: space.id,
      name: space.name,
      icon: space.icon,
      theme: space.theme,
      pinnedCount: space.pinnedIds.length,
      todayCount: space.todayIds.length,
      profileName: state.profiles.find((profile) => profile.id === space.profileId)?.name ?? "",
      isActive: space.id === state.activeSpaceId,
      items: listSpaceItems(state, space.pinnedIds, 0, []),
    })),
    boosts: (state.boosts ?? []).map((boost) => ({ site: boost.site, isEnabled: boost.isEnabled, zapCount: boost.zappedSelectors.length, hasCss: boost.css.trim() !== "" })),
    history: historyLines,
    downloads: getDownloads(),
    media: listCaptures(LIBRARY_MEDIA_LIMIT).map((record) => ({
      id: record.id,
      title: record.title,
      url: record.url,
      createdAt: record.createdAt,
      width: record.width,
      height: record.height,
      thumbnailUrl: record.thumbnailUrl,
    })),
    archiveAfterMs: state.settings.archiveAfterMs,
    tabSleepAfterMs: readTabSleepAfter(state.settings),
    searchEngineId: findSearchEngine(state.settings.searchEngine).id,
    appIcon: state.settings.appIcon ?? DEFAULT_APP_ICON_ID,
    areTitlesTidy: state.settings.areTitlesTidy !== false,
    showsFullUrls: state.settings.showsFullUrls === true,
    areSnapshotsOn: state.settings.areSnapshotsOn !== false,
    sync: getSyncStatus(),
    searchKeywords: state.searchKeywords ?? [],
    commandChains: state.commandChains ?? [],
    linkSourceApps: listKnownSourceApps(),
    shortcuts: buildShortcutEditorData(state),
    passwords: buildPasswordsData(state, getLibrarySection() === "passwords", refreshOpenPanel),
    privacy: {
      summary: getPrivacySummary(Date.now()),
      isAdBlockOn: state.settings.isAdBlockOn === true,
      isHttpsOnly: state.settings.isHttpsOnly === true,
      profiles: listPrivacyProfiles(state),
    },
    globalShortcut: state.settings.globalShortcut ?? null,
    globalShortcutOpens: state.settings.globalShortcutOpens ?? "commandBar",
    globalShortcutStatus: getGlobalShortcutStatus(),
    spaceTemplates: (state.spaceTemplates ?? []).map((template) => ({ id: template.id, name: template.name, icon: template.icon, itemCount: countTemplateItems(template.pinned) })),
    chainActions: listChainableActions(),
    downloadFolder: shortenHomePath(getDownloadFolder()),
    asksWhereToSave: state.settings.asksWhereToSave === true,
    areFavoritesKeptAwake: areFavoritesKeptAwake(state.settings),
    keepAwakeSites: state.keepAwakeSites ?? [],
    tasks: getLibrarySection() === "tasks" ? collectTaskList() : EMPTY_TASK_LIST,
    adBlock: describeAdBlock(state),
    routingRules: state.routingRules ?? [],
    extensions: (state.extensions ?? []).map((extension) => ({
      id: extension.id,
      profileId: extension.profileId,
      profileName: state.profiles.find((profile) => profile.id === extension.profileId)?.name ?? "",
      name: extension.name,
      version: extension.version,
      isEnabled: extension.isEnabled,
      source: extension.source,
      iconUrl: getExtensionIconUrl(extension),
      loadError: extension.isEnabled ? getExtensionLoadError(extension.profileId, extension.id) : null,
    })),
    newSpaceTheme: pickNewSpaceTheme(state),
  };
}

/**
 * The theme a new Space gets: the next preset in turn, like the sidebar's + menu (menus.ts).
 */
function pickNewSpaceTheme(state: BrowserState): SpaceTheme {
  const nextPreset = THEME_PRESETS[state.spaces.length % THEME_PRESETS.length] ?? THEME_PRESETS[0];
  return { colors: nextPreset?.colors ?? ["#d9d4e9"], appearance: nextPreset?.appearance ?? "auto", grain: 0 };
}

/**
 * Collects what the site controls show about the selected page, or null when no tab is selected.
 */
function buildSiteInfo(state: BrowserState): SiteInfo | null {
  const selectedTabId = getSelectedTabId(state);
  const tab = selectedTabId === null ? undefined : findTab(state, selectedTabId);
  if (tab === undefined) {
    return null;
  }
  const contents = getTabContents(tab.id);
  let host = tab.url;
  try {
    host = new URL(tab.url).host;
  } catch {
    // Keep the full address as the label.
  }
  const zoomFactor = contents === null ? 1 : contents.getZoomFactor();
  const profileId = findProfileIdOfItem(state, tab.id) ?? DEFAULT_PROFILE_ID;
  const origin = getPermissionOrigin(tab.url);
  const permissions = origin === null ? [] : getSitePermissions(state, profileId, origin).map((answer) => ({ kind: answer.kind, isAllowed: answer.isAllowed }));
  const boost = findBoostForUrl(state, tab.url);
  const boostSummary = boost === undefined ? null : { isEnabled: boost.isEnabled, zapCount: boost.zappedSelectors.length, hasCss: boost.css.trim() !== "" };
  return {
    tabId: tab.id,
    url: tab.url,
    host: host,
    isSecure: tab.url.startsWith("https://"),
    isMuted: tab.isMuted,
    zoomPercent: Math.round(zoomFactor * 100),
    isLoaded: contents !== null,
    site: getSiteKey(tab.url),
    boost: boostSummary,
    profileId: profileId,
    origin: origin,
    permissions: permissions,
    isDeveloperMode: isDeveloperModeOn(state, tab.url),
    isKeptAwake: isKeptAwake(state, tab.url),
    adBlock: state.settings.isAdBlockOn === true ? { isOnForSite: isAdBlockActiveFor(state, tab.url), blockedCount: contents === null ? 0 : getBlockedCount(contents) } : null,
    extensions: listExtensionTiles(state, profileId),
  };
}

/**
 * Opens the Boost CSS editor for the selected tab's site.
 */
export function openBoostEditor(requestedSite?: string): void {
  const state = getState();
  const site = requestedSite ?? buildSiteInfo(state)?.site ?? null;
  if (site === null) {
    return;
  }
  const boost = (state.boosts ?? []).find((candidate) => candidate.site === site);
  openPanel({
    kind: "boost",
    site: site,
    css: boost?.css ?? "",
    hueShift: boost?.hueShift ?? 0,
    isInverted: boost?.isInverted ?? false,
    fontId: boost?.fontId ?? "",
    javascript: boost?.javascript ?? "",
    isJavaScriptOn: boost?.isJavaScriptOn ?? false,
    zapCount: boost?.zappedSelectors.length ?? 0,
  });
}

/**
 * Starts Zap mode on the selected tab: the panel closes, and each click in the page hides that element.
 */
function startZapping(site: string, tabId: string): void {
  closeOverlay();
  zapElements(tabId, (selector) => {
    applyChange((state) => addZappedSelector(state, site, selector, Date.now()));
    reapplyBoostsToAllPages(getState());
  });
}

/**
 * Opens a panel in the overlay.
 */
function openPanel(panel: OverlayPanel): void {
  // The field list and a panel never share the screen.
  closeAutofillPopup();
  // Panels live in a main window: with every window closed (Bow keeps running), ⌘T, ⌘L or the Library open the last
  // window again first, as Chrome's ⌘T opens a window.
  const window = getWindow() ?? showMainWindow();
  const bounds = computeOverlayBounds(panel);
  if (bounds === null) {
    return;
  }
  const state = getState();
  const replacedPanel = shownPanel;
  shownPanel = panel;
  setNewTabPending(panel.kind === "commandBar" && panel.mode === "newTab");
  // The Library takes the focused window's sidebar column (as wide as its section needs); any other panel gives it back.
  if (panel.kind === "library") {
    setLibrarySection(panel.section);
  }
  setLibraryWindow(panel.kind === "library" ? state.focusedWindowId : null);
  if (panel.kind !== "folderList") {
    stopWatchingFolderListPointer();
  }
  if (replacedPanel !== null) {
    notifyPanelEnded(replacedPanel, "replaced");
  }
  const library = panel.kind === "library" ? buildLibraryData(state) : null;
  const site = panel.kind === "siteControls" ? buildSiteInfo(state) : null;
  const takesKeyboard = panel.kind !== "tabTooltip";
  showOverlay(window, bounds, { panel: panel, isDark: isActiveSpaceDark(state), library: library, site: site }, takesKeyboard).catch((error) => {
    console.error("Could not open the overlay:", error);
  });
}

/**
 * Shows a permission prompt (permissionPrompts.ts decides when).
 */
export function openPermissionPrompt(requestId: string, host: string, kinds: SitePermissionKind[], appName: string | null): void {
  openPanel({ kind: "permission", requestId: requestId, host: host, kinds: kinds, appName: appName });
}

/**
 * Closes the overlay when it shows the given permission prompt.
 */
export function closePermissionPrompt(requestId: string): void {
  if (shownPanel?.kind === "permission" && shownPanel.requestId === requestId) {
    closeOverlay();
  }
}

/**
 * Shows the choices under a tab's certificate warning (certificateErrors.ts decides when).
 */
export function openCertificateWarning(requestId: string, host: string): void {
  openPanel({ kind: "certificateWarning", requestId: requestId, host: host });
}

/**
 * Closes the overlay when it shows the given certificate warning card.
 */
export function closeCertificateWarning(requestId: string): void {
  if (shownPanel?.kind === "certificateWarning" && shownPanel.requestId === requestId) {
    closeOverlay();
  }
}

/**
 * Shows a site's HTTP sign-in card (httpSignIn.ts decides when). The saved password never goes to the overlay.
 */
export function openHttpSignIn(panel: Extract<OverlayPanel, { kind: "httpSignIn" }>): void {
  openPanel(panel);
}

/**
 * Closes the overlay when it shows the given HTTP sign-in card.
 */
export function closeHttpSignIn(requestId: string): void {
  if (shownPanel?.kind === "httpSignIn" && shownPanel.requestId === requestId) {
    closeOverlay();
  }
}

/**
 * Shows "Save password for <host>?" (passwordOffers.ts decides when). The password itself never goes to the overlay.
 */
export function openPasswordOffer(offerId: string, host: string, username: string, isUpdate: boolean): void {
  openPanel({ kind: "savePassword", offerId: offerId, host: host, username: username, isUpdate: isUpdate });
}

/**
 * Closes the overlay when it shows the given password offer.
 */
export function closePasswordOffer(offerId: string): void {
  if (shownPanel?.kind === "savePassword" && shownPanel.offerId === offerId) {
    closeOverlay();
  }
}

/**
 * Opens the Command Bar. "editUrl" starts with the current address, like ⌘L.
 */
export function openCommandBar(mode: CommandBarMode, typedText: string = ""): void {
  const state = getState();
  // A Space can open a page of its own on ⌘T instead (Space menu › New Tab Opens). Always a new tab: the
  // duplicate-tab rule (switch to an open copy) would make a second ⌘T go back to the first one.
  const newTabUrl = getActiveSpace(state).newTabUrl;
  if (mode === "newTab" && newTabUrl !== undefined) {
    applyChange((current) => openTab(current, newTabUrl, Date.now()));
    return;
  }
  const selectedTabId = getSelectedTabId(state);
  const selectedTab = selectedTabId === null ? undefined : findTab(state, selectedTabId);
  const currentUrl = mode === "editUrl" && selectedTab !== undefined ? selectedTab.url : "";
  // Text from elsewhere (a bow://command-bar address) is typed in already.
  const initialText = typedText === "" ? currentUrl : typedText;
  latestQuery = initialText;
  openPanel({ kind: "commandBar", mode: mode, initialText: initialText });
}

/**
 * Help › Keyboard Shortcuts (⌘/): the app menu's shortcuts on one sheet.
 */
export function openShortcutSheet(): void {
  openPanel({ kind: "shortcuts", groups: collectShortcutGroups() });
}

export function openLibrary(section: LibrarySection = "archive"): void {
  openPanel({ kind: "library", section: section });
  // The rule form's app list: read in the background, then the Library draws again with it.
  refreshRunningApps(() => refreshOpenPanel());
}

/**
 * Opens Library › Passwords on a profile, or (null) on the focused window's active Space's profile.
 */
export function openPasswords(profileId: ProfileId | null): void {
  choosePasswordsProfile(getState(), profileId);
  openLibrary("passwords");
}

/**
 * Opens the theme editor for a Space, next to the sidebar so the change shows while you edit.
 */
export function openThemeEditor(spaceId: string): void {
  const state = getState();
  const space = state.spaces.find((candidate) => candidate.id === spaceId);
  if (space === undefined) {
    return;
  }
  const presets = THEME_PRESETS.map((preset) => ({ label: preset.label, colors: preset.colors, appearance: preset.appearance }));
  const sidebarWidth = getLayoutOptions().sidebarWidth ?? SIDEBAR_WIDTH_PX;
  openPanel({ kind: "theme", spaceId: space.id, spaceName: space.name, spaceIcon: space.icon, theme: space.theme, sidebarWidth: sidebarWidth, presets: presets });
}

/**
 * Opens the icon picker for a Space, pointing at its button in the sidebar.
 */
export function openSpaceIconPicker(spaceId: string, anchor: OverlayRect): void {
  const space = getState().spaces.find((candidate) => candidate.id === spaceId);
  if (space === undefined) {
    return;
  }
  openPanel({ kind: "spaceIcon", spaceId: space.id, icon: space.icon, anchor: anchor });
}

/**
 * Shows Arc's tooltip for a tab row where the sidebar placed it, unless another panel or a Peek is open (the Peek's
 * toolbar row and buttons are drawn in the overlay too, without a panel of ours: a tooltip would take their place,
 * found 2026-10-28). It does not take the keyboard.
 */
export function showTabTooltip(title: string, showsRenameHint: boolean, memoryText: string, frame: OverlayRect): void {
  const isOtherPanelOpen = shownPanel !== null && shownPanel.kind !== "tabTooltip";
  if (isOtherPanelOpen || isPeekOpen() || isPeekClosing()) {
    return;
  }
  openPanel({ kind: "tabTooltip", frame: frame, title: title, showsRenameHint: showsRenameHint, memoryText: memoryText });
}

/** Vertical padding inside the folder list, around its rows (overlay.css .folder-list-rows). */
const FOLDER_LIST_PADDING_PX = 8;

/** The panel's 1 px border at the top and the bottom (.panel in overlay.css), which the rows' area does not get. */
const FOLDER_LIST_BORDER_PX = 2;

/** The folder whose list shows, and the close that waits while the pointer is away from its row and the list. */
let folderListFolderId: string | null = null;
let folderListCloseTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Cancels a close that waits (the pointer came back, or the list closed already).
 */
function stopWatchingFolderListPointer(): void {
  if (folderListCloseTimer !== null) {
    clearTimeout(folderListCloseTimer);
    folderListCloseTimer = null;
  }
}

/**
 * Where the pointer is while a folder list shows: on the folder's row or the list (the sidebar and the overlay each
 * report their part), or away from both, which closes the list after FOLDER_LIST_CLOSE_DELAY_MS unless it comes back.
 */
export function setFolderListPointer(isInside: boolean): void {
  if (shownPanel?.kind !== "folderList") {
    return;
  }
  stopWatchingFolderListPointer();
  if (!isInside) {
    folderListCloseTimer = setTimeout(hideFolderList, FOLDER_LIST_CLOSE_DELAY_MS);
  }
}

/**
 * Shows Arc's list of a closed folder's tabs beside the sidebar, centered on the folder's row (anchor, window
 * coordinates), unless another panel or a Peek is open (like the tab tooltip) or the folder holds no tabs. It takes the
 * keyboard for its search field.
 * Asked again for the list that shows, it only notes that the pointer is back on the row.
 */
export function showFolderList(folderId: string, anchor: OverlayRect): void {
  if (shownPanel?.kind === "folderList" && folderListFolderId === folderId) {
    setFolderListPointer(true);
    return;
  }
  const isOtherPanelOpen = shownPanel !== null && shownPanel.kind !== "tabTooltip" && shownPanel.kind !== "folderList";
  const window = getWindow();
  const state = getState();
  const folder = state.items[folderId];
  if (isOtherPanelOpen || isPeekOpen() || isPeekClosing() || window === null || folder === undefined || folder.kind !== "folder") {
    return;
  }
  const entries = buildFolderList(state, folderId);
  if (entries.length === 0) {
    return;
  }
  const contentHeight = window.getContentSize()[1] ?? 0;
  // Without the border the rows were 2 px short and the list scrolled even when everything fit.
  const listHeight = FOLDER_LIST_SEARCH_HEIGHT_PX + entries.length * FOLDER_LIST_ROW_HEIGHT_PX + FOLDER_LIST_PADDING_PX + FOLDER_LIST_BORDER_PX;
  const height = Math.min(listHeight, FOLDER_LIST_MAX_HEIGHT_PX, contentHeight - 2 * FOLDER_LIST_EDGE_PX);
  const centeredTop = anchor.y + anchor.height / 2 - height / 2;
  const top = Math.max(FOLDER_LIST_EDGE_PX, Math.min(centeredTop, contentHeight - FOLDER_LIST_EDGE_PX - height));
  const frame = { x: Math.round(anchor.x + anchor.width + FOLDER_LIST_GAP_PX), y: Math.round(top), width: FOLDER_LIST_WIDTH_PX, height: Math.round(height) };
  openPanel({ kind: "folderList", frame: frame, folderTitle: folder.title, entries: entries });
  folderListFolderId = folderId;
}

/**
 * Hides the folder list (nothing else).
 */
export function hideFolderList(): void {
  if (shownPanel?.kind === "folderList") {
    closeOverlay();
  }
}

/**
 * A press in the sidebar while a tooltip or a folder list shows: the panel fades away but its view stays until the
 * press ends or a drag has started (hideTabTooltip / hideFolderList then). Taking a view out of the window in the
 * middle of a press is the likeliest reason a real tab drag never started for the user (not confirmed: tests cannot
 * make a real drag).
 */
export function fadeHoverPanel(): void {
  if (shownPanel?.kind === "tabTooltip" || shownPanel?.kind === "folderList") {
    sendToOverlay(OVERLAY_CHANNELS.closing);
  }
}

/**
 * Hides the tab tooltip (nothing else).
 */
export function hideTabTooltip(): void {
  if (shownPanel?.kind === "tabTooltip") {
    closeOverlay();
  }
}

/** Most tabs the recent-tab switcher shows. Our choice: a row that fits a laptop screen. */
const SWITCHER_TABS_LIMIT = 8;

/** How long we listen for ⌃ being let go on the page before the switcher's own page takes over. Our choice. */
const CONTROL_RELEASE_WATCH_MS = 3000;

/**
 * Notices ⌃ being let go while the page still has the keyboard (in the moment before the switcher's page gets it),
 * so a quick ⌃Tab tap still switches.
 */
function watchControlRelease(contents: WebContents | null): void {
  if (contents === null) {
    return;
  }
  const listener = (_event: Electron.Event, input: Electron.Input): void => {
    if (input.type !== "keyUp" || input.key !== "Control") {
      return;
    }
    contents.off("before-input-event", listener);
    if (shownPanel?.kind === "switcher") {
      sendToOverlay(OVERLAY_CHANNELS.switcherCommit);
    }
  };
  contents.on("before-input-event", listener);
  setTimeout(() => {
    if (!contents.isDestroyed()) {
      contents.off("before-input-event", listener);
    }
  }, CONTROL_RELEASE_WATCH_MS);
}

/**
 * ⌃Tab: the recent-tab switcher, most recently used first. While it is open, each ⌃Tab moves one card on; letting go
 * of ⌃ switches to the highlighted tab (the switcher's page and watchControlRelease() notice that).
 */
export function openTabSwitcher(step: number): void {
  if (shownPanel?.kind === "switcher") {
    sendToOverlay(OVERLAY_CHANNELS.switcherStep, step);
    return;
  }
  const state = getState();
  const selectedTabId = getSelectedTabId(state);
  const recentIds = getRecentTabIds().filter((tabId) => tabId !== selectedTabId);
  const orderedIds = selectedTabId === null ? recentIds : [selectedTabId, ...recentIds];
  const tabs: SwitcherTab[] = [];
  for (const tabId of orderedIds) {
    const tab = findTab(state, tabId);
    if (tab === undefined || tabs.length >= SWITCHER_TABS_LIMIT) {
      continue;
    }
    tabs.push({ tabId: tab.id, title: tab.customTitle ?? tab.title, url: tab.url, faviconUrl: tab.faviconUrl, snapshotUrl: getSnapshot(tab.id) });
  }
  if (tabs.length < 2) {
    return;
  }
  watchControlRelease(getFocusedContents());
  openPanel({ kind: "switcher", tabs: tabs, index: step > 0 ? 1 : tabs.length - 1 });
}

export function openSiteControls(): void {
  if (buildSiteInfo(getState()) !== null) {
    openPanel({ kind: "siteControls" });
  }
}

export function openFind(): void {
  if (getFocusedContents() !== null) {
    openPanel({ kind: "find" });
  }
}

/**
 * ⌘G / ⇧⌘G: the next or previous match, opening the Find bar if needed.
 */
export function findNextMatch(forward: boolean): void {
  if (shownPanel?.kind !== "find" || lastFindText === "") {
    openFind();
    return;
  }
  handleFind(lastFindText, forward, false);
}

/**
 * Closes whatever panel is open and gives the keyboard back to the page. When another main window is taking the
 * focus, `returnsKeyboard` is false: focusing this window's page would pull the focus back.
 */
export function closeOverlay(returnsKeyboard: boolean = true): void {
  // A shortcut being recorded stops with the Library (the menu's keys come back).
  cancelShortcutRecording();
  const window = getWindow();
  if (window === null) {
    return;
  }
  // The overlay under a Peek belongs to the Peek, also while it shrinks away: closing it (a click outside, Escape)
  // dismisses the Peek.
  if (isPeekOpen() || isPeekClosing()) {
    closePeek();
    return;
  }
  if (shownPanel?.kind === "find") {
    getFocusedContents()?.stopFindInPage("keepSelection");
  }
  const closedPanel = shownPanel;
  shownPanel = null;
  setNewTabPending(false);
  setLibraryWindow(null);
  stopWatchingFolderListPointer();
  // A tooltip goes at once: the pointer is on its way somewhere and must not click into the fading box.
  hideOverlay(closedPanel?.kind === "tabTooltip");
  if (closedPanel !== null) {
    notifyPanelEnded(closedPanel, "closed");
  }
  // A tooltip never had the keyboard, so there is nothing to give back.
  if (closedPanel?.kind === "tabTooltip" || !returnsKeyboard) {
    return;
  }
  // Give the keyboard back to the page, or to the sidebar when no page is open.
  const pageContents = getFocusedContents();
  if (pageContents !== null) {
    pageContents.focus();
  } else {
    window.webContents.focus();
  }
}

/**
 * Keeps an open panel in place after the window was resized.
 */
export function relayoutOverlay(): void {
  if (shownPanel === null) {
    return;
  }
  const bounds = computeOverlayBounds(shownPanel);
  if (bounds !== null) {
    setOverlayBounds(bounds);
  }
}

/**
 * Sends fresh Library data after the state or the downloads changed, when the Library is open.
 */
export function refreshOpenPanel(): void {
  if (shownPanel?.kind === "library") {
    sendToOverlay(OVERLAY_CHANNELS.libraryUpdate, buildLibraryData(getState()));
  }
  // The Control Center shows settings that actions change (a Boost turned off, a permission forgotten).
  if (shownPanel?.kind === "siteControls" && buildSiteInfo(getState()) !== null) {
    openPanel({ kind: "siteControls" });
  }
}

/**
 * Turns results into the lines the overlay draws, and remembers them by id.
 */
function toLines(results: CommandBarResult[]): CommandBarLine[] {
  lastResults = new Map(results.map((result) => [result.id, result]));
  return results.map((result) => ({
    id: result.id,
    kind: result.kind,
    title: result.title,
    subtitle: result.subtitle,
    url: result.url,
    faviconUrl: result.faviconUrl,
  }));
}

/**
 * Ranks the Command Bar results for a query. A split-view pane can only hold a page, so actions and answers are left
 * out there.
 */
function rankForQuery(query: string, mode: CommandBarMode, suggestions: string[]): CommandBarResult[] {
  const state = getState();
  if (mode === "tabs") {
    return rankTabSearchResults({ query: query, state: state, tabIdsInOtherWindows: listTabsOnScreenElsewhere() });
  }
  const selectedTabId = getSelectedTabId(state);
  const selectedTab = selectedTabId === null ? undefined : findTab(state, selectedTabId);
  const actions = mode === "splitWith" || actionRegistry === null ? [] : actionRegistry.list();
  const results = rankCommandBarResults(
    {
      query: query,
      state: state,
      history: getHistory(),
      suggestions: suggestions,
      actions: actions,
      currentUrl: selectedTab === undefined ? null : selectedTab.url,
      recentTabIds: getRecentTabIds(),
    },
    Date.now(),
  );
  if (mode !== "splitWith") {
    return results;
  }
  return results.filter((result) => result.tabId !== selectedTabId && result.kind !== "answer");
}

/**
 * The tabs on screen in a main window other than the focused one (a page is in one window at a time).
 */
function listTabsOnScreenElsewhere(): ItemId[] {
  const focusedWindowId = getState().focusedWindowId;
  const tabIds: ItemId[] = [];
  for (const entry of listMainWindows()) {
    if (entry.windowId !== focusedWindowId) {
      tabIds.push(...getShownTabIdsInWindow(entry.windowId));
    }
  }
  return tabIds;
}

/**
 * Asks DuckDuckGo for search suggestions. Resolves to an empty list on any failure or after the timeout.
 */
async function fetchSuggestions(query: string): Promise<string[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SUGGESTION_TIMEOUT_MS);
  try {
    // Typed text only goes to the engine the user chose.
    const suggestState = getState();
    const searchEngine = findSpaceSearchEngine(suggestState, suggestState.activeSpaceId);
    const response = await net.fetch(buildSuggestUrl(searchEngine, query), { signal: controller.signal });
    const body: unknown = await response.json();
    // The answer is ["query", ["suggestion 1", "suggestion 2", …]].
    const suggestionList = Array.isArray(body) ? body[1] : null;
    if (!Array.isArray(suggestionList)) {
      return [];
    }
    const textSuggestions = suggestionList.filter((value): value is string => typeof value === "string");
    return textSuggestions.filter((suggestion) => suggestion.toLowerCase() !== query.toLowerCase()).slice(0, SUGGESTIONS_LIMIT);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Answers a query at once with local results, then sends again with search suggestions when they arrive.
 */
function handleQuery(query: string, mode: CommandBarMode): CommandBarLine[] {
  latestQuery = query;
  const lines = toLines(rankForQuery(query, mode, []));
  // A keyword search ("yt cats") goes to its own page: the default engine's suggestions would not fit it.
  const isKeywordSearch = matchSearchKeyword(query, getState().searchKeywords ?? []) !== null;
  // A sum or a conversion is answered here: its text need not go to the search engine.
  const hasAnswer = lines.some((line) => line.kind === "answer");
  const wantsSuggestions = mode !== "tabs" && query.trim() !== "" && !looksLikeWebAddress(query.trim()) && !isKeywordSearch && !hasAnswer;
  if (wantsSuggestions) {
    fetchSuggestions(query.trim()).then((suggestions) => {
      if (suggestions.length === 0 || latestQuery !== query || shownPanel?.kind !== "commandBar") {
        return;
      }
      sendToOverlay(OVERLAY_CHANNELS.results, query, toLines(rankForQuery(query, mode, suggestions)));
    });
  }
  return lines;
}

/**
 * Opens an address the way the Command Bar's mode asks: in the current tab (⌘L), next to it (split), or new (⌘T).
 */
function openAddress(url: string, mode: CommandBarMode): void {
  const state = getState();
  const selectedTabId = getSelectedTabId(state);
  if (mode === "editUrl" && selectedTabId !== null) {
    loadUrlInTab(selectedTabId, url);
    return;
  }
  if (mode === "splitWith" && selectedTabId !== null) {
    const now = Date.now();
    applyChange((currentState) => {
      const withNewTab = openTab(currentState, url, now, { select: false });
      const newTabId = getActiveSpace(withNewTab).todayIds[0] as ItemId;
      return splitTabs(withNewTab, selectedTabId, newTabId, now);
    });
    return;
  }
  openOrSwitchToTab(url);
}

/**
 * Carries out the chosen line, or what was typed when no line was chosen.
 */
function handleChoose(resultId: string | null, typedText: string, mode: CommandBarMode): void {
  const result = resultId === null ? undefined : lastResults.get(resultId);
  closeOverlay();
  if (result === undefined) {
    const text = typedText.trim();
    // Tab search only switches to tabs: Return with no tab matching opens nothing.
    if (text !== "" && mode !== "tabs") {
      const state = getState();
      const searchEngine = findSpaceSearchEngine(state, state.activeSpaceId);
      openAddress(normalizeTypedInput(text, searchEngine, state.searchKeywords), mode);
    }
    return;
  }
  if (result.kind === "tab" && result.tabId !== null) {
    const tabId = result.tabId;
    const selectedTabId = getSelectedTabId(getState());
    if (mode === "splitWith" && selectedTabId !== null) {
      applyChange((state) => splitTabs(state, selectedTabId, tabId, Date.now()));
      return;
    }
    // A page is on screen in one window at a time: a tab another window shows is reached by going to that window.
    const windowShowingTab = findWindowShowingTab(tabId);
    if (windowShowingTab !== null && windowShowingTab !== getState().focusedWindowId) {
      focusMainWindow(windowShowingTab);
      return;
    }
    applyChange((state) => selectTab(state, tabId, Date.now()));
    return;
  }
  if (result.kind === "action" && result.actionId !== null && actionRegistry !== null) {
    actionRegistry.run(result.actionId);
    return;
  }
  // A tab you closed comes back where it was; in ⌘L or a split pane its page opens there instead.
  if (result.kind === "closed" && result.tabId !== null && mode === "newTab") {
    const archivedTabId = result.tabId;
    applyChange((state) => restoreArchivedTab(state, archivedTabId, Date.now()));
    return;
  }
  if (result.kind === "answer" && result.copyText !== undefined) {
    clipboard.writeText(result.copyText);
    showToast(`Copied ${result.copyText}`).catch(() => undefined);
    return;
  }
  if (result.url !== null) {
    openAddress(result.url, mode);
  }
}

/**
 * Takes a picture of the visible page (or a part of it), copies it and keeps it in the Library's Media, like Arc's
 * screenshot and capture.
 */
async function capturePage(contents: WebContents, region?: Rectangle): Promise<void> {
  const source = await describeCaptureSource(contents, region);
  const image = await contents.capturePage(region);
  await copyPngToClipboard(image.toPNG());
  saveCapture(image, contents.getTitle(), contents.getURL(), Date.now(), source);
  refreshOpenPanel();
}

/**
 * Runs a site-controls button, then redraws the panel with fresh values (or closes it for one-shot commands).
 */
function handleSiteCommand(command: SiteCommand): void {
  const site = buildSiteInfo(getState());
  if (site === null) {
    return;
  }
  const contents = getTabContents(site.tabId);
  if (command === "copyLink") {
    clipboard.writeText(site.url);
    closeOverlay();
    showToast("Copied link").catch(() => undefined);
    return;
  }
  if (command === "share") {
    closeOverlay();
    // macOS's own share menu (Messages, Mail, AirDrop, Notes, …) at the pointer, like Arc's Share button.
    new ShareMenu({ urls: [site.url] }).popup();
    return;
  }
  if (command === "addExtension") {
    closeOverlay();
    openLinkInNewTab(CHROME_WEB_STORE_URL, "foreground");
    return;
  }
  if (command === "capture") {
    const pageBounds = getTabViews().get(site.tabId)?.getBounds();
    if (pageBounds !== undefined && contents !== null) {
      openPanel({ kind: "capture", frame: pageBounds });
    }
    return;
  }
  if (command === "zap" && site.site !== null && contents !== null) {
    startZapping(site.site, site.tabId);
    return;
  }
  if (command === "toggleMute") {
    setMuted(site.tabId, !site.isMuted);
  }
  if (contents === null) {
    openPanel({ kind: "siteControls" });
    return;
  }
  if (command === "screenshot") {
    closeOverlay();
    capturePage(contents).catch((error) => console.error("Screenshot failed:", error));
    return;
  }
  if (command === "devTools") {
    closeOverlay();
    toggleDevTools(contents);
    return;
  }
  if (command === "zoomIn" || command === "zoomOut" || command === "zoomReset") {
    const direction = command === "zoomIn" ? "in" : command === "zoomOut" ? "out" : "reset";
    zoomPage(contents, direction);
  }
  if (command === "reload") {
    contents.reload();
  }
  if (command === "clearSiteData") {
    const origin = new URL(site.url).origin;
    contents.session.clearStorageData({ origin: origin }).then(() => contents.reload());
  }
  openPanel({ kind: "siteControls" });
}

/**
 * Runs a site-controls command without the panel (the Command Bar's "Zap Elements").
 */
export function runSiteCommand(command: SiteCommand): void {
  handleSiteCommand(command);
}

/**
 * Searches the page for the Find bar, and reports "match n of m" back to it.
 * A new search must start a new find session: Electron's option for that is called `findNext` and must be true for
 * the first request and false for "next / previous match" (the name suggests the opposite; see FindInPageOptions).
 */
function handleFind(text: string, forward: boolean, isNewSearch: boolean): void {
  const contents = getFocusedContents();
  if (contents === null) {
    return;
  }
  lastFindText = text;
  if (text === "") {
    contents.stopFindInPage("clearSelection");
    sendToOverlay(OVERLAY_CHANNELS.findProgress, { activeMatch: 0, matches: 0 });
    return;
  }
  if (!findListeners.has(contents)) {
    contents.on("found-in-page", (_event, result) => {
      sendToOverlay(OVERLAY_CHANNELS.findProgress, { activeMatch: result.activeMatchOrdinal, matches: result.matches });
    });
    findListeners.add(contents);
  }
  contents.findInPage(text, { forward: forward, findNext: isNewSearch });
}

/**
 * True when an IPC message comes from the overlay page (and not from a web page or another view).
 */
function isFromOverlay(event: IpcMainInvokeEvent): boolean {
  return event.sender === getOverlayContents();
}

function isMode(value: unknown): value is CommandBarMode {
  return value === "newTab" || value === "editUrl" || value === "splitWith" || value === "tabs";
}

const SITE_COMMANDS: SiteCommand[] = [
  "copyLink",
  "share",
  "screenshot",
  "capture",
  "toggleMute",
  "devTools",
  "zoomIn",
  "zoomOut",
  "zoomReset",
  "clearSiteData",
  "reload",
  "zap",
  "addExtension",
];

/** What the Library's Media buttons may ask for. */
const MEDIA_COMMANDS: CaptureCommand[] = ["copy", "reveal", "save", "delete"];

/** Pictures the Library's Media lists (their thumbnails travel with the message). Our choice. */
const LIBRARY_MEDIA_LIMIT = 120;

/** Where the Control Center's "+" tile goes to find extensions. */
const CHROME_WEB_STORE_URL = "https://chromewebstore.google.com/";

/** A capture smaller than this (either side, in points) counts as a click, not a selection. */
const MIN_CAPTURE_SIZE_PX = 4;

/**
 * True for a rectangle of finite numbers with a positive size.
 */
function isOverlayRect(value: unknown): value is OverlayRect {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const rect = value as Record<string, unknown>;
  const numbers = [rect.x, rect.y, rect.width, rect.height];
  return numbers.every((number) => typeof number === "number" && Number.isFinite(number)) && (rect.width as number) >= 0 && (rect.height as number) >= 0;
}

/**
 * Rounds a rectangle to whole points (menus and captures want integers).
 */
function roundRect(rect: OverlayRect): Rectangle {
  return { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) };
}

/**
 * Capture: the user dragged out a part of the page. Copies it and saves it like a screenshot.
 */
function handleCaptureRegion(region: OverlayRect | null): void {
  const panel = shownPanel;
  closeOverlay();
  const site = buildSiteInfo(getState());
  const contents = site === null ? null : getTabContents(site.tabId);
  if (region === null || panel?.kind !== "capture" || site === null || contents === null) {
    return;
  }
  // The region is in window points; the page starts at the frame's corner.
  const left = Math.max(region.x - panel.frame.x, 0);
  const top = Math.max(region.y - panel.frame.y, 0);
  const right = Math.min(region.x + region.width - panel.frame.x, panel.frame.width);
  const bottom = Math.min(region.y + region.height - panel.frame.y, panel.frame.height);
  if (right - left < MIN_CAPTURE_SIZE_PX || bottom - top < MIN_CAPTURE_SIZE_PX) {
    return;
  }
  const pageRegion = roundRect({ x: left, y: top, width: right - left, height: bottom - top });
  capturePage(contents, pageRegion).catch((error) => console.error("Capture failed:", error));
}

/**
 * Translates the selected page (pageCommands.ts), closing the Control Center first.
 */
function handleTranslate(): void {
  closeOverlay();
  const contents = getFocusedContents();
  if (contents !== null) {
    translatePage(contents);
  }
}

/**
 * The Control Center's "…" button: the less used page commands, as a native menu under the button.
 */
function showSiteMenu(anchor: OverlayRect): void {
  const window = getWindow();
  const site = buildSiteInfo(getState());
  if (window === null || site === null) {
    return;
  }
  const template: MenuItemConstructorOptions[] = [
    { label: "Copy Link", click: () => handleSiteCommand("copyLink") },
    { label: "Reload", enabled: site.isLoaded, click: () => handleSiteCommand("reload") },
    { label: "Clear Site Data and Reload", enabled: site.isLoaded, click: () => handleSiteCommand("clearSiteData") },
    { type: "separator" },
    { label: "Zoom In", enabled: site.isLoaded, click: () => handleSiteCommand("zoomIn") },
    { label: "Zoom Out", enabled: site.isLoaded, click: () => handleSiteCommand("zoomOut") },
    { label: `Actual Size (now ${site.zoomPercent}%)`, enabled: site.isLoaded && site.zoomPercent !== 100, click: () => handleSiteCommand("zoomReset") },
    { type: "separator" },
    { label: "Zap Elements", enabled: site.isLoaded && site.site !== null, click: () => handleSiteCommand("zap") },
    { label: "Edit Boost…", enabled: site.site !== null, click: () => openBoostEditor() },
    { type: "separator" },
    { label: "Translate Page (Google Translate)", enabled: site.isLoaded, click: () => handleTranslate() },
    { type: "separator" },
    { label: "Developer Tools", enabled: site.isLoaded, click: () => handleSiteCommand("devTools") },
  ];
  const position = roundRect(anchor);
  Menu.buildFromTemplate(addMenuIcons(template)).popup({ window: window, x: position.x, y: position.y + position.height });
}

/** Longest text accepted from the overlay. */
const MAX_TEXT_LENGTH = 8192;

function isShortText(value: unknown): value is string {
  return typeof value === "string" && value.length <= MAX_TEXT_LENGTH;
}

/**
 * Registers the overlay page's IPC handlers. Every handler ignores messages from anyone but the overlay.
 */
/**
 * While the Library shows the Task Manager, its numbers are measured again every TASK_MANAGER_REFRESH_MS.
 */
function refreshTaskManager(): void {
  if (shownPanel?.kind === "library" && getLibrarySection() === "tasks") {
    sendToOverlay(OVERLAY_CHANNELS.libraryUpdate, buildLibraryData(getState()));
  }
}

/** A password or username typed into the Library's edit form: any text up to the vault's limit. */
function isLoginField(value: unknown): value is string {
  return typeof value === "string" && value.length <= MAX_LOGIN_FIELD_LENGTH;
}

export function registerOverlayIpc(): void {
  setInterval(refreshTaskManager, TASK_MANAGER_REFRESH_MS);
  onVaultChanged(() => refreshOpenPanel());
  // The secrets of Library › Passwords: only our overlay page may ask, and passwordsLibrary.ts asks for Touch ID first.
  ipcMain.handle(OVERLAY_CHANNELS.revealPassword, (event, profileId: unknown, loginId: unknown) => {
    if (!isFromOverlay(event) || !isShortText(profileId) || !isShortText(loginId)) {
      return null;
    }
    return revealPassword(getState(), profileId, loginId);
  });
  ipcMain.handle(OVERLAY_CHANNELS.copyPassword, (event, profileId: unknown, loginId: unknown) => {
    if (!isFromOverlay(event) || !isShortText(profileId) || !isShortText(loginId)) {
      return false;
    }
    return copyPassword(getState(), profileId, loginId);
  });
  ipcMain.handle(OVERLAY_CHANNELS.copyUsername, (event, profileId: unknown, loginId: unknown) => {
    if (!isFromOverlay(event) || !isShortText(profileId) || !isShortText(loginId)) {
      return false;
    }
    return copyUsername(getState(), profileId, loginId);
  });
  ipcMain.handle(OVERLAY_CHANNELS.editLogin, (event, profileId: unknown, loginId: unknown, username: unknown, password: unknown) => {
    if (!isFromOverlay(event) || !isShortText(profileId) || !isShortText(loginId) || !isLoginField(username) || !isLoginField(password)) {
      return false;
    }
    return saveEditedLogin(getState(), profileId, loginId, username, password);
  });
  ipcMain.handle(OVERLAY_CHANNELS.query, (event, text: unknown, mode: unknown) => {
    if (!isFromOverlay(event) || !isShortText(text) || !isMode(mode)) {
      return [];
    }
    return handleQuery(text, mode);
  });
  ipcMain.handle(OVERLAY_CHANNELS.choose, (event, resultId: unknown, typedText: unknown, mode: unknown) => {
    const resultIdOk = resultId === null || isShortText(resultId);
    if (!isFromOverlay(event) || !resultIdOk || !isShortText(typedText) || !isMode(mode)) {
      return;
    }
    handleChoose(resultId as string | null, typedText, mode);
  });
  ipcMain.handle(OVERLAY_CHANNELS.close, (event) => {
    if (isFromOverlay(event)) {
      closeOverlay();
    }
  });
  ipcMain.handle(OVERLAY_CHANNELS.siteCommand, (event, command: unknown) => {
    if (isFromOverlay(event) && SITE_COMMANDS.includes(command as SiteCommand)) {
      handleSiteCommand(command as SiteCommand);
    }
  });
  ipcMain.handle(OVERLAY_CHANNELS.find, (event, text: unknown, forward: unknown, isNewSearch: unknown) => {
    if (isFromOverlay(event) && isShortText(text) && typeof forward === "boolean" && typeof isNewSearch === "boolean") {
      handleFind(text, forward, isNewSearch);
    }
  });
  ipcMain.handle(OVERLAY_CHANNELS.searchHistory, (event, query: unknown) => {
    if (!isFromOverlay(event) || !isShortText(query)) {
      return [];
    }
    return searchHistory(getHistory(), query, LIBRARY_HISTORY_LIMIT).map((entry) => ({ url: entry.url, title: entry.title, lastVisitAt: entry.lastVisitAt }));
  });
  ipcMain.handle(OVERLAY_CHANNELS.clearHistory, (event) => {
    if (isFromOverlay(event)) {
      clearHistory();
      refreshOpenPanel();
    }
  });
  ipcMain.handle(OVERLAY_CHANNELS.showDownload, (event, downloadId: unknown) => {
    if (isFromOverlay(event) && isShortText(downloadId)) {
      showDownloadInFolder(downloadId);
    }
  });
  ipcMain.handle(OVERLAY_CHANNELS.mediaCommand, async (event, mediaId: unknown, command: unknown) => {
    if (!isFromOverlay(event) || !isShortText(mediaId) || !MEDIA_COMMANDS.includes(command as CaptureCommand)) {
      return false;
    }
    const isDone = await runCaptureCommand(mediaId, command as CaptureCommand, app.getPath("downloads"));
    if (isDone && command === "delete") {
      refreshOpenPanel();
    }
    return isDone;
  });
  ipcMain.handle(OVERLAY_CHANNELS.chooseTab, (event, tabId: unknown) => {
    if (!isFromOverlay(event) || !isShortText(tabId) || findTab(getState(), tabId) === undefined) {
      return;
    }
    closeOverlay();
    applyChange((state) => selectTab(state, tabId, Date.now()));
  });
  ipcMain.handle(OVERLAY_CHANNELS.captureRegion, (event, region: unknown) => {
    if (isFromOverlay(event) && (region === null || isOverlayRect(region))) {
      handleCaptureRegion(region);
    }
  });
  ipcMain.handle(OVERLAY_CHANNELS.activateExtension, (event, extensionId: unknown, anchor: unknown) => {
    if (isFromOverlay(event) && isShortText(extensionId) && isOverlayRect(anchor)) {
      closeOverlay();
      activateExtensionOfActiveProfile(extensionId, roundRect(anchor));
    }
  });
  ipcMain.handle(OVERLAY_CHANNELS.showSiteMenu, (event, anchor: unknown) => {
    if (isFromOverlay(event) && isOverlayRect(anchor)) {
      showSiteMenu(anchor);
    }
  });
  ipcMain.handle(OVERLAY_CHANNELS.librarySection, (event, section: unknown) => {
    const isSection = typeof section === "string" && (LIBRARY_SECTIONS as readonly string[]).includes(section);
    if (!isFromOverlay(event) || !isSection || shownPanel?.kind !== "library") {
      return;
    }
    setLibrarySection(section as LibrarySection);
    // Leaving Library › Shortcuts stops a recording there.
    cancelShortcutRecording();
    relayoutOverlay();
    // Passwords reads its vault only while shown, so the page gets fresh data now that it is.
    refreshOpenPanel();
  });
  ipcMain.handle(OVERLAY_CHANNELS.peekCommand, (event, command: unknown, peekNumber: unknown) => {
    if (!isFromOverlay(event)) {
      return;
    }
    if (command === "openAsTab") {
      openPeekAsTab();
    }
    if (command === "split") {
      openPeekInSplit();
    }
    if (command === "close") {
      closePeek();
    }
    if (command === "back" || command === "forward" || command === "reload") {
      navigatePeek(command);
    }
    const isPeekNumber = typeof peekNumber === "number" && Number.isInteger(peekNumber);
    if (command === "grown" && isPeekNumber) {
      finishPeekGrow(peekNumber);
    }
    if (command === "closeReady" && isPeekNumber) {
      finishPeekCloseOf(peekNumber);
    }
  });
  ipcMain.handle(OVERLAY_CHANNELS.openUrl, (event, url: unknown) => {
    const isWebAddress = isShortText(url) && (url.startsWith("https://") || url.startsWith("http://"));
    if (isFromOverlay(event) && isWebAddress) {
      closeOverlay();
      openLinkInNewTab(url, "foreground");
    }
  });
}

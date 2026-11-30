/**
 * WHY this file exists:
 *   The sidebar page cannot touch Electron directly (that would be a security hole). It sends action objects on one
 *   channel; this file checks every field of each one and passes only well-formed actions to main.ts.
 *
 * Data source:
 *   Messages from sidebarPreload.ts on the channels in shared/ipcChannels.ts.
 *   Web pages in tabs have no preload script, so they cannot send these messages at all.
 *
 * Data flow:
 *   click in sidebar → preload sends "browser:dispatch" { type: "selectTab", tabId } → parseAction() → handlers.runAction()
 */
import { GITHUB_LIVE_LISTS } from "./gitHubLists";
import { FEED_PRESETS } from "./feedPresets";
import { checkCommandChain } from "./commandChains";
import { BUNDLE_ID_PATTERN } from "./linkSourceApps";
import { isValidAccelerator } from "./shortcutOverrides";
import { APP_ICON_VARIANTS } from "../shared/appIconDrawing";
import { BOOST_FONTS } from "../shared/boostFonts";
import { isNoteId } from "../shared/notes";
import { isCaptureSource, isEaselId } from "../shared/easels";
import type { CaptureSource } from "../shared/easels";
import { MAX_EASEL_LENGTH } from "./easelsStore";
import { MAX_NOTE_LENGTH } from "./notesStore";
import { MAX_HUE_SHIFT } from "./boosts";
import { MAX_LOGIN_FIELD_LENGTH } from "./passwords";
import { ipcMain } from "electron";
import type { WebContents } from "electron";
import type { BrowserAction } from "../shared/actions";
import { BROWSER_ACTION_TYPES } from "../shared/actions";
import { IPC_CHANNELS } from "../shared/ipcChannels";
import { ARCHIVE_THRESHOLD_OPTIONS, GLOBAL_SHORTCUT_CHOICES, ITEM_NOTE_MAX_LENGTH, READER_TEXT_SIZES, SPLIT_PANES_LIMIT, TAB_SLEEP_OPTIONS } from "../shared/settings";
import { isValidKeywordUrl, MAX_KEYWORD_NAME_LENGTH, SEARCH_KEYWORD_PATTERN } from "../shared/searchKeywords";
import { isSearchEngineId } from "../shared/searchEngines";
import type { BrowserState, GitHubLiveList, ReaderArticle, RuntimeState } from "../shared/types";

/** What main.ts must provide so the handlers have something to call. */
export interface IpcHandlers {
  /** True for our own pages (every main window's sidebar and the overlay). Messages from anything else are ignored. */
  isTrustedSender(sender: WebContents): boolean;
  /** The state as the sender's window shows it (each main window has its own Space and selection). */
  getState(sender: WebContents): BrowserState;
  getRuntimeState(sender: WebContents): RuntimeState;
  /** Runs an action; the sender tells which window it came from. */
  runAction(action: BrowserAction, sender: WebContents): void;
  readNote(noteId: string): string;
  saveNote(noteId: string, html: string, title: string): void;
  readEasel(easelId: string): string;
  readReaderArticle(tabId: string): ReaderArticle | null;
  saveEasel(easelId: string, json: string): void;
  listCaptures(): { id: string; title: string; url: string; thumbnailUrl: string | null; source: CaptureSource | null }[];
  readCapture(captureId: string): string | null;
  retakeCapture(source: CaptureSource): Promise<string | null>;
}

/** Longest text we accept from the sidebar (typed addresses, names). Longer input is refused. */
const MAX_TEXT_LENGTH = 8192;

/** Longest app name an app rule keeps. Our choice: app names are a few words. */
const MAX_APP_NAME_LENGTH = 200;

/** A field check: true when the field has the expected shape. */
type FieldCheck = (value: unknown) => boolean;

function isText(value: unknown): boolean {
  return typeof value === "string" && value.length <= MAX_TEXT_LENGTH;
}

function isWholeNumber(value: unknown): boolean {
  return typeof value === "number" && Number.isInteger(value) && Math.abs(value) < 1_000_000;
}

function isBoolean(value: unknown): boolean {
  return typeof value === "boolean";
}

/** A point of the screen: any finite number within a few screens of the origin. */
function isScreenCoordinate(value: unknown): boolean {
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) < 1_000_000;
}

/**
 * True when the value is one of the "Archive tabs after" choices (a number of milliseconds, or null for never).
 * Anything else is refused, so a bad message cannot set a 0 ms threshold and archive everything.
 */
function isAllowedArchiveAfter(value: unknown): boolean {
  return ARCHIVE_THRESHOLD_OPTIONS.some((option) => option.valueMs === value);
}

/** A search keyword's parts (shared/searchKeywords.ts; state.ts checks the whole entry again). */
function isSearchKeywordText(value: unknown): boolean {
  return typeof value === "string" && SEARCH_KEYWORD_PATTERN.test(value.trim().toLowerCase());
}

function isSearchKeywordName(value: unknown): boolean {
  return typeof value === "string" && value.trim() !== "" && value.length <= MAX_KEYWORD_NAME_LENGTH;
}

function isSearchKeywordUrl(value: unknown): boolean {
  return typeof value === "string" && isValidKeywordUrl(value.trim());
}

/**
 * A Space's archive timing: "default" (the setting), null (never) or one of the setting's choices.
 */
function isSpaceArchiveAfter(value: unknown): boolean {
  return value === "default" || isAllowedArchiveAfter(value);
}

/** A Space's search engine: a known engine, or "default" for the one in Settings. */
function isSpaceSearchEngine(value: unknown): boolean {
  return value === "default" || isSearchEngineId(value);
}

/** A Space's new-tab page: a web address (http or https), or null for the Command Bar. */
function isNewTabUrl(value: unknown): boolean {
  return value === null || (isText(value) && /^https?:\/\//i.test(value as string) && URL.canParse(value as string));
}

function isAllowedTabSleepAfter(value: unknown): boolean {
  return TAB_SLEEP_OPTIONS.some((option) => option.valueMs === value);
}

function isOrientation(value: unknown): boolean {
  return value === "horizontal" || value === "vertical" || value === "grid";
}

/**
 * A split view's pane sizes: a few fractions (shared/splitLayout.ts; split.ts checks they fit the split view).
 */
function isPaneSizes(value: unknown): boolean {
  const isFraction = (size: unknown): boolean => typeof size === "number" && Number.isFinite(size) && size > 0 && size < 1;
  return Array.isArray(value) && value.length >= 2 && value.length <= SPLIT_PANES_LIMIT && value.every(isFraction);
}

function isNavigationCommand(value: unknown): boolean {
  return ["back", "forward", "reload", "stop", "hardReload", "emptyCacheAndReload"].includes(value as string);
}

function isDeveloperTool(value: unknown): boolean {
  return value === "console" || value === "network" || value === "inspect";
}

/**
 * An import source id from browserImportController.ts: "safari", "chromium:<browser>:<profile folder>" or
 * "firefox:<profile folder>" (Firefox names them "<salt>.<the name the user typed>", so any printable text). The id is
 * only compared with the profiles browserImportController.ts finds, never used as a path.
 */
const IMPORT_SOURCE_PATTERN = /^(safari|chromium:[a-z]+:(Default|Profile \d+)|firefox:[^\u0000-\u001f/]{1,255})$/;

function isImportSource(value: unknown): boolean {
  return typeof value === "string" && IMPORT_SOURCE_PATTERN.test(value);
}

function isHueShift(value: unknown): boolean {
  return isWholeNumber(value) && (value as number) >= 0 && (value as number) <= MAX_HUE_SHIFT;
}

/** A Boost font id, or "" for the site's own font. */
function isBoostFontId(value: unknown): boolean {
  return value === "" || BOOST_FONTS.some((font) => font.id === value);
}

function isAppIconVariant(value: unknown): boolean {
  return APP_ICON_VARIANTS.some((variant) => variant.id === value);
}

/** The GitHub lists a live folder can show (types.ts GitHubLiveList). */
function isGitHubLiveList(value: unknown): boolean {
  return GITHUB_LIVE_LISTS.includes(value as GitHubLiveList);
}

/** A whole command chain as the Library sends it: only what commandChains.ts would keep. */
function isCommandChain(value: unknown): boolean {
  return checkCommandChain(value) !== null;
}

/** One of the shortcuts from any app (GLOBAL_SHORTCUT_CHOICES), or null for off. */
function isGlobalShortcut(value: unknown): boolean {
  return value === null || GLOBAL_SHORTCUT_CHOICES.some((choice) => choice.accelerator === value);
}

function isGlobalShortcutTarget(value: unknown): boolean {
  return value === "commandBar" || value === "littleWindow";
}

/** A tab's or folder's note: text up to ITEM_NOTE_MAX_LENGTH (an empty note removes it). */
function isItemNote(value: unknown): boolean {
  return typeof value === "string" && value.length <= ITEM_NOTE_MAX_LENGTH;
}

/** A key's place on the keyboard, as the page reports it ("KeyT", "Digit1", "BracketLeft", "F5"). */
function isKeyCode(value: unknown): boolean {
  return typeof value === "string" && /^[A-Za-z0-9]{1,24}$/.test(value);
}

/** A command's keys from the editor: none (""), its default (null), or a valid accelerator. */
function isShortcutKeys(value: unknown): boolean {
  return value === null || value === "" || (typeof value === "string" && isValidAccelerator(value));
}

/** One of Reader view's text sizes. */
function isReaderTextSize(value: unknown): boolean {
  return READER_TEXT_SIZES.some((size) => size === value);
}

/** A ready-made feed folder's id (feedPresets.ts). */
function isFeedPreset(value: unknown): boolean {
  return typeof value === "string" && Object.hasOwn(FEED_PRESETS, value);
}

function isToolbarSiteCommand(value: unknown): boolean {
  return value === "copyLink" || value === "capture" || value === "screenshot";
}

/** A site key such as "github.com": letters, digits, dots and dashes only. */
const SITE_PATTERN = /^[a-z0-9.-]{1,253}$/;

function isSite(value: unknown): boolean {
  return typeof value === "string" && SITE_PATTERN.test(value);
}

function isOptionalSite(value: unknown): boolean {
  return value === undefined || isSite(value);
}

/** Boost CSS may be longer than other text; boosts.ts refuses anything above its own limit too. */
const MAX_BOOST_CSS_MESSAGE_LENGTH = 20000;

function isBoostCss(value: unknown): boolean {
  return typeof value === "string" && value.length <= MAX_BOOST_CSS_MESSAGE_LENGTH;
}

function isRoutingMatchType(value: unknown): boolean {
  return value === "contains" || value === "is";
}

/** An app's bundle id, as an app rule keeps it. */
function isBundleId(value: unknown): boolean {
  return typeof value === "string" && BUNDLE_ID_PATTERN.test(value);
}

/** An app's name for the Library: short text. */
function isAppName(value: unknown): boolean {
  return typeof value === "string" && value.trim() !== "" && value.length <= MAX_APP_NAME_LENGTH;
}

function isCommandBarMode(value: unknown): boolean {
  return value === "newTab" || value === "editUrl" || value === "tabs";
}

/** True for an object (not null, not an array). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * True for a list location such as { kind: "today", spaceId: "space-work" }.
 */
function isLocation(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  if (value.kind === "favorites" || value.kind === "pinned" || value.kind === "today") {
    return isText(value.spaceId);
  }
  if (value.kind === "folder") {
    return isText(value.folderId);
  }
  if (value.kind === "split") {
    return isText(value.splitId);
  }
  return false;
}

/** Most colors a theme may have, like Arc's gradient editor. */
const MAX_THEME_COLORS = 3;

/** A CSS hex color such as "#e9d8d4". Only this form is accepted, because the value ends up in CSS. */
const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

/**
 * True for a Space theme with one to three hex colors, a known appearance and a grain between 0 and 1.
 */
function isTheme(value: unknown): boolean {
  if (!isRecord(value) || !Array.isArray(value.colors)) {
    return false;
  }
  const colorCountOk = value.colors.length >= 1 && value.colors.length <= MAX_THEME_COLORS;
  const colorsOk = value.colors.every((color) => typeof color === "string" && HEX_COLOR_PATTERN.test(color));
  const appearanceOk = value.appearance === "light" || value.appearance === "dark" || value.appearance === "auto";
  const grainOk = typeof value.grain === "number" && value.grain >= 0 && value.grain <= 1;
  const intensityOk = value.intensity === undefined || (typeof value.intensity === "number" && value.intensity >= 0 && value.intensity <= 1);
  return colorCountOk && colorsOk && appearanceOk && grainOk && intensityOk;
}

/** Most picked tabs one menu acts on. Our choice: far more than fit in a sidebar. */
const MAX_PICKED_TABS = 500;

/**
 * Several picked tabs' ids (renderer/multiSelect.ts): two or more, at most MAX_PICKED_TABS.
 */
function isPickedTabList(value: unknown): boolean {
  return Array.isArray(value) && value.length >= 2 && value.length <= MAX_PICKED_TABS && value.every((tabId) => isText(tabId));
}

/**
 * True for a native-menu request such as { menu: "item", itemId: "tab-1" }.
 */
function isMenuRequest(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  if (value.menu === "item") {
    return isText(value.itemId);
  }
  if (value.menu === "tabs") {
    return isPickedTabList(value.tabIds);
  }
  if (value.menu === "space") {
    return isText(value.spaceId);
  }
  return value.menu === "plus" || value.menu === "sidebar" || value.menu === "split" || value.menu === "reload" || value.menu === "import";
}

/**
 * True for a rectangle in window coordinates (where a toolbar button sits).
 */
function isAnchor(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  return isWholeNumber(value.x) && isWholeNumber(value.y) && isWholeNumber(value.width) && isWholeNumber(value.height);
}

/** A Chrome extension id: 32 letters a–p. */
function isExtensionId(value: unknown): boolean {
  return typeof value === "string" && /^[a-p]{32}$/.test(value);
}

/** The permission kinds a site can be allowed or refused (types.ts SitePermissionKind). */
const SITE_PERMISSION_KINDS = ["camera", "microphone", "notifications", "location", "clipboard"];

/** The three answers to "Save password?" (actions.ts answerPasswordOffer). */
const PASSWORD_OFFER_ANSWERS = ["save", "never", "notNow"];

function isPasswordOfferAnswer(value: unknown): boolean {
  return typeof value === "string" && PASSWORD_OFFER_ANSWERS.includes(value);
}

/** The three answers to a site's HTTP sign-in card (actions.ts answerHttpSignIn). */
const HTTP_SIGN_IN_CHOICES = ["signIn", "useSaved", "cancel"];

function isHttpSignInChoice(value: unknown): boolean {
  return typeof value === "string" && HTTP_SIGN_IN_CHOICES.includes(value);
}

/** An HTTP sign-in card's id, as httpSignIn.ts makes them. */
function isHttpSignInRequestId(value: unknown): boolean {
  return typeof value === "string" && /^http-sign-in-\d{1,9}$/.test(value);
}

/** A certificate warning card's id, as certificateErrors.ts makes them. */
function isCertificateWarningRequestId(value: unknown): boolean {
  return typeof value === "string" && /^certificate-\d{1,9}$/.test(value);
}

/** A typed username or password: no longer than a saved login's field may be. */
function isLoginField(value: unknown): boolean {
  return typeof value === "string" && value.length <= MAX_LOGIN_FIELD_LENGTH;
}

function isSitePermissionKind(value: unknown): boolean {
  return typeof value === "string" && SITE_PERMISSION_KINDS.includes(value);
}

/** The fields each action type must carry, and how to check them. */
const ACTION_FIELDS: Record<BrowserAction["type"], Record<string, FieldCheck>> = {
  openTab: { typedText: isText },
  selectTab: { tabId: isText },
  closeTab: { tabId: isText },
  deleteItem: { itemId: isText },
  pinTab: { tabId: isText },
  unpinTab: { tabId: isText },
  addToFavorites: { tabId: isText },
  moveItem: { itemId: isText, target: isLocation, index: isWholeNumber },
  createFolder: { title: isText },
  renameItem: { itemId: isText, name: isText },
  toggleFolder: { folderId: isText },
  setPinnedSectionOpen: { spaceId: isText, isOpen: isBoolean },
  clearTodayTabs: {},
  restoreArchivedTab: { tabId: isText },
  duplicateTab: { tabId: isText },
  resetTab: { tabId: isText },
  setTabMuted: { tabId: isText, isMuted: isBoolean },
  splitTabs: { firstTabId: isText, secondTabId: isText },
  separateTabFromSplit: { tabId: isText },
  unsplit: { splitId: isText },
  closeSplit: { splitId: isText },
  setSplitOrientation: { splitId: isText, orientation: isOrientation },
  resizeSplit: { splitId: isText, sizes: isPaneSizes, isFinal: isBoolean },
  exportBoost: { site: isSite },
  importBoost: {},
  swapSplitPanes: { splitId: isText },
  equalizeSplit: { splitId: isText },
  switchSpace: { spaceId: isText },
  switchSpaceByOffset: { offset: isWholeNumber },
  createSpace: { name: isText, icon: isText, theme: isTheme },
  renameSpace: { spaceId: isText, name: isText },
  setSpaceIcon: { spaceId: isText, icon: isText },
  setSpaceTheme: { spaceId: isText, theme: isTheme },
  deleteSpace: { spaceId: isText },
  moveSpace: { spaceId: isText, index: isWholeNumber },
  moveItemToSpace: { itemId: isText, spaceId: isText },
  setArchiveAfter: { archiveAfterMs: isAllowedArchiveAfter },
  setTabSleepAfter: { tabSleepAfterMs: isAllowedTabSleepAfter },
  setSearchEngine: { engineId: isSearchEngineId },
  setSidebarVisible: { isVisible: isBoolean },
  setSidebarPeek: { isPeeking: isBoolean },
  setToolbarPeek: { isPeeking: isBoolean },
  toggleToolbar: {},
  toggleCompactMode: {},
  toggleFocusMode: {},
  toggleReaderView: {},
  setReaderTextSize: { size: isReaderTextSize },
  setGlobalShortcut: { accelerator: isGlobalShortcut, opens: isGlobalShortcutTarget },
  setSidebarWidth: { width: isWholeNumber, isFinal: isBoolean },
  setSpaceProfile: { spaceId: isText, profileId: isText },
  createProfileForSpace: { spaceId: isText },
  addRoutingRule: { matchType: isRoutingMatchType, value: isText, spaceId: isText },
  addAppRoutingRule: { bundleId: isBundleId, appName: isAppName, spaceId: isText },
  removeRoutingRule: { ruleId: isText },
  setBoostCss: { site: isSite, css: isBoostCss },
  setBoostStyle: { site: isSite, hueShift: isHueShift, isInverted: isBoolean, fontId: isBoostFontId },
  setBoostJavaScript: { site: isSite, javascript: isBoostCss, isOn: isBoolean },
  setBoostEnabled: { site: isSite, isEnabled: isBoolean },
  deleteBoost: { site: isSite },
  openBoostEditor: { site: isOptionalSite },
  toggleMediaPlayback: {},
  dismissMedia: {},
  openDownloadCard: { downloadId: isText },
  showDownloadInFolder: { downloadId: isText },
  dismissDownloadCard: {},
  navigate: { command: isNavigationCommand },
  openCommandBar: { mode: isCommandBarMode },
  openLibrary: {},
  openSiteControls: {},
  openThemeEditor: { spaceId: isText },
  openSpaceIconPicker: { spaceId: isText, anchor: isAnchor },
  showMenu: { request: isMenuRequest },
  setExtensionEnabled: { profileId: isText, extensionId: isText, isEnabled: isBoolean },
  removeExtension: { profileId: isText, extensionId: isText },
  loadUnpackedExtension: {},
  importFromArc: {},
  exportBackup: {},
  restoreBackup: {},
  installExtensionsFromBackup: {},
  showExtensionsMenu: { anchor: isAnchor },
  answerPermissionPrompt: { requestId: isText, isAllowed: isBoolean },
  answerPasswordOffer: { offerId: isText, answer: isPasswordOfferAnswer },
  answerCertificateWarning: { requestId: isCertificateWarningRequestId, isVisitAnyway: isBoolean },
  answerHttpSignIn: { requestId: isHttpSignInRequestId, choice: isHttpSignInChoice, username: isLoginField, password: isLoginField, shouldSave: isBoolean },
  removeSitePermission: { profileId: isText, origin: isText, kind: isSitePermissionKind },
  installWebStoreExtension: { extensionId: isExtensionId },
  checkExtensionUpdates: {},
  setDeveloperMode: { site: isSite, isOn: isBoolean },
  openDeveloperTool: { tool: isDeveloperTool },
  runSiteCommand: { command: isToolbarSiteCommand },
  importFromBrowser: { sourceId: isImportSource },
  setAdBlock: { isOn: isBoolean },
  setHttpsOnly: { isOn: isBoolean },
  setForgetSiteDataOnQuit: { profileId: isText, isOn: isBoolean },
  setItemNote: { itemId: isText, note: isItemNote },
  beginShortcutRecording: { path: isText },
  cancelShortcutRecording: {},
  recordShortcutKeys: { code: isKeyCode, meta: isBoolean, control: isBoolean, alt: isBoolean, shift: isBoolean },
  setShortcut: { path: isText, accelerator: isShortcutKeys },
  resetAllShortcuts: {},
  setAdBlockForSite: { site: isSite, isOn: isBoolean },
  setAppIcon: { variantId: isAppIconVariant },
  showTabTooltip: { title: isText, showsRenameHint: isBoolean, memoryText: isText, frame: isAnchor },
  hideTabTooltip: {},
  showFolderList: { folderId: isText, anchor: isAnchor },
  hideFolderList: {},
  folderListPointer: { isInside: isBoolean },
  fadeHoverPanel: {},
  setTidyTitles: { isOn: isBoolean },
  setShowFullUrls: { isOn: isBoolean },
  setSnapshots: { isOn: isBoolean },
  revealBackups: {},
  addSearchKeyword: { keyword: isSearchKeywordText, name: isSearchKeywordName, url: isSearchKeywordUrl },
  removeSearchKeyword: { keyword: isSearchKeywordText },
  createCommandChain: {},
  saveCommandChain: { chain: isCommandChain },
  deleteCommandChain: { chainId: isText },
  runCommandChain: { chainId: isText },
  chooseDownloadFolder: {},
  setAskWhereToSave: { isOn: isBoolean },
  setOffersToSavePasswords: { isOn: isBoolean },
  setRemembersFormEntries: { isOn: isBoolean },
  openPasswords: {},
  choosePasswordsProfile: { profileId: isText },
  removeSavedLogin: { profileId: isText, loginId: isText },
  removeNeverSave: { profileId: isText, origin: isText },
  forgetFormEntries: { profileId: isText },
  retryPasswordVault: { profileId: isText },
  importPasswordsFromFile: { profileId: isText },
  exportPasswordsToFile: { profileId: isText },
  setTabNeverArchived: { tabId: isText, isNeverArchived: isBoolean },
  setSpaceArchiveAfter: { spaceId: isText, archiveAfterMs: isSpaceArchiveAfter },
  setSpaceSearchEngine: { spaceId: isText, engineId: isSpaceSearchEngine },
  setSpaceNewTabUrl: { spaceId: isText, url: isNewTabUrl },
  saveSpaceAsTemplate: { spaceId: isText },
  createSpaceFromTemplate: { templateId: isText },
  deleteSpaceTemplate: { templateId: isText },
  runNoticeAction: {},
  dismissNotice: {},
  closeDuplicateTabs: {},
  closeTabs: { tabIds: isPickedTabList },
  sleepTab: { tabId: isText },
  sleepOtherTabs: {},
  setSiteKeptAwake: { site: isSite, isKeptAwake: isBoolean },
  setFavoritesKeptAwake: { isOn: isBoolean },
  openTaskManager: {},
  chooseSyncFolder: {},
  stopSyncing: {},
  revealSyncFolder: {},
  createNote: {},
  createEasel: {},
  finishWelcome: {},
  setAsDefaultBrowser: {},
  restartToUpdate: {},
  translatePage: {},
  createGitHubLiveFolder: { list: isGitHubLiveList },
  createFeedLiveFolder: {},
  createPresetFeedLiveFolder: { preset: isFeedPreset },
  createIssuesLiveFolder: {},
  refreshLiveFolder: { folderId: isText },
  openLiveFolderSource: { folderId: isText },
  showHiddenLiveFolderItems: { folderId: isText },
  moveTabToThisWindow: {},
  reportOpenEditor: { tabId: isText, isOpen: isBoolean },
  beginItemDrag: { itemId: isText },
  endItemDrag: {},
  takeItemFromOtherWindow: { itemId: isText },
  dropItemInOtherWindow: { itemId: isText, screenX: isScreenCoordinate, screenY: isScreenCoordinate },
};

/**
 * Returns the value as a BrowserAction when its type is known and every field passes its check, otherwise null.
 * Example: parseAction({ type: "selectTab", tabId: "tab-1" }) → the same object; parseAction({ type: "selectTab" }) → null
 */
export function parseAction(value: unknown): BrowserAction | null {
  if (!isRecord(value) || typeof value.type !== "string") {
    return null;
  }
  const actionType = value.type as BrowserAction["type"];
  if (!BROWSER_ACTION_TYPES.includes(actionType)) {
    return null;
  }

  const fieldChecks = ACTION_FIELDS[actionType];
  for (const [fieldName, check] of Object.entries(fieldChecks)) {
    if (!check(value[fieldName])) {
      return null;
    }
  }
  return value as unknown as BrowserAction;
}

/**
 * Registers the three IPC handlers: read the state, read the runtime facts, and run an action. Each one first checks
 * that the message comes from one of our own pages.
 */
export function registerIpcHandlers(handlers: IpcHandlers): void {
  ipcMain.handle(IPC_CHANNELS.getState, (event) => {
    return handlers.isTrustedSender(event.sender) ? handlers.getState(event.sender) : null;
  });
  ipcMain.handle(IPC_CHANNELS.getRuntimeState, (event) => {
    return handlers.isTrustedSender(event.sender) ? handlers.getRuntimeState(event.sender) : null;
  });
  ipcMain.handle(IPC_CHANNELS.readNote, (event, noteId: unknown) => {
    if (!handlers.isTrustedSender(event.sender) || !isNoteId(noteId)) {
      return "";
    }
    return handlers.readNote(noteId);
  });
  ipcMain.handle(IPC_CHANNELS.saveNote, (event, noteId: unknown, html: unknown, title: unknown) => {
    const isNoteHtml = typeof html === "string" && html.length <= MAX_NOTE_LENGTH;
    if (!handlers.isTrustedSender(event.sender) || !isNoteId(noteId) || !isNoteHtml || !isText(title)) {
      return;
    }
    handlers.saveNote(noteId, html, title as string);
  });
  ipcMain.handle(IPC_CHANNELS.readReaderArticle, (event, tabId: unknown) => {
    if (!handlers.isTrustedSender(event.sender) || typeof tabId !== "string" || !isText(tabId)) {
      return null;
    }
    return handlers.readReaderArticle(tabId);
  });
  ipcMain.handle(IPC_CHANNELS.readEasel, (event, easelId: unknown) => {
    if (!handlers.isTrustedSender(event.sender) || !isEaselId(easelId)) {
      return "";
    }
    return handlers.readEasel(easelId);
  });
  ipcMain.handle(IPC_CHANNELS.saveEasel, (event, easelId: unknown, json: unknown) => {
    const isBoardJson = typeof json === "string" && json.length <= MAX_EASEL_LENGTH;
    if (!handlers.isTrustedSender(event.sender) || !isEaselId(easelId) || !isBoardJson) {
      return;
    }
    handlers.saveEasel(easelId, json);
  });
  ipcMain.handle(IPC_CHANNELS.listCaptures, (event) => {
    return handlers.isTrustedSender(event.sender) ? handlers.listCaptures() : [];
  });
  ipcMain.handle(IPC_CHANNELS.readCapture, (event, captureId: unknown) => {
    if (!handlers.isTrustedSender(event.sender) || !isText(captureId)) {
      return null;
    }
    return handlers.readCapture(captureId as string);
  });
  ipcMain.handle(IPC_CHANNELS.retakeCapture, (event, source: unknown) => {
    if (!handlers.isTrustedSender(event.sender) || !isCaptureSource(source)) {
      return null;
    }
    return handlers.retakeCapture(source);
  });
  ipcMain.handle(IPC_CHANNELS.dispatch, (event, value: unknown) => {
    if (!handlers.isTrustedSender(event.sender)) {
      return;
    }
    const action = parseAction(value);
    if (action === null) {
      return;
    }
    handlers.runAction(action, event.sender);
  });
}

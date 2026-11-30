/**
 * WHY this file exists:
 *   Panels that float above the web page (Command Bar, Library, site controls, Find) live in a separate transparent
 *   page, the overlay, because the page card is a native view that covers the window's own page. This file lists
 *   the messages between that overlay page and the main process, so both sides agree on their shape.
 *
 * Data source:
 *   None. Types and channel names only.
 *
 * Data flow:
 *   main.ts openOverlay(panel) → "overlay:show" → overlay.ts draws the panel
 *   overlay.ts → overlayApi.query / choose / siteCommand / find → main.ts
 */
import type { SearchEngineId } from "./searchEngines";
import type { ShortcutGroup } from "./shortcuts";
import type { SymbolImage } from "./symbols";
import type { LinkSourceApp } from "./routingRules";
import type { ArchivedTab, CommandChain, GlobalShortcutTarget, PrivacySummary, ItemId, RoutingRule, SearchKeyword, SitePermissionKind, SpaceTheme, ThemeAppearance } from "./types";

/** What a Command Bar line does when chosen. */
/** "answer": a worked-out sum or unit conversion; Return copies it. "closed": a tab you closed; Return reopens it. */
export type CommandBarResultKind = "navigate" | "search" | "tab" | "history" | "action" | "answer" | "closed";

/** "tabs" is tab search (⇧⌘A): only tabs, every Space. */
export type CommandBarMode = "newTab" | "editUrl" | "splitWith" | "tabs";

export const LIBRARY_SECTIONS = ["archive", "history", "media", "downloads", "spaces", "boosts", "chains", "passwords", "privacy", "extensions", "tasks", "shortcuts", "settings"] as const;

export type LibrarySection = (typeof LIBRARY_SECTIONS)[number];

/** A screenshot or capture kept in the Library (captures.ts). */
export interface MediaLine {
  id: string;
  title: string;
  url: string;
  createdAt: number;
  width: number;
  height: number;
  thumbnailUrl: string | null;
}

/** What the Library's Media buttons do with a picture. */
export type MediaCommand = "copy" | "reveal" | "save" | "delete";

/** Which panel the overlay shows. */
export type OverlayPanel =
  | { kind: "commandBar"; mode: CommandBarMode; initialText: string }
  | { kind: "library"; section: LibrarySection }
  | { kind: "siteControls" }
  | { kind: "find" }
  | { kind: "boost"; site: string; css: string; hueShift: number; isInverted: boolean; fontId: string; javascript: string; isJavaScriptOn: boolean; zapCount: number }
  | { kind: "theme"; spaceId: string; spaceName: string; spaceIcon: string; theme: SpaceTheme; sidebarWidth: number; presets: { label: string; colors: string[]; appearance: ThemeAppearance }[] }
  /** Arc's icon picker for a Space, pointing at the Space's button (anchor, in window coordinates). */
  | { kind: "spaceIcon"; spaceId: string; icon: string; anchor: OverlayRect }
  /**
   * Arc's Peek: `frame` is where the page view sits; the overlay draws the card's toolbar row above it (in
   * `chromeColor`, the window frame's color), dims the page card (`card`) behind it and stacks the buttons right of
   * it. The first draw of a Peek carries `growFrom`, the clicked link's place: the card grows out of it, empty (in
   * `pageColor`, the page view's color before it paints), and the page shows once it has grown.
   */
  | { kind: "peek"; frame: OverlayRect; card: OverlayRect; url: string; chromeColor: string; pageColor: string; canGoBack: boolean; canGoForward: boolean; growFrom: OverlayRect | null; peekNumber: number }
  | { kind: "savePassword"; offerId: string; host: string; username: string; isUpdate: boolean }
  | { kind: "permission"; requestId: string; host: string; kinds: SitePermissionKind[]; appName: string | null }
  /**
   * A site (or proxy) asking for a username and password with HTTP authentication. `realm` is the server's own text,
   * shortened, to be shown as plain text only. `savedUsername` names a login in Bow Passwords (its password stays in
   * main); `canSave` says whether "Save in Bow Passwords" is offered (not in private windows, not for proxies).
   */
  | { kind: "httpSignIn"; requestId: string; host: string; realm: string; isProxy: boolean; savedUsername: string | null; canSave: boolean }
  /** The choices under the "This connection isn't private" page of a tab (certificateErrors.ts). */
  | { kind: "certificateWarning"; requestId: string; host: string }
  | { kind: "capture"; frame: { x: number; y: number; width: number; height: number } }
  | { kind: "switcher"; tabs: SwitcherTab[]; index: number }
  /** Arc's list of a closed folder's tabs, beside the sidebar (the frame is the list itself, window coordinates). */
  | { kind: "folderList"; frame: OverlayRect; folderTitle: string; entries: FolderListEntry[] }
  /**
   * Arc's tab tooltip; the frame (window coordinates) is the box itself, sized by the sidebar. memoryText: what an
   * awake page uses ("Memory: 640 MB"), or "".
   */
  | { kind: "tabTooltip"; frame: OverlayRect; title: string; showsRenameHint: boolean; memoryText: string }
  /** Help › Keyboard Shortcuts, read from the app menu (main/shortcutSheet.ts). */
  | { kind: "shortcuts"; groups: ShortcutGroup[] };

/** One tab in the list a closed folder shows on hover (main/folderList.ts). */
export interface FolderListEntry {
  tabId: string;
  title: string;
  url: string;
  faviconUrl: string | null;
  lastActiveAt: number;
}

/** One card of the recent-tab switcher (⌃Tab): most recently used first, the selected tab at index 0. */
export interface SwitcherTab {
  tabId: string;
  title: string;
  url: string;
  faviconUrl: string | null;
  /** A small picture of the page from while it was showing (tabSnapshots.ts), or null. */
  snapshotUrl: string | null;
}

/** A rectangle in the overlay page, which covers the window (so also in window coordinates). */
export interface OverlayRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The Peek frame's buttons, and two steps of its animations: "grown" (the card has grown, the page may show) and
 * "closeReady" (the closing card shows the page's picture, the page view may go).
 */
export type PeekCommand = "openAsTab" | "split" | "close" | "back" | "forward" | "reload" | "grown" | "closeReady";

/**
 * A Peek is closing: the card shrinks into `target` (the link it grew from), showing `pictureUrl` (null: none).
 * `peekNumber` says which Peek (sent back with "closeReady").
 */
export interface PeekClosingMessage {
  target: OverlayRect | null;
  pictureUrl: string | null;
  peekNumber: number;
}

/** One line in the Command Bar, as the overlay draws it. */
export interface CommandBarLine {
  id: string;
  kind: CommandBarResultKind;
  title: string;
  subtitle: string;
  url: string | null;
  faviconUrl: string | null;
}

/** A file being downloaded or already downloaded in this run. */
export interface DownloadRecord {
  id: string;
  fileName: string;
  url: string;
  savePath: string;
  receivedBytes: number;
  totalBytes: number;
  state: "progressing" | "completed" | "cancelled" | "interrupted";
  startedAt: number;
}

/** A visited page, as the Library lists it. */
export interface HistoryLine {
  url: string;
  title: string;
  lastVisitAt: number;
}

/** What the Library shows. */
/** One extension as the Library lists it. */
export interface ExtensionLine {
  id: string;
  profileId: string;
  profileName: string;
  name: string;
  version: string;
  isEnabled: boolean;
  source: "arc" | "webstore" | "unpacked";
  /** The extension's icon as a data: URL, or null when it has none. */
  iconUrl: string | null;
  /** Why it failed to load, or null. */
  loadError: string | null;
}

/** A Space as the Library lists it. */
export interface LibrarySpace {
  id: string;
  name: string;
  icon: string;
  /** The Space's theme: its column in Library › Spaces is painted like its frame. */
  theme: SpaceTheme;
  pinnedCount: number;
  todayCount: number;
  profileName: string;
  isActive: boolean;
  /** Its pinned folders and tabs in sidebar order, folders followed by what they hold (Arc's Spaces view). */
  items: LibrarySpaceItem[];
}

/** One row of a Space's column in Library › Spaces. */
export interface LibrarySpaceItem {
  id: ItemId;
  kind: "tab" | "folder";
  title: string;
  url: string;
  faviconUrl: string | null;
  /** 0 for the Space's own list, 1 inside a folder, and so on. */
  depth: number;
}

/** One awake page in Library › Task Manager (main/taskList.ts). */
export interface TaskLine {
  tabId: ItemId;
  title: string;
  url: string;
  faviconUrl: string | null;
  /** Its process's memory and processor use (a process a few pages of one site share counts for each of them). */
  memoryMb: number;
  cpuPercent: number;
  /** How many other awake tabs share its process. */
  sharedWith: number;
  /** False while it is on screen or in use (sound, picture-in-picture, a call): it would refuse to sleep. */
  canSleep: boolean;
}

/** What Library › Task Manager shows. */
export interface TaskListData {
  lines: TaskLine[];
  /** Memory of all awake pages' processes, each counted once. */
  pagesMemoryMb: number;
  /** Memory of Bow's own processes: windows, the GPU, extensions, helpers. */
  bowMemoryMb: number;
  sleepingCount: number;
}

/** What Library › Settings › Sync shows (syncController.ts). */
export interface SyncStatusData {
  /** The sync folder, or null when sync is off. */
  folderPath: string | null;
  deviceName: string;
  /** The other Macs whose files were read. */
  peerNames: string[];
  lastSyncAt: number | null;
  /** Things changed on two Macs too close in time to order (both Macs then pick the same version). */
  conflicts: number;
  problem: string | null;
}

/** A Boost as the Library lists it. */
export interface LibraryBoost {
  site: string;
  isEnabled: boolean;
  zapCount: number;
  hasCss: boolean;
}

/**
 * Library › Passwords. "loading": the vault is not read yet. "locked": it exists but could not be opened (the Keychain
 * refused, or the file is damaged). "unavailable": this Mac has no Keychain to hold the key.
 */
export type PasswordsStatus = "loading" | "ready" | "locked" | "unavailable";

/** A saved login as the Library lists it. It never carries the password: that is fetched on demand after Touch ID. */
export interface PasswordsLogin {
  id: string;
  /** The site to show: the host without "www.". */
  site: string;
  username: string;
}

/** What Library › Passwords draws for one profile. Never holds a password. */
export interface PasswordsData {
  profiles: { id: string; name: string }[];
  profileId: string;
  status: PasswordsStatus;
  /** A to Z by site, then username. */
  logins: PasswordsLogin[];
  /** Sites with "Never for this site"; `origin` goes back to main to remove one. */
  neverSaveSites: { origin: string; site: string }[];
  formEntryCount: number;
  offersToSavePasswords: boolean;
  remembersFormEntries: boolean;
}

export interface LibraryData {
  archive: ArchivedTab[];
  spaces: LibrarySpace[];
  boosts: LibraryBoost[];
  history: HistoryLine[];
  downloads: DownloadRecord[];
  media: MediaLine[];
  archiveAfterMs: number | null;
  /** "Sleep unused tabs after" (main/tabSleep.ts); null means never. */
  tabSleepAfterMs: number | null;
  searchEngineId: SearchEngineId;
  appIcon: string;
  areTitlesTidy: boolean;
  showsFullUrls: boolean;
  /** Automatic hourly copies of the setup (backupController.ts). */
  areSnapshotsOn: boolean;
  sync: SyncStatusData;
  /** Search keywords ("yt cats" searches YouTube; shared/searchKeywords.ts). */
  searchKeywords: SearchKeyword[];
  /** Library › Chains: the chains, and the Command Bar actions a step may run (main/commandChains.ts). */
  commandChains: CommandChain[];
  chainActions: { id: string; title: string }[];
  /** Library › Passwords; filled only while that section is shown (reading the vault can ask the Keychain). */
  passwords: PasswordsData;
  /** Library › Privacy: the blocker's week (main/privacyReport.ts), and whether blocking is on at all. */
  privacy: {
    summary: PrivacySummary;
    isAdBlockOn: boolean;
    isHttpsOnly: boolean;
    /** Each profile, the Spaces that use it ("✦ Personal, 💼 Work"), and whether it forgets its site data on quit. */
    profiles: { id: string; name: string; spaces: string; forgetsSiteDataOnQuit: boolean }[];
  };
  /** Library › Shortcuts (main/shortcutEditor.ts): each menu's commands, their keys now, the one being recorded. */
  shortcuts: {
    groups: { title: string; items: { path: string; label: string; keys: string; isChanged: boolean }[] }[];
    recordingPath: string | null;
    problem: string | null;
  };
  /** The shortcut from any app (main/globalShortcutController.ts): its keys (null: off), what it opens, its state. */
  globalShortcut: string | null;
  globalShortcutOpens: GlobalShortcutTarget;
  globalShortcutStatus: "off" | "on" | "taken";
  /** The apps an app rule can name: those that sent links and those running (main/linkSourceApps.ts). */
  linkSourceApps: LinkSourceApp[];
  /** Library › Spaces: the Space templates (main/spaceTemplates.ts), with how many Pinned items each makes. */
  spaceTemplates: { id: string; name: string; icon: string; itemCount: number }[];
  /** Where downloads go ("~/Downloads"), and whether each one asks (main/downloads.ts). */
  downloadFolder: string;
  asksWhereToSave: boolean;
  /** "Keep Favorites awake" and the sites kept awake (main/tabSleep.ts). */
  areFavoritesKeptAwake: boolean;
  keepAwakeSites: string[];
  /** Library › Task Manager; empty unless that section is shown (measuring costs a little). */
  tasks: TaskListData;
  adBlock: { isOn: boolean; status: "off" | "loading" | "ready" | "failed"; filterCount: number };
  routingRules: RoutingRule[];
  extensions: ExtensionLine[];
  /** The theme Library › Spaces' + gives a new Space (the next preset, like the sidebar's + menu). */
  newSpaceTheme: SpaceTheme;
}

/** What the site controls show about the selected page. */
export interface SiteInfo {
  tabId: ItemId;
  url: string;
  host: string;
  isSecure: boolean;
  isMuted: boolean;
  zoomPercent: number;
  isLoaded: boolean;
  /** The site's Boost key ("example.com"), and its Boost if it has one. */
  site: string | null;
  boost: { isEnabled: boolean; zapCount: number; hasCss: boolean } | null;
  /** The page's profile and origin, and what the site was allowed or refused there (permission prompts). */
  profileId: string;
  origin: string | null;
  permissions: { kind: SitePermissionKind; isAllowed: boolean }[];
  /** Arc's per-site Developer Mode (shared/developerMode.ts). */
  isDeveloperMode: boolean;
  /** The site is on the Keep Awake list: its pages never go to sleep by themselves (main/tabSleep.ts). */
  isKeptAwake: boolean;
  /** Ad blocking for this page: null while it is off in Library › Settings. */
  adBlock: { isOnForSite: boolean; blockedCount: number } | null;
  /** The profile's turned-on extensions, for the Control Center's grid. */
  extensions: { id: string; name: string; iconUrl: string | null }[];
}

/** Everything the overlay needs to draw a panel. */
export interface OverlayShowMessage {
  panel: OverlayPanel;
  /** Light or dark, from the active Space's theme (or the system for "auto"). */
  isDark: boolean;
  library: LibraryData | null;
  site: SiteInfo | null;
}

/** Commands the site controls can send. */
export type SiteCommand =
  | "copyLink"
  | "share"
  | "screenshot"
  | "capture"
  | "toggleMute"
  | "devTools"
  | "zoomIn"
  | "zoomOut"
  | "zoomReset"
  | "clearSiteData"
  | "reload"
  | "zap"
  | "addExtension";

/** Find-in-page progress. */
export interface FindProgress {
  activeMatch: number;
  matches: number;
}

/** The functions the overlay page may call. The overlay preload provides them as window.overlayApi. */
export interface OverlayApi {
  onShow(listener: (message: OverlayShowMessage) => void): void;
  onResults(listener: (query: string, lines: CommandBarLine[]) => void): void;
  onLibraryUpdate(listener: (library: LibraryData) => void): void;
  onFindProgress(listener: (progress: FindProgress) => void): void;
  /** The panel is closing: play the closing animation and clear the page (the view goes away right after). */
  onClosing(listener: () => void): void;
  /** The Peek is closing: its card shrinks back into the link (peekFrame.ts playPeekClose). */
  onPeekClosing(listener: (message: PeekClosingMessage) => void): void;
  /** The switcher: ⌃Tab pressed again (+1) or ⌃⇧Tab (−1), and ⌃ let go while the page still had the keyboard. */
  onSwitcherStep(listener: (step: number) => void): void;
  onSwitcherCommit(listener: () => void): void;
  /** The switcher picked a tab. */
  chooseTab(tabId: string): Promise<void>;
  query(text: string, mode: CommandBarMode): Promise<CommandBarLine[]>;
  choose(resultId: string | null, typedText: string, mode: CommandBarMode): Promise<void>;
  close(): Promise<void>;
  siteCommand(command: SiteCommand): Promise<void>;
  /** isNewSearch: true when the text changed (a new search), false for "next / previous match". */
  find(text: string, forward: boolean, isNewSearch: boolean): Promise<void>;
  searchHistory(query: string): Promise<HistoryLine[]>;
  clearHistory(): Promise<void>;
  showDownload(downloadId: string): Promise<void>;
  openUrl(url: string): Promise<void>;
  /** `peekNumber` goes with "grown" and "closeReady": the Peek they are about (the panel's and message's number). */
  peekCommand(command: PeekCommand, peekNumber?: number): Promise<void>;
  /** Capture: the part of the page the user dragged out (null: cancelled). */
  captureRegion(region: OverlayRect | null): Promise<void>;
  /** The Control Center: open an extension's popup under its tile, or the "…" menu under the button. */
  activateExtension(extensionId: string, anchor: OverlayRect): Promise<void>;
  showSiteMenu(anchor: OverlayRect): Promise<void>;
  /**
   * Library › Media: copy, show in Finder, save to Downloads or delete a picture. Resolves true when the command
   * worked (the Library says "Copied" or "Saved to Downloads").
   */
  mediaCommand(mediaId: string, command: MediaCommand): Promise<boolean>;
  /**
   * Library › Passwords. The password of one login, or null when the user did not prove it is them (Touch ID or the
   * Mac's password) or the login is gone.
   */
  revealPassword(profileId: string, loginId: string): Promise<string | null>;
  /** Main puts the password on the clipboard itself (it never travels to this page) and clears it later. */
  copyPassword(profileId: string, loginId: string): Promise<boolean>;
  copyUsername(profileId: string, loginId: string): Promise<boolean>;
  /** Saves a login's new username and password; false when the user did not prove it is them or the edit is refused. */
  editLogin(profileId: string, loginId: string, username: string, password: string): Promise<boolean>;
  /** The Library shows another section (Spaces widens its column). */
  setLibrarySection(section: LibrarySection): Promise<void>;
  /** The SF Symbols our icons use, rendered by macOS. */
  getSymbols(): Promise<Record<string, SymbolImage>>;
}

/** Channel names between the overlay page and main.ts. */
export const OVERLAY_CHANNELS = {
  show: "overlay:show",
  results: "overlay:results",
  libraryUpdate: "overlay:library-update",
  findProgress: "overlay:find-progress",
  query: "overlay:query",
  choose: "overlay:choose",
  close: "overlay:close",
  siteCommand: "overlay:site-command",
  find: "overlay:find",
  searchHistory: "overlay:search-history",
  clearHistory: "overlay:clear-history",
  showDownload: "overlay:show-download",
  openUrl: "overlay:open-url",
  peekCommand: "overlay:peek-command",
  captureRegion: "overlay:capture-region",
  activateExtension: "overlay:activate-extension",
  showSiteMenu: "overlay:show-site-menu",
  closing: "overlay:closing",
  peekClosing: "overlay:peek-closing",
  switcherStep: "overlay:switcher-step",
  switcherCommit: "overlay:switcher-commit",
  chooseTab: "overlay:choose-tab",
  mediaCommand: "overlay:media-command",
  librarySection: "overlay:library-section",
  revealPassword: "overlay:reveal-password",
  copyPassword: "overlay:copy-password",
  copyUsername: "overlay:copy-username",
  editLogin: "overlay:edit-login",
} as const;

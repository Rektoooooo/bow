/**
 * WHY this file exists:
 *   The sidebar can ask for about thirty different changes. Instead of thirty message channels, every request is
 *   one "action" object with a `type`, sent on a single channel. TypeScript checks the sender, and ipc.ts checks
 *   every field again on arrival, because anything that crosses IPC is untrusted.
 *
 * Data source:
 *   None. Types only.
 *
 * Data flow:
 *   sidebar.ts → window.browserApi.dispatch(action) → preload → ipc.ts parseAction() → main.ts runAction()
 */
import type { SearchEngineId } from "./searchEngines";
import type { CommandChain, GitHubLiveList, GlobalShortcutTarget, ItemId, ItemLocation, ProfileId, RoutingMatchType, SitePermissionKind, SpaceId, SpaceTheme, SplitOrientation } from "./types";

/** Toolbar and keyboard navigation commands for the page on screen. */
export type NavigationCommand = "back" | "forward" | "reload" | "stop" | "hardReload" | "emptyCacheAndReload";

/** Developer Mode's toolbar buttons that open the page's developer tools on a panel, or pick an element. */
export type DeveloperTool = "console" | "network" | "inspect";

/** The page commands the toolbar may run itself (Developer Mode's copy, capture and screenshot buttons). */
export type ToolbarSiteCommand = "copyLink" | "capture" | "screenshot";

/** Which native menu the sidebar wants to show (main.ts builds it, so it can call Electron). */
export type MenuRequest =
  | { menu: "item"; itemId: ItemId }
  /** Several picked tab rows (renderer/multiSelect.ts): Close, Move to Space, Pin, Split View for all of them. */
  | { menu: "tabs"; tabIds: ItemId[] }
  | { menu: "space"; spaceId: SpaceId }
  | { menu: "plus" }
  | { menu: "sidebar" }
  | { menu: "split" }
  | { menu: "reload" }
  | { menu: "import" };

/**
 * Requests from the main process to the sidebar page, for things only the page can do (inline editing).
 * Example: the tab menu's "Rename…" sends { kind: "beginRename", itemId }.
 */
export type SidebarCommand =
  | { kind: "dropItemFromOtherWindow"; itemId: ItemId; clientX: number; clientY: number }
  | { kind: "beginRename"; itemId: ItemId }
  | { kind: "beginSpaceRename"; spaceId: SpaceId }
  /** The tab or folder menu's "Add Note…" / "Edit Note…": the note field opens under the row's title. */
  | { kind: "beginItemNote"; itemId: ItemId }
  | { kind: "beginSpaceIconEdit"; spaceId: SpaceId }
  /** Notes and Easels another Mac changed (syncController.ts): an editor showing one reads it again. */
  | { kind: "reloadFiles"; noteIds: string[]; easelIds: string[] };

export type BrowserAction =
  | { type: "openTab"; typedText: string }
  | { type: "selectTab"; tabId: ItemId }
  | { type: "closeTab"; tabId: ItemId }
  | { type: "deleteItem"; itemId: ItemId }
  | { type: "pinTab"; tabId: ItemId }
  | { type: "unpinTab"; tabId: ItemId }
  | { type: "addToFavorites"; tabId: ItemId }
  | { type: "moveItem"; itemId: ItemId; target: ItemLocation; index: number }
  | { type: "createFolder"; title: string }
  | { type: "renameItem"; itemId: ItemId; name: string }
  | { type: "toggleFolder"; folderId: ItemId }
  | { type: "setPinnedSectionOpen"; spaceId: SpaceId; isOpen: boolean }
  | { type: "clearTodayTabs" }
  | { type: "restoreArchivedTab"; tabId: ItemId }
  | { type: "duplicateTab"; tabId: ItemId }
  | { type: "resetTab"; tabId: ItemId }
  | { type: "setTabMuted"; tabId: ItemId; isMuted: boolean }
  | { type: "splitTabs"; firstTabId: ItemId; secondTabId: ItemId }
  | { type: "separateTabFromSplit"; tabId: ItemId }
  | { type: "unsplit"; splitId: ItemId }
  | { type: "closeSplit"; splitId: ItemId }
  | { type: "setSplitOrientation"; splitId: ItemId; orientation: SplitOrientation }
  /** Dragging a split divider (shared/splitLayout.ts): shown live, saved when isFinal. */
  | { type: "resizeSplit"; splitId: ItemId; sizes: number[]; isFinal: boolean }
  | { type: "exportBoost"; site: string }
  | { type: "importBoost" }
  | { type: "swapSplitPanes"; splitId: ItemId }
  | { type: "equalizeSplit"; splitId: ItemId }
  | { type: "switchSpace"; spaceId: SpaceId }
  | { type: "switchSpaceByOffset"; offset: number }
  | { type: "createSpace"; name: string; icon: string; theme: SpaceTheme }
  | { type: "renameSpace"; spaceId: SpaceId; name: string }
  | { type: "setSpaceIcon"; spaceId: SpaceId; icon: string }
  | { type: "setSpaceTheme"; spaceId: SpaceId; theme: SpaceTheme }
  | { type: "deleteSpace"; spaceId: SpaceId }
  | { type: "moveSpace"; spaceId: SpaceId; index: number }
  | { type: "moveItemToSpace"; itemId: ItemId; spaceId: SpaceId }
  | { type: "setArchiveAfter"; archiveAfterMs: number | null }
  | { type: "setTabSleepAfter"; tabSleepAfterMs: number | null }
  | { type: "setSearchEngine"; engineId: SearchEngineId }
  | { type: "setSidebarVisible"; isVisible: boolean }
  | { type: "setSidebarPeek"; isPeeking: boolean }
  /** The hidden toolbar slides in from the top edge, or out again. */
  | { type: "setToolbarPeek"; isPeeking: boolean }
  /** View › Toggle Toolbar, Compact Mode, Focus Mode (the focused window). */
  | { type: "toggleToolbar" }
  | { type: "toggleCompactMode" }
  | { type: "toggleFocusMode" }
  /** Reader view for the selected tab (main/readerController.ts), and its text size (READER_TEXT_SIZES). */
  | { type: "toggleReaderView" }
  | { type: "setReaderTextSize"; size: number }
  /** Library › Settings: the shortcut from any app (null: off) and what it opens. */
  | { type: "setGlobalShortcut"; accelerator: string | null; opens: GlobalShortcutTarget }
  /** Library › Privacy: HTTPS-Only Mode. */
  | { type: "setHttpsOnly"; isOn: boolean }
  /** Forget Site Data on Quit for a profile (Space menu › Profile, Library › Privacy). */
  | { type: "setForgetSiteDataOnQuit"; profileId: ProfileId; isOn: boolean }
  /** A tab's or folder's note (empty removes it). */
  | { type: "setItemNote"; itemId: ItemId; note: string }
  /** Library › Shortcuts: record keys for a command, stop, set keys ("" none, null its default), reset them all. */
  | { type: "beginShortcutRecording"; path: string }
  | { type: "cancelShortcutRecording" }
  /** A key press the Library recorded (its key's place and modifiers). */
  | { type: "recordShortcutKeys"; code: string; meta: boolean; control: boolean; alt: boolean; shift: boolean }
  | { type: "setShortcut"; path: string; accelerator: string | null }
  | { type: "resetAllShortcuts" }
  | { type: "setSidebarWidth"; width: number; isFinal: boolean }
  | { type: "setSpaceProfile"; spaceId: SpaceId; profileId: string }
  | { type: "createProfileForSpace"; spaceId: SpaceId }
  | { type: "addRoutingRule"; matchType: RoutingMatchType; value: string; spaceId: SpaceId }
  /** A rule for every link that comes from an app (by bundle id; its name for the Library). */
  | { type: "addAppRoutingRule"; bundleId: string; appName: string; spaceId: SpaceId }
  | { type: "removeRoutingRule"; ruleId: string }
  | { type: "setBoostCss"; site: string; css: string }
  | { type: "setBoostEnabled"; site: string; isEnabled: boolean }
  | { type: "setBoostStyle"; site: string; hueShift: number; isInverted: boolean; fontId: string }
  | { type: "setBoostJavaScript"; site: string; javascript: string; isOn: boolean }
  | { type: "deleteBoost"; site: string }
  | { type: "openBoostEditor"; site?: string }
  | { type: "toggleMediaPlayback" }
  | { type: "dismissMedia" }
  /** The downloads card: a click opens the finished file (or Library › Downloads), Show in Finder, ×. */
  | { type: "openDownloadCard"; downloadId: string }
  | { type: "showDownloadInFolder"; downloadId: string }
  | { type: "dismissDownloadCard" }
  | { type: "navigate"; command: NavigationCommand }
  | { type: "openCommandBar"; mode: "newTab" | "editUrl" }
  | { type: "openLibrary" }
  | { type: "openSiteControls" }
  | { type: "openThemeEditor"; spaceId: SpaceId }
  /** The icon picker popover, pointing at the Space's button (anchor: where it sits in the window). */
  | { type: "openSpaceIconPicker"; spaceId: SpaceId; anchor: { x: number; y: number; width: number; height: number } }
  | { type: "showMenu"; request: MenuRequest }
  | { type: "setExtensionEnabled"; profileId: string; extensionId: string; isEnabled: boolean }
  | { type: "removeExtension"; profileId: string; extensionId: string }
  | { type: "loadUnpackedExtension" }
  | { type: "importFromArc" }
  | { type: "exportBackup" }
  | { type: "restoreBackup" }
  /** File › Install Extensions from Backup…: a backup's Web Store extensions, after the user sees their names. */
  | { type: "installExtensionsFromBackup" }
  | { type: "showExtensionsMenu"; anchor: { x: number; y: number; width: number; height: number } }
  | { type: "answerPermissionPrompt"; requestId: string; isAllowed: boolean }
  | { type: "answerPasswordOffer"; offerId: string; answer: "save" | "never" | "notNow" }
  | { type: "answerCertificateWarning"; requestId: string; isVisitAnyway: boolean }
  | { type: "answerHttpSignIn"; requestId: string; choice: "signIn" | "useSaved" | "cancel"; username: string; password: string; shouldSave: boolean }
  | { type: "removeSitePermission"; profileId: string; origin: string; kind: SitePermissionKind }
  | { type: "installWebStoreExtension"; extensionId: string }
  | { type: "checkExtensionUpdates" }
  | { type: "setDeveloperMode"; site: string; isOn: boolean }
  | { type: "openDeveloperTool"; tool: DeveloperTool }
  | { type: "runSiteCommand"; command: ToolbarSiteCommand }
  | { type: "importFromBrowser"; sourceId: string }
  | { type: "setAdBlock"; isOn: boolean }
  | { type: "setAdBlockForSite"; site: string; isOn: boolean }
  | { type: "setAppIcon"; variantId: string }
  | { type: "showTabTooltip"; title: string; showsRenameHint: boolean; memoryText: string; frame: { x: number; y: number; width: number; height: number } }
  | { type: "hideTabTooltip" }
  | { type: "showFolderList"; folderId: ItemId; anchor: { x: number; y: number; width: number; height: number } }
  | { type: "hideFolderList" }
  | { type: "folderListPointer"; isInside: boolean }
  | { type: "fadeHoverPanel" }
  | { type: "setTidyTitles"; isOn: boolean }
  | { type: "setShowFullUrls"; isOn: boolean }
  | { type: "setSnapshots"; isOn: boolean }
  | { type: "revealBackups" }
  | { type: "addSearchKeyword"; keyword: string; name: string; url: string }
  | { type: "removeSearchKeyword"; keyword: string }
  /** Library › Chains (main/commandChains.ts): a new empty chain, a changed one, delete one, run one. */
  | { type: "createCommandChain" }
  | { type: "saveCommandChain"; chain: CommandChain }
  | { type: "deleteCommandChain"; chainId: string }
  | { type: "runCommandChain"; chainId: string }
  | { type: "chooseDownloadFolder" }
  | { type: "setAskWhereToSave"; isOn: boolean }
  | { type: "setOffersToSavePasswords"; isOn: boolean }
  | { type: "setRemembersFormEntries"; isOn: boolean }
  /**
   * Library › Passwords (main/passwordsLibrary.ts). Nothing here carries a password: those travel only through the
   * overlay's own reveal / copy / edit calls, after Touch ID.
   */
  | { type: "openPasswords" }
  | { type: "choosePasswordsProfile"; profileId: ProfileId }
  | { type: "removeSavedLogin"; profileId: ProfileId; loginId: string }
  | { type: "removeNeverSave"; profileId: ProfileId; origin: string }
  | { type: "forgetFormEntries"; profileId: ProfileId }
  | { type: "retryPasswordVault"; profileId: ProfileId }
  /** Asks for a passwords export (CSV) and adds its logins to this profile (main/passwordImport.ts). */
  | { type: "importPasswordsFromFile"; profileId: ProfileId }
  /** Writes this profile's saved logins to a CSV file the user names, after Touch ID (main/passwordExport.ts). */
  | { type: "exportPasswordsToFile"; profileId: ProfileId }
  | { type: "setTabNeverArchived"; tabId: ItemId; isNeverArchived: boolean }
  | { type: "setSpaceArchiveAfter"; spaceId: SpaceId; archiveAfterMs: number | null | "default" }
  /** A Space's own search engine, or the one in Settings ("default"). */
  | { type: "setSpaceSearchEngine"; spaceId: SpaceId; engineId: SearchEngineId | "default" }
  /** The page ⌘T opens in a Space (http or https), or the Command Bar again (null). */
  | { type: "setSpaceNewTabUrl"; spaceId: SpaceId; url: string | null }
  /** Space templates (main/spaceTemplates.ts): save a Space as one, make a Space from one, delete one. */
  | { type: "saveSpaceAsTemplate"; spaceId: SpaceId }
  | { type: "createSpaceFromTemplate"; templateId: string }
  | { type: "deleteSpaceTemplate"; templateId: string }
  | { type: "runNoticeAction" }
  | { type: "dismissNotice" }
  | { type: "closeDuplicateTabs" }
  | { type: "closeTabs"; tabIds: ItemId[] }
  | { type: "sleepTab"; tabId: ItemId }
  | { type: "sleepOtherTabs" }
  | { type: "setSiteKeptAwake"; site: string; isKeptAwake: boolean }
  | { type: "setFavoritesKeptAwake"; isOn: boolean }
  | { type: "openTaskManager" }
  | { type: "chooseSyncFolder" }
  | { type: "stopSyncing" }
  | { type: "revealSyncFolder" }
  | { type: "createNote" }
  | { type: "createEasel" }
  | { type: "finishWelcome" }
  | { type: "setAsDefaultBrowser" }
  /** The sidebar's update notice: quit and start the version that has downloaded. */
  | { type: "restartToUpdate" }
  | { type: "translatePage" }
  | { type: "createGitHubLiveFolder"; list: GitHubLiveList }
  | { type: "createFeedLiveFolder" }
  /** A ready-made feed folder (main/feedPresets.ts): "hackerNews". */
  | { type: "createPresetFeedLiveFolder"; preset: string }
  /** The Jira or Linear issues the page on screen lists (main/issuePages.ts). */
  | { type: "createIssuesLiveFolder" }
  | { type: "refreshLiveFolder"; folderId: ItemId }
  | { type: "openLiveFolderSource"; folderId: ItemId }
  | { type: "showHiddenLiveFolderItems"; folderId: ItemId }
  /** "Move to This Window": the window takes the pages it selected that another window shows. */
  | { type: "moveTabToThisWindow" }
  /** The sidebar page opened or closed a Note or Easel editor (sent after its last save; see tabViews.ts). */
  | { type: "reportOpenEditor"; tabId: ItemId; isOpen: boolean }
  /** A sidebar item started or stopped being dragged in this window: other windows' sidebars accept it as a drop. */
  | { type: "beginItemDrag"; itemId: ItemId }
  | { type: "endItemDrag" }
  /** An item dragged from another window was dropped here: a tab or split comes along (windows.ts). */
  | { type: "takeItemFromOtherWindow"; itemId: ItemId }
  /** A drag was let go outside its window, at a point of the screen: main hands it to the main window there. */
  | { type: "dropItemInOtherWindow"; itemId: ItemId; screenX: number; screenY: number };

/** Every action type, for checking an incoming `type` string. */
export const BROWSER_ACTION_TYPES: BrowserAction["type"][] = [
  "openTab",
  "selectTab",
  "closeTab",
  "deleteItem",
  "pinTab",
  "unpinTab",
  "addToFavorites",
  "moveItem",
  "createFolder",
  "renameItem",
  "toggleFolder",
  "setPinnedSectionOpen",
  "clearTodayTabs",
  "restoreArchivedTab",
  "duplicateTab",
  "resetTab",
  "setTabMuted",
  "splitTabs",
  "separateTabFromSplit",
  "unsplit",
  "closeSplit",
  "setSplitOrientation",
  "resizeSplit",
  "exportBoost",
  "importBoost",
  "swapSplitPanes",
  "equalizeSplit",
  "switchSpace",
  "switchSpaceByOffset",
  "createSpace",
  "renameSpace",
  "setSpaceIcon",
  "setSpaceTheme",
  "deleteSpace",
  "moveSpace",
  "moveItemToSpace",
  "setArchiveAfter",
  "setTabSleepAfter",
  "setSearchEngine",
  "setSidebarVisible",
  "setSidebarPeek",
  "setToolbarPeek",
  "toggleToolbar",
  "toggleCompactMode",
  "toggleFocusMode",
  "toggleReaderView",
  "setReaderTextSize",
  "setGlobalShortcut",
  "setHttpsOnly",
  "setForgetSiteDataOnQuit",
  "setItemNote",
  "beginShortcutRecording",
  "cancelShortcutRecording",
  "recordShortcutKeys",
  "setShortcut",
  "resetAllShortcuts",
  "setSidebarWidth",
  "setSpaceProfile",
  "createProfileForSpace",
  "addRoutingRule",
  "addAppRoutingRule",
  "removeRoutingRule",
  "setBoostCss",
  "setBoostEnabled",
  "setBoostStyle",
  "setBoostJavaScript",
  "deleteBoost",
  "openBoostEditor",
  "toggleMediaPlayback",
  "dismissMedia",
  "openDownloadCard",
  "showDownloadInFolder",
  "dismissDownloadCard",
  "navigate",
  "openCommandBar",
  "openLibrary",
  "openSiteControls",
  "openThemeEditor",
  "openSpaceIconPicker",
  "showMenu",
  "setExtensionEnabled",
  "removeExtension",
  "loadUnpackedExtension",
  "importFromArc",
  "exportBackup",
  "restoreBackup",
  "installExtensionsFromBackup",
  "showExtensionsMenu",
  "answerPermissionPrompt",
  "answerPasswordOffer",
  "answerHttpSignIn",
  "answerCertificateWarning",
  "removeSitePermission",
  "installWebStoreExtension",
  "checkExtensionUpdates",
  "setDeveloperMode",
  "openDeveloperTool",
  "runSiteCommand",
  "importFromBrowser",
  "setAdBlock",
  "setAdBlockForSite",
  "setAppIcon",
  "showTabTooltip",
  "hideTabTooltip",
  "showFolderList",
  "hideFolderList",
  "folderListPointer",
  "fadeHoverPanel",
  "setTidyTitles",
  "setShowFullUrls",
  "setSnapshots",
  "revealBackups",
  "addSearchKeyword",
  "removeSearchKeyword",
  "createCommandChain",
  "saveCommandChain",
  "deleteCommandChain",
  "runCommandChain",
  "chooseDownloadFolder",
  "setAskWhereToSave",
  "setOffersToSavePasswords",
  "setRemembersFormEntries",
  "openPasswords",
  "choosePasswordsProfile",
  "removeSavedLogin",
  "removeNeverSave",
  "forgetFormEntries",
  "retryPasswordVault",
  "importPasswordsFromFile",
  "exportPasswordsToFile",
  "setTabNeverArchived",
  "setSpaceArchiveAfter",
  "setSpaceSearchEngine",
  "setSpaceNewTabUrl",
  "saveSpaceAsTemplate",
  "createSpaceFromTemplate",
  "deleteSpaceTemplate",
  "runNoticeAction",
  "dismissNotice",
  "closeDuplicateTabs",
  "closeTabs",
  "sleepTab",
  "sleepOtherTabs",
  "setSiteKeptAwake",
  "setFavoritesKeptAwake",
  "openTaskManager",
  "chooseSyncFolder",
  "stopSyncing",
  "revealSyncFolder",
  "createNote",
  "createEasel",
  "finishWelcome",
  "setAsDefaultBrowser",
  "restartToUpdate",
  "translatePage",
  "createGitHubLiveFolder",
  "createFeedLiveFolder",
  "createPresetFeedLiveFolder",
  "createIssuesLiveFolder",
  "refreshLiveFolder",
  "openLiveFolderSource",
  "showHiddenLiveFolderItems",
  "moveTabToThisWindow",
  "reportOpenEditor",
  "beginItemDrag",
  "endItemDrag",
  "takeItemFromOtherWindow",
  "dropItemInOtherWindow",
];

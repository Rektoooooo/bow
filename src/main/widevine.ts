/**
 * WHY this file exists:
 *   Sites that play protected video (F1 TV, Netflix, Disney+, Spotify on the web) need Widevine, Google's DRM module,
 *   and stock Electron has none: such a page asked for it and got "NotSupportedError", and F1 TV said "Video error
 *   (TM307)" (2026-11-28). Bow runs castLabs' Electron (ECS, package.json), which brings Widevine through Chromium's
 *   component updater: the module is downloaded from Google on the first start, kept in the app's data folder and
 *   updated like in Chrome. This asks for it once per start, before the windows open.
 *
 * Data source:
 *   castLabs' `components` API (only in their Electron builds).
 *
 * Data flow:
 *   main.ts handleAppReady → prepareWidevine() → components.whenReady() (waited for at most WIDEVINE_READY_WAIT_MS
 *   once installed; at the first start not at all, the download goes on in the background) → windows open → pages
 *   ask for "com.widevine.alpha" and get it
 *
 * e2e runs leave it out (BOW_E2E_SKIP_WIDEVINE, set by e2e/background.mjs), so tests never download from Google;
 * check-widevine turns it back on. Not asking is not enough there: castLabs' component updater installs and updates
 * on its own a few seconds after the start (their README), so those runs switch Chromium's updater off altogether.
 */
import { app, components } from "electron";
import { WIDEVINE_READY_WAIT_MS } from "../shared/settings";

/** Set by e2e/background.mjs. Like the test flags, only whoever starts the app can set it. */
const SKIP_VARIABLE = "BOW_E2E_SKIP_WIDEVINE";

/**
 * e2e runs only: Chromium's component updater stays off, so no check downloads the module from Google. Must run before
 * Electron is ready (a command-line switch).
 */
export function keepWidevineOutOfTests(): void {
  if (process.env[SKIP_VARIABLE] !== "1") {
    return;
  }
  app.commandLine.appendSwitch("disable-component-update");
}

/**
 * Starts installing or registering the Widevine module. When it is installed already (every start after the first),
 * waits for it, at most WIDEVINE_READY_WAIT_MS, so pages restored at startup can play; at a first start nothing is
 * restored yet, so the windows open at once and the download goes on behind them.
 */
export async function prepareWidevine(): Promise<void> {
  if (process.env[SKIP_VARIABLE] === "1") {
    return;
  }
  // Stock Electron has no `components` (only castLabs' builds do): then there is no Widevine to wait for.
  const componentsApi: Electron.Components | undefined = components;
  if (componentsApi === undefined) {
    console.error("Widevine is not available: this Electron is not castLabs' build.");
    return;
  }
  const installedWidevine = componentsApi.status()[componentsApi.WIDEVINE_CDM_ID];
  const isInstalled = typeof installedWidevine?.version === "string";
  const ready = componentsApi.whenReady().then(
    () => true,
    (error: unknown) => {
      // No network at the first start, or Google's servers refused: protected video stays off until a later start.
      console.error("Widevine is not available:", error instanceof Error ? error.message : String(error));
      return false;
    },
  );
  if (!isInstalled) {
    return;
  }
  const waitLimit = new Promise<boolean>((resolve) => setTimeout(() => resolve(false), WIDEVINE_READY_WAIT_MS));
  await Promise.race([ready, waitLimit]);
}

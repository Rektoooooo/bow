/**
 * WHY this file exists:
 *   Google's sign-in pages get another name than Bow's Chrome one in their request headers (main/googleSignIn.ts):
 *   Safari's, or Electron's own after Google refused Safari's. Without this, the page's own scripts would still read
 *   Chrome's, and Google's sign-in compares what it can see. On https://accounts.google.com only, this asks main which
 *   name the headers carry and makes navigator.userAgent and navigator.appVersion say the same, before the page's first
 *   script runs. On every other page it does nothing at all, and it never exposes anything to pages.
 *
 * Data source:
 *   The page's address; main's answer (SIGN_IN_NAME_CHANNEL); Bow's Chrome user agent (navigator.userAgent) and
 *   Electron's version, for Electron's own name.
 *
 * Data flow:
 *   page starts loading → not on Google's sign-in host: stop
 *   on it → ask main (it checks the frame is under a sign-in page) → "safari" / "electron" → navigator.userAgent and
 *   appVersion in the page's own world; "none" → stop
 */
import { contextBridge, ipcRenderer } from "electron";
import type { GOOGLE_SIGN_IN_HOST, SIGN_IN_NAME_CHANNEL as SIGN_IN_NAME_CHANNEL_NAME } from "../main/signInUserAgent";
import type { GOOGLE_SIGN_IN_SAFARI_USER_AGENT } from "../shared/settings";

/** Same values as in signInUserAgent.ts and settings.ts: sandboxed preloads cannot import our files, so the type
 * check guards each copy. */
const SIGN_IN_HOST: typeof GOOGLE_SIGN_IN_HOST = "accounts.google.com";
const SIGN_IN_NAME_CHANNEL: typeof SIGN_IN_NAME_CHANNEL_NAME = "google-sign-in:name";
const SAFARI_USER_AGENT: typeof GOOGLE_SIGN_IN_SAFARI_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15";

/** Where Electron's own user agent names Electron: just before "Safari/" ("… Chrome/x Electron/y Safari/537.36"). */
const SAFARI_TOKEN = " Safari/";

/**
 * Runs in the page's own world (contextBridge.executeInMainWorld copies it there, so it can use only its argument).
 */
function setPageUserAgent(userAgent: string): void {
  const appVersion = userAgent.replace(/^Mozilla\//, "");
  Object.defineProperty(Navigator.prototype, "userAgent", { get: () => userAgent, configurable: true });
  Object.defineProperty(Navigator.prototype, "appVersion", { get: () => appVersion, configurable: true });
}

/**
 * Electron's own user agent, built from Bow's Chrome one the way Electron writes it, or "" if it cannot be.
 */
function electronUserAgent(): string {
  const chromeUserAgent = navigator.userAgent;
  if (chromeUserAgent.includes(" Electron/") || !chromeUserAgent.includes(SAFARI_TOKEN)) {
    return "";
  }
  return chromeUserAgent.replace(SAFARI_TOKEN, ` Electron/${process.versions.electron}${SAFARI_TOKEN}`);
}

/**
 * On Google's sign-in host, gives the page the name its requests carry. Main answers "none" for a Google frame inside
 * another site, which keeps Chrome's name in its requests and its scripts alike.
 */
function alignSignInUserAgent(): void {
  if (location.protocol !== "https:" || location.hostname !== SIGN_IN_HOST) {
    return;
  }
  const signInName: unknown = ipcRenderer.sendSync(SIGN_IN_NAME_CHANNEL);
  let userAgent = "";
  if (signInName === "safari") {
    userAgent = SAFARI_USER_AGENT;
  } else if (signInName === "electron") {
    userAgent = electronUserAgent();
  }
  if (userAgent === "") {
    return;
  }
  contextBridge.executeInMainWorld({ func: setPageUserAgent, args: [userAgent] });
}

alignSignInUserAgent();

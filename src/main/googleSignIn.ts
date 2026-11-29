/**
 * WHY this file exists:
 *   Google refuses to sign anyone in to a browser that says it is desktop Chrome but fails desktop Chrome's checks,
 *   which every Electron browser does, and serves Electron's own name an older-looking sign-in (signInUserAgent.ts
 *   has the measurements). Its sign-in pages therefore get Safari's name, under which the current sign-in let the user
 *   in: in the request headers (here, without Chromium's brand headers) and in the page's own scripts
 *   (googleSignInPreload.ts, which asks main which name to give, so both always say the same). Should Google refuse a
 *   sign-in anyway, that session goes back to Electron's own name for the rest of the run and the sign-in starts again
 *   where it began: at worst the user sees the older sign-in that worked before. Every other site keeps Chrome's name.
 *
 * Data source:
 *   Every request a web page session sends; every web page's navigations; Electron's own user agent (profiles.ts);
 *   the page helper's question on SIGN_IN_NAME_CHANNEL.
 *
 * Data flow:
 *   web page session created (profiles, private windows) → installGoogleSignIn()
 *   request → onBeforeSendHeaders → usesSignInUserAgent() → signInNameFor(session) → User-Agent and brand headers
 *   a page on accounts.google.com starts → googleSignInPreload.ts asks → answerSignInName() → navigator.userAgent
 *   a page reaches Google's refusal page → its session takes Electron's name → the sign-in's first address loads again
 */
import { app, ipcMain, session } from "electron";
import type { IpcMainEvent, Session, WebContents } from "electron";
import * as path from "node:path";
import { GOOGLE_SIGN_IN_SAFARI_USER_AGENT } from "../shared/settings";
import { getElectronUserAgent } from "./profiles";
import { isGoogleSignInAddress, isSignInRefusal, SIGN_IN_NAME_CHANNEL, usesSignInUserAgent, withoutClientHints } from "./signInUserAgent";
import type { SignInName } from "./signInUserAgent";

/** Our page helper's id among a session's preload scripts (check-extensions and check-google-sign-in look for it). */
export const GOOGLE_SIGN_IN_HELPER_ID = "bow-google-sign-in";

/** Sessions whose sign-in Google refused under Safari's name: they use Electron's name until Bow quits. */
const electronNameSessions = new WeakSet<Session>();

/** Where each page's current sign-in began, so it can start there again after a refusal. */
const signInStarts = new WeakMap<WebContents, string>();

/** The address each page's current navigation has reached through its redirects so far. */
const navigationAddresses = new WeakMap<WebContents, string>();

/**
 * Starts what every web page needs: the helper's question gets answered, and refusals are noticed. Once, at startup,
 * before the first page.
 */
export function initializeGoogleSignIn(): void {
  ipcMain.on(SIGN_IN_NAME_CHANNEL, answerSignInName);
  app.on("web-contents-created", (_event, contents) => {
    const isBowsOwnPage = contents.session === session.defaultSession;
    if (isBowsOwnPage) {
      return;
    }
    watchSignIn(contents);
  });
}

/**
 * Gives one web page session the sign-in name on Google's sign-in pages, in headers and scripts. Private windows get
 * it too: signing in to Google there is just as common.
 * The ad blocker uses onBeforeRequest; Electron keeps one listener per event, so onBeforeSendHeaders is ours alone.
 */
export function installGoogleSignIn(webSession: Session): void {
  webSession.webRequest.onBeforeSendHeaders((details, callback) => {
    // Service workers and prefetches belong to no page.
    const pageAddress = details.webContents?.getURL() ?? "";
    const isPageNavigation = details.resourceType === "mainFrame";
    const isSignInRequest = usesSignInUserAgent(details.url, isPageNavigation, pageAddress);
    if (!isSignInRequest) {
      callback({ requestHeaders: details.requestHeaders });
      return;
    }
    const signInName = signInNameFor(webSession);
    callback({ requestHeaders: signInHeaders(details.requestHeaders, signInName) });
  });
  const isHelperRegistered = webSession.getPreloadScripts().some((script) => script.id === GOOGLE_SIGN_IN_HELPER_ID);
  if (isHelperRegistered) {
    return;
  }
  webSession.registerPreloadScript({
    id: GOOGLE_SIGN_IN_HELPER_ID,
    type: "frame",
    filePath: path.join(__dirname, "..", "preload", "googleSignInPreload.js"),
  });
}

/**
 * Safari's name, unless Google refused a sign-in under it in this session.
 */
function signInNameFor(webSession: Session): SignInName {
  if (electronNameSessions.has(webSession)) {
    return "electron";
  }
  return "safari";
}

/**
 * A sign-in request's headers under that name: Safari's without Chromium's brand headers (Safari sends none), or
 * Electron's own user agent with the headers as they were (what worked since Bow 0.1.1).
 */
function signInHeaders(headers: Record<string, string>, signInName: SignInName): Record<string, string> {
  if (signInName === "safari") {
    const safariHeaders = withoutClientHints(headers);
    safariHeaders["User-Agent"] = GOOGLE_SIGN_IN_SAFARI_USER_AGENT;
    return safariHeaders;
  }
  const electronUserAgent = getElectronUserAgent();
  if (electronUserAgent !== "") {
    headers["User-Agent"] = electronUserAgent;
  }
  return headers;
}

/**
 * Answers the page helper: the sign-in name for a frame on Google's sign-in host under a sign-in page (the same pages
 * whose requests carry it, usesSignInUserAgent()), "none" for anything else. Pages cannot ask: the helper runs in an
 * isolated world, and only the name goes back.
 */
function answerSignInName(event: IpcMainEvent): void {
  const frame = event.senderFrame;
  const isWebPage = event.sender.session !== session.defaultSession;
  const isOnSignInHost = frame !== null && isGoogleSignInAddress(frame.url);
  const isUnderSignInPage = frame !== null && frame.top !== null && isGoogleSignInAddress(frame.top.url);
  if (!isWebPage || !isOnSignInHost || !isUnderSignInPage) {
    event.returnValue = "none";
    return;
  }
  event.returnValue = signInNameFor(event.sender.session);
}

/**
 * Remembers where a page's sign-in begins and notices when Google refuses it.
 */
function watchSignIn(contents: WebContents): void {
  contents.on("did-start-navigation", (details) => {
    if (!details.isMainFrame || details.isSameDocument) {
      return;
    }
    rememberSignInStart(contents, contents.getURL(), details.url);
    navigationAddresses.set(contents, details.url);
  });
  // A site's own sign-in link may redirect into Google's sign-in (example.org/login → accounts.google.com/o/oauth2/…).
  contents.on("did-redirect-navigation", (details) => {
    if (!details.isMainFrame) {
      return;
    }
    const previousAddress = navigationAddresses.get(contents) ?? contents.getURL();
    rememberSignInStart(contents, previousAddress, details.url);
    navigationAddresses.set(contents, details.url);
  });
  contents.on("did-navigate", (_event, address) => noticeRefusal(contents, address));
  contents.on("did-navigate-in-page", (_event, address, isMainFrame) => {
    if (isMainFrame) {
      noticeRefusal(contents, address);
    }
  });
}

/**
 * Notes where a sign-in begins: the first address on Google's sign-in host after one elsewhere (a link, a site's
 * redirect, a new popup). Google's own redirects inside the sign-in do not count: they name the flow they chose
 * (ServiceLogin → /v3/signin/identifier?flowName=GlifWebSignIn), and loading that again keeps that flow whatever name
 * Bow gives (measured 2026-11-29), where the first address lets Google choose again.
 */
function rememberSignInStart(contents: WebContents, fromAddress: string, toAddress: string): void {
  const isEnteringSignIn = isGoogleSignInAddress(toAddress) && !isGoogleSignInAddress(fromAddress);
  if (isEnteringSignIn) {
    signInStarts.set(contents, toAddress);
  }
}

/**
 * Google refused the sign-in: its session takes Electron's name from now on, and the sign-in starts again where it
 * began. Once only: a refusal under Electron's name is Google's last word and stays on screen.
 */
function noticeRefusal(contents: WebContents, address: string): void {
  if (!isSignInRefusal(address)) {
    return;
  }
  const webSession = contents.session;
  if (electronNameSessions.has(webSession)) {
    return;
  }
  electronNameSessions.add(webSession);
  const signInStart = signInStarts.get(contents);
  if (signInStart === undefined) {
    return;
  }
  // A navigation that replaces this one before it ends rejects the promise; nothing is lost then.
  contents.loadURL(signInStart).catch(() => undefined);
}

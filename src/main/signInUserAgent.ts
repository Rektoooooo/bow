/**
 * WHY this file exists:
 *   Bow presents itself as desktop Chrome (profiles.ts useChromeUserAgent), and Google refuses that name on its
 *   sign-in ("Couldn't sign you in. This browser or app may not be secure", rrk=46, Bow 0.1.1): Google then runs
 *   desktop Chrome's sign-in (flow "GlifWebSignIn"), whose checks a browser built on Electron fails. Electron's own
 *   name gets Google's lighter sign-in ("WebLiteSignIn", measured 2026-10-29), which works but looks years older.
 *   Safari's name gets the current sign-in, and Google let a real sign-in through in this engine (the user, two test
 *   windows, 2026-11-29; Firefox's name was refused once, then let through, so Safari's it is). So Google's sign-in
 *   pages get Safari's name, and a profile that Google refuses anyway falls back to Electron's for the rest of the run
 *   (googleSignIn.ts). These pure rules say which requests carry the sign-in name, what Google's refusal looks like,
 *   and which headers would contradict Safari's name. Every other site keeps the Chrome name.
 *
 * Data source:
 *   A request's address, whether it is a page's own navigation, the address of the page it belongs to; its headers.
 *
 * Data flow:
 *   googleSignIn.ts onBeforeSendHeaders → usesSignInUserAgent() → User-Agent header (and withoutClientHints())
 *   googleSignIn.ts navigation watch → isSignInRefusal() → that session's sign-in name becomes Electron's
 */

/** Google's sign-in host. Other Google sites (Gmail, YouTube) keep the Chrome user agent. */
export const GOOGLE_SIGN_IN_HOST = "accounts.google.com";

/**
 * The name Google's sign-in gets: Safari's (the current sign-in) or, after Google refused it in this session,
 * Electron's own (the lighter sign-in). The page helper asks for it and gets one of these, or "none" off the sign-in.
 */
export type SignInName = "safari" | "electron";

/** The page helper's question to main; it gets a SignInName or "none" back (googleSignIn.ts checks who asks). */
export const SIGN_IN_NAME_CHANNEL = "google-sign-in:name";

/** Where Google sends a sign-in it refuses: /v3/signin/rejected today, /signin/rejected in its older flow. */
const REFUSAL_PATH_END = "/signin/rejected";

/** Request headers Chromium adds with its own brand ("Chromium", "Google Chrome"); Safari sends none of them. */
const CLIENT_HINT_HEADER_START = "sec-ch-ua";

/**
 * True for an https address on Google's sign-in host (exactly that host, so "accounts.google.com.example" is not).
 */
export function isGoogleSignInAddress(address: string): boolean {
  let parsedAddress: URL;
  try {
    parsedAddress = new URL(address);
  } catch {
    return false;
  }
  return parsedAddress.protocol === "https:" && parsedAddress.hostname === GOOGLE_SIGN_IN_HOST;
}

/**
 * True when a request carries the sign-in name: a page's own navigation to Google's sign-in host, or anything a
 * sign-in page loads (its frames on that host too). A page leaving the sign-in host is Chrome again, even though the
 * tab still shows the sign-in page while that navigation starts. A Google frame or request inside another site keeps
 * Chrome's name, like that frame's scripts do (the page helper only acts under a sign-in page).
 * Examples: ("https://accounts.google.com/v3/signin", true, "https://mail.google.com/") → true;
 * ("https://ssl.gstatic.com/a.js", false, "https://accounts.google.com/v3/signin") → true;
 * ("https://mail.google.com/", true, "https://accounts.google.com/v3/signin") → false;
 * ("https://accounts.google.com/gsi/iframe", false, "https://example.org/") → false
 */
export function usesSignInUserAgent(requestAddress: string, isPageNavigation: boolean, pageAddress: string): boolean {
  if (isPageNavigation) {
    return isGoogleSignInAddress(requestAddress);
  }
  return isGoogleSignInAddress(pageAddress);
}

/**
 * True for the page Google shows when it refuses a sign-in.
 * Example: "https://accounts.google.com/v3/signin/rejected?rrk=46" → true
 */
export function isSignInRefusal(address: string): boolean {
  if (!isGoogleSignInAddress(address)) {
    return false;
  }
  const path = new URL(address).pathname;
  return path.endsWith(REFUSAL_PATH_END);
}

/**
 * The request headers without Chromium's brand headers (Sec-CH-UA, Sec-CH-UA-Platform, ...), which would contradict
 * Safari's name. A copy; the input stays as it was.
 */
export function withoutClientHints(headers: Record<string, string>): Record<string, string> {
  const kept: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    const isClientHint = name.toLowerCase().startsWith(CLIENT_HINT_HEADER_START);
    if (!isClientHint) {
      kept[name] = value;
    }
  }
  return kept;
}

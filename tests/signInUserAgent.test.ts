/**
 * WHY this file exists:
 *   Google's sign-in pages get another name than Bow's Chrome one (signInUserAgent.ts). These tests pin down which
 *   requests get it (the sign-in pages and what they load, never other sites, never a Google frame inside another site,
 *   never look-alike hosts), what counts as Google's refusal, and which headers go with Safari's name.
 *
 * Data source:
 *   Addresses and headers written by hand below.
 *
 * Data flow:
 *   address, page navigation or not, page address → usesSignInUserAgent() → true / false
 *   address → isSignInRefusal() → true / false; headers → withoutClientHints() → headers
 */
import { describe, expect, it } from "vitest";
import { isGoogleSignInAddress, isSignInRefusal, usesSignInUserAgent, withoutClientHints } from "../src/main/signInUserAgent";

const SIGN_IN_PAGE = "https://accounts.google.com/v3/signin/identifier?flowName=GlifWebSignIn";

describe("isGoogleSignInAddress", () => {
  it("accepts https pages on accounts.google.com only", () => {
    expect(isGoogleSignInAddress(SIGN_IN_PAGE)).toBe(true);
    expect(isGoogleSignInAddress("https://accounts.google.com/o/oauth2/v2/auth?client_id=x")).toBe(true);
    expect(isGoogleSignInAddress("http://accounts.google.com/")).toBe(false);
    expect(isGoogleSignInAddress("https://mail.google.com/")).toBe(false);
    expect(isGoogleSignInAddress("https://accounts.google.com.example.org/")).toBe(false);
    expect(isGoogleSignInAddress("https://example.org/?next=https://accounts.google.com/")).toBe(false);
    expect(isGoogleSignInAddress("")).toBe(false);
    expect(isGoogleSignInAddress("not an address")).toBe(false);
  });
});

describe("usesSignInUserAgent", () => {
  it("covers a page's navigation to the sign-in host, from anywhere", () => {
    expect(usesSignInUserAgent(SIGN_IN_PAGE, true, "https://mail.google.com/")).toBe(true);
    expect(usesSignInUserAgent(SIGN_IN_PAGE, true, "")).toBe(true);
  });

  it("covers everything a sign-in page loads, its own frames and other hosts too", () => {
    expect(usesSignInUserAgent("https://ssl.gstatic.com/accounts/script.js", false, SIGN_IN_PAGE)).toBe(true);
    expect(usesSignInUserAgent("https://play.google.com/log", false, SIGN_IN_PAGE)).toBe(true);
    expect(usesSignInUserAgent("https://accounts.google.com/RotateCookiesPage", false, SIGN_IN_PAGE)).toBe(true);
  });

  it("returns to Chrome when the page leaves the sign-in host", () => {
    expect(usesSignInUserAgent("https://mail.google.com/mail/", true, SIGN_IN_PAGE)).toBe(false);
  });

  it("leaves a Google frame or request inside another site on Chrome's name", () => {
    expect(usesSignInUserAgent("https://accounts.google.com/gsi/iframe/select", false, "https://example.org/")).toBe(false);
    expect(usesSignInUserAgent("https://accounts.google.com/ListAccounts", false, "https://www.youtube.com/")).toBe(false);
  });

  it("leaves every other site alone", () => {
    expect(usesSignInUserAgent("https://www.youtube.com/", true, "https://www.google.com/")).toBe(false);
    expect(usesSignInUserAgent("https://example.org/app.js", false, "https://example.org/")).toBe(false);
    expect(usesSignInUserAgent("https://example.org/app.js", false, "")).toBe(false);
  });
});

describe("isSignInRefusal", () => {
  it("recognizes Google's refusal page, today's and the older flow's", () => {
    expect(isSignInRefusal("https://accounts.google.com/v3/signin/rejected?rrk=46")).toBe(true);
    expect(isSignInRefusal("https://accounts.google.com/signin/rejected")).toBe(true);
  });

  it("ignores every other page", () => {
    expect(isSignInRefusal(SIGN_IN_PAGE)).toBe(false);
    expect(isSignInRefusal("https://accounts.google.com/v3/signin/challenge/pwd")).toBe(false);
    expect(isSignInRefusal("https://example.org/v3/signin/rejected")).toBe(false);
    expect(isSignInRefusal("http://accounts.google.com/v3/signin/rejected")).toBe(false);
    expect(isSignInRefusal("")).toBe(false);
  });
});

describe("withoutClientHints", () => {
  it("drops Chromium's brand headers in any spelling and keeps the rest", () => {
    const headers = {
      "User-Agent": "Chrome",
      "sec-ch-ua": '"Chromium";v="152"',
      "Sec-CH-UA-Platform": '"macOS"',
      "sec-ch-ua-mobile": "?0",
      Accept: "text/html",
      "Sec-Fetch-Mode": "navigate",
    };
    expect(withoutClientHints(headers)).toEqual({ "User-Agent": "Chrome", Accept: "text/html", "Sec-Fetch-Mode": "navigate" });
    expect(headers["sec-ch-ua"]).toBe('"Chromium";v="152"');
  });
});

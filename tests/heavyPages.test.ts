/**
 * WHY this file exists:
 *   Pins down which heavy page gets the reload notice (heavyPages.ts): only one that never sleeps (any other heavy page
 *   sleeps instead), the heaviest first, once per heavy spell, and again only after it shrank well under the mark.
 *
 * Data source:
 *   Page sizes and tab ids written by hand below.
 *
 * Data flow:
 *   sizes, pages that never sleep, offered pages → findHeavyPageToOffer() / keepOfferedWhileHeavy() → tab id / pages
 */
import { describe, expect, it } from "vitest";
import { findHeavyPageToOffer, keepOfferedWhileHeavy } from "../src/main/heavyPages";

const GIGABYTE_KILOBYTES = 1024 * 1024;
const MARK = 2 * GIGABYTE_KILOBYTES;
const RELEASE_MARK = GIGABYTE_KILOBYTES;

describe("findHeavyPageToOffer", () => {
  const pageKilobytes = new Map([
    ["twitch", 4.3 * GIGABYTE_KILOBYTES],
    ["youtube", 2.5 * GIGABYTE_KILOBYTES],
    ["github", 0.2 * GIGABYTE_KILOBYTES],
    ["background", 3 * GIGABYTE_KILOBYTES],
  ]);

  it("offers the heaviest page that never sleeps over the mark", () => {
    expect(findHeavyPageToOffer(pageKilobytes, ["github", "youtube", "twitch"], new Map(), MARK)).toBe("twitch");
  });

  it("never a page that may sleep: it sleeps instead", () => {
    expect(findHeavyPageToOffer(pageKilobytes, ["github"], new Map(), MARK)).toBeNull();
  });

  it("offers each heavy page once, then the next one", () => {
    expect(findHeavyPageToOffer(pageKilobytes, ["youtube", "twitch"], new Map([["twitch", RELEASE_MARK]]), MARK)).toBe("youtube");
    const bothOffered = new Map([["twitch", RELEASE_MARK], ["youtube", RELEASE_MARK]]);
    expect(findHeavyPageToOffer(pageKilobytes, ["youtube", "twitch"], bothOffered, MARK)).toBeNull();
  });

  it("ignores a page that has no measurement (asleep, closed, or sharing its process)", () => {
    expect(findHeavyPageToOffer(pageKilobytes, ["gone"], new Map(), MARK)).toBeNull();
  });
});

describe("keepOfferedWhileHeavy", () => {
  it("forgets a page under its mark again, asleep or closed, so it may be offered when it grows back", () => {
    const pageKilobytes = new Map([
      ["still-heavy", 3 * GIGABYTE_KILOBYTES],
      ["shrunk", 0.3 * GIGABYTE_KILOBYTES],
    ]);
    const offered = new Map([["still-heavy", RELEASE_MARK], ["shrunk", RELEASE_MARK], ["asleep", RELEASE_MARK]]);
    const kept = keepOfferedWhileHeavy(offered, pageKilobytes, ["still-heavy", "shrunk"]);
    expect([...kept.keys()]).toEqual(["still-heavy"]);
    expect(offered.size).toBe(3);
  });

  it("keeps a page that dipped just under the offer's mark, so a swinging page is not offered on every swing", () => {
    const dipped = new Map([["swinging", 1.9 * GIGABYTE_KILOBYTES]]);
    const offered = keepOfferedWhileHeavy(new Map([["swinging", RELEASE_MARK]]), dipped, ["swinging"]);
    expect([...offered.keys()]).toEqual(["swinging"]);
    const grownBack = new Map([["swinging", 2.1 * GIGABYTE_KILOBYTES]]);
    expect(findHeavyPageToOffer(grownBack, ["swinging"], offered, MARK)).toBeNull();
  });

  it("after a Reload, forgets a page at its first measuring under the offer's mark, even above the lower one", () => {
    const reloaded = new Map([["figma", MARK]]);
    expect(keepOfferedWhileHeavy(reloaded, new Map([["figma", 2.4 * GIGABYTE_KILOBYTES]]), ["figma"]).size).toBe(1);
    expect(keepOfferedWhileHeavy(reloaded, new Map([["figma", 1.3 * GIGABYTE_KILOBYTES]]), ["figma"]).size).toBe(0);
  });

  it("keeps an awake page that has no measurement for a moment (sharing its process)", () => {
    const offered = new Map([["sharing", RELEASE_MARK]]);
    expect(keepOfferedWhileHeavy(offered, new Map(), ["sharing"]).size).toBe(1);
    expect(keepOfferedWhileHeavy(offered, new Map(), []).size).toBe(0);
  });
});

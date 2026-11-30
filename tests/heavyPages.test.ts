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
    expect(findHeavyPageToOffer(pageKilobytes, ["github", "youtube", "twitch"], new Set(), MARK)).toBe("twitch");
  });

  it("never a page that may sleep: it sleeps instead", () => {
    expect(findHeavyPageToOffer(pageKilobytes, ["github"], new Set(), MARK)).toBeNull();
  });

  it("offers each heavy page once, then the next one", () => {
    expect(findHeavyPageToOffer(pageKilobytes, ["youtube", "twitch"], new Set(["twitch"]), MARK)).toBe("youtube");
    expect(findHeavyPageToOffer(pageKilobytes, ["youtube", "twitch"], new Set(["twitch", "youtube"]), MARK)).toBeNull();
  });

  it("ignores a page that has no measurement (asleep, closed, or sharing its process)", () => {
    expect(findHeavyPageToOffer(pageKilobytes, ["gone"], new Set(), MARK)).toBeNull();
  });
});

describe("keepOfferedWhileHeavy", () => {
  it("forgets a page that is under the lower mark again, asleep or closed, so it may be offered when it grows back", () => {
    const pageKilobytes = new Map([
      ["still-heavy", 3 * GIGABYTE_KILOBYTES],
      ["reloaded", 0.3 * GIGABYTE_KILOBYTES],
    ]);
    const offered = new Set(["still-heavy", "reloaded", "asleep"]);
    expect([...keepOfferedWhileHeavy(offered, pageKilobytes, RELEASE_MARK)]).toEqual(["still-heavy"]);
    expect(offered.size).toBe(3);
  });

  it("keeps a page that dipped just under the offer's mark, so a swinging page is not offered on every swing", () => {
    const dipped = new Map([["swinging", 1.9 * GIGABYTE_KILOBYTES]]);
    const offered = keepOfferedWhileHeavy(new Set(["swinging"]), dipped, RELEASE_MARK);
    expect([...offered]).toEqual(["swinging"]);
    const grownBack = new Map([["swinging", 2.1 * GIGABYTE_KILOBYTES]]);
    expect(findHeavyPageToOffer(grownBack, ["swinging"], offered, MARK)).toBeNull();
  });
});

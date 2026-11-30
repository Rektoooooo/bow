/**
 * WHY this file exists:
 *   Pins down which heavy page gets the reload notice (heavyPages.ts): only one in use (a heavy page in the background
 *   sleeps instead), the heaviest first, once per heavy spell, and again after it shrank and grew back.
 *
 * Data source:
 *   Page sizes and tab ids written by hand below.
 *
 * Data flow:
 *   sizes, pages in use, offered pages → findHeavyPageToOffer() / keepOfferedWhileHeavy() → tab id / pages
 */
import { describe, expect, it } from "vitest";
import { findHeavyPageToOffer, keepOfferedWhileHeavy } from "../src/main/heavyPages";

const GIGABYTE_KILOBYTES = 1024 * 1024;
const MARK = 2 * GIGABYTE_KILOBYTES;

describe("findHeavyPageToOffer", () => {
  const pageKilobytes = new Map([
    ["twitch", 4.3 * GIGABYTE_KILOBYTES],
    ["youtube", 2.5 * GIGABYTE_KILOBYTES],
    ["github", 0.2 * GIGABYTE_KILOBYTES],
    ["background", 3 * GIGABYTE_KILOBYTES],
  ]);

  it("offers the heaviest page in use over the mark", () => {
    expect(findHeavyPageToOffer(pageKilobytes, ["github", "youtube", "twitch"], new Set(), MARK)).toBe("twitch");
  });

  it("never a page that is not in use: it sleeps instead", () => {
    expect(findHeavyPageToOffer(pageKilobytes, ["github"], new Set(), MARK)).toBeNull();
  });

  it("offers each heavy page once, then the next one", () => {
    expect(findHeavyPageToOffer(pageKilobytes, ["youtube", "twitch"], new Set(["twitch"]), MARK)).toBe("youtube");
    expect(findHeavyPageToOffer(pageKilobytes, ["youtube", "twitch"], new Set(["twitch", "youtube"]), MARK)).toBeNull();
  });

  it("ignores a page in use that has no measurement (asleep or closed meanwhile)", () => {
    expect(findHeavyPageToOffer(pageKilobytes, ["gone"], new Set(), MARK)).toBeNull();
  });
});

describe("keepOfferedWhileHeavy", () => {
  it("forgets a page that is under the mark again, asleep or closed, so it may be offered when it grows back", () => {
    const pageKilobytes = new Map([
      ["still-heavy", 3 * GIGABYTE_KILOBYTES],
      ["reloaded", 0.3 * GIGABYTE_KILOBYTES],
    ]);
    const offered = new Set(["still-heavy", "reloaded", "asleep"]);
    expect([...keepOfferedWhileHeavy(offered, pageKilobytes, MARK)]).toEqual(["still-heavy"]);
    expect(offered.size).toBe(3);
  });
});

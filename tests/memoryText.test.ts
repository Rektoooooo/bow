/**
 * WHY this file exists:
 *   Memory must read the same in the Task Manager, a tab's tooltip and the heavy page notice (memoryText.ts).
 *
 * Data source:
 *   Numbers written by hand below.
 *
 * Data flow:
 *   megabytes → formatMemory() → text
 */
import { describe, expect, it } from "vitest";
import { formatMemory } from "../src/shared/memoryText";

describe("formatMemory", () => {
  it("whole megabytes below a gigabyte, one decimal of gigabytes above", () => {
    expect(formatMemory(0)).toBe("0 MB");
    expect(formatMemory(640)).toBe("640 MB");
    expect(formatMemory(1023)).toBe("1023 MB");
    expect(formatMemory(1024)).toBe("1.0 GB");
    expect(formatMemory(4403)).toBe("4.3 GB");
  });
});

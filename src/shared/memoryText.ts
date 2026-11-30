/**
 * WHY this file exists:
 *   Memory shows up in three places (Library › Task Manager, a tab's tooltip, the notice for a heavy page) and must read
 *   the same everywhere: "640 MB", "1.4 GB".
 *
 * Data source:
 *   A number of megabytes (Electron's getAppMetrics, in kilobytes, divided by KILOBYTES_PER_MEGABYTE).
 *
 * Data flow:
 *   overlay/library.ts, renderer/tabTooltipHover.ts, main/heavyPageNotice.ts → formatMemory(megabytes) → text
 *
 * Rules: pure.
 */

/** Electron measures memory in kilobytes (1024 bytes). */
export const KILOBYTES_PER_MEGABYTE = 1024;

const MEGABYTES_PER_GIGABYTE = 1024;

/**
 * Memory for people: whole megabytes below a gigabyte, gigabytes with one decimal above.
 * Examples: 640 → "640 MB"; 1434 → "1.4 GB"
 */
export function formatMemory(megabytes: number): string {
  if (megabytes < MEGABYTES_PER_GIGABYTE) {
    return `${megabytes} MB`;
  }
  return `${(megabytes / MEGABYTES_PER_GIGABYTE).toFixed(1)} GB`;
}

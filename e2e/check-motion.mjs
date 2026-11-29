// End-to-end check that layout changes move, not jump: hiding the sidebar (⌘S), showing it again, the hidden
// sidebar peeking in, Compact Mode with its toolbar peeking in from the top edge, and Focus Mode. The page view's place is sampled every few milliseconds while it moves; it must pass through
// in-between places and arrive where the layout says. The sidebar page's own card must move along (its grid column
// eases with the same duration). Also checks that a window resize does not animate.
// usage: npm run build && node e2e/check-motion.mjs      (uses a throwaway --user-data-dir)
import "./background.mjs";
import { _electron } from "playwright-core";
import { createRequire } from "node:module";
import * as fs from "node:fs";
import * as path from "node:path";

const appDir = path.resolve(import.meta.dirname, "..");
const outDir = process.env.E2E_OUTPUT_DIR || path.join(appDir, "e2e", "output");
const userDataDir = path.join(outDir, "user-data-motion");
fs.rmSync(userDataDir, { recursive: true, force: true });
fs.mkdirSync(userDataDir, { recursive: true });

/** Same values as shared/settings.ts. */
const SIDEBAR_WIDTH = 242;
const CARD_GAP = 7;
const CARD_INSET = 10;
const LAYOUT_MOTION_MS = 260;
const PEEK_HIDE_DELAY_MS = 250; // = PEEK_HIDE_DELAY_MS in src/renderer/sidebar.ts
const WINDOW_BUTTONS_SHOW_DELAY_MS = 40; // = WINDOW_BUTTONS_SHOW_DELAY_MS in shared/settings.ts
/** Where the traffic lights end: the close button at x 12 (mainWindows.ts) and three 14 pt buttons 6 pt apart. */
const TRAFFIC_LIGHTS_END = 12 + 3 * 14 + 2 * 6;
/** How far apart the card and the page may be, in the middle, while they slide together. Our choice: the samples of
 * the two processes are a few milliseconds apart, and the page covers up to 30 pt in one glide step early on. */
const TOOLBAR_IN_STEP_PT = 15;
const LIBRARY_COLUMN_WIDTH = 560; // = LIBRARY_COLUMN_WIDTH_PX
const TOOLBAR_HEIGHT = 32; // = TOOLBAR_HEIGHT_PX

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
}

const now = Date.now();
const tab = (id, url, title) => ({ kind: "tab", id, url, title, customTitle: null, faviconUrl: null, homeUrl: null, lastActiveAt: now, isMuted: false });
fs.writeFileSync(
  path.join(userDataDir, "browser-state.json"),
  JSON.stringify({
    version: 2,
    items: { "tab-a": tab("tab-a", "about:blank", "Blank"), "tab-b": tab("tab-b", "about:blank", "Second") },
    profiles: [{ id: "profile-default", name: "Default", favoriteIds: [] }],
    spaces: [{ id: "space-a", name: "Main", icon: "✦", theme: { colors: ["#000000"], appearance: "dark", grain: 0 }, profileId: "profile-default", pinnedIds: [], todayIds: ["tab-a", "tab-b"], isPinnedOpen: true }],
    activeSpaceId: "space-a",
    selectedTabIdBySpace: { "space-a": "tab-a" },
    archive: [],
    settings: { archiveAfterMs: 43200000, isSidebarVisible: true },
  }),
);

const app = await _electron.launch({
  executablePath: createRequire(import.meta.url)("electron"),
  args: [`--user-data-dir=${userDataDir}`, "--skip-welcome", appDir],
  timeout: 30000,
});
let sidebar;
while (!sidebar) {
  sidebar = app.windows().find((page) => page.url().endsWith("/renderer/index.html"));
  if (!sidebar) await new Promise((resolve) => setTimeout(resolve, 150));
}
await sidebar.waitForSelector(".space-title");
await sidebar.waitForTimeout(800);
const dispatch = (action) => sidebar.evaluate((value) => window.browserApi.dispatch(value), action);

/**
 * Runs a step and records the page view's x (main process) and the sidebar page's card x every few milliseconds.
 */
async function sampleWhile(step, durationMs) {
  await app.evaluate(({ BrowserWindow }, duration) => {
    const win = BrowserWindow.getAllWindows().find((candidate) => candidate.webContents.getURL().endsWith("/renderer/index.html"));
    const view = win.contentView.children.find((child) => child.webContents && child.webContents !== win.webContents && !child.webContents.getURL().includes("overlay"));
    globalThis.motionSamples = [];
    const started = Date.now();
    const timer = setInterval(() => {
      globalThis.motionSamples.push({ time: Date.now(), x: view.getBounds().x });
      if (Date.now() - started > duration) clearInterval(timer);
    }, 10);
  }, durationMs);
  const cardSamples = sidebar.evaluate((duration) => {
    return new Promise((resolve) => {
      const samples = [];
      const started = performance.now();
      const card = document.getElementById("card");
      const tick = () => {
        samples.push({ time: Date.now(), x: Math.round(card.getBoundingClientRect().x) });
        if (performance.now() - started < duration) requestAnimationFrame(tick);
        else resolve(samples);
      };
      requestAnimationFrame(tick);
    });
  }, durationMs);
  await step();
  const cards = await cardSamples;
  await sidebar.waitForTimeout(100);
  const views = await app.evaluate(() => globalThis.motionSamples);
  // Both sides stamp their samples with the wall clock, so a card place can be set beside the page's at that moment.
  return { views: views.map((sample) => sample.x), cards: cards.map((sample) => sample.x), timedViews: views, timedCards: cards };
}

/**
 * How far the card is from the page view at the same moments, for the moments the page is on its way from `low` to
 * `high` (at rest both agree anyway). The card's x equals the page view's x when they are in step.
 */
function gapsWhileMoving(motion, low, high) {
  const gaps = [];
  for (const card of motion.timedCards) {
    const nearestView = motion.timedViews.reduce((best, sample) => (Math.abs(sample.time - card.time) < Math.abs(best.time - card.time) ? sample : best));
    const isMoving = nearestView.x > low && nearestView.x < high;
    if (isMoving) {
      gaps.push(Math.abs(nearestView.x - card.x));
    }
  }
  return gaps;
}

const median = (values) => {
  const sorted = [...values].sort((first, second) => first - second);
  return sorted[Math.floor(sorted.length / 2)];
};

/** The distinct values a list passes through, in order. */
const distinct = (values) => values.filter((value, index) => index === 0 || value !== values[index - 1]);
const between = (values, low, high) => values.filter((value) => value > low && value < high);

const shownLeft = SIDEBAR_WIDTH + CARD_GAP;
const hiddenLeft = CARD_INSET;

// The pointer rests where the sidebar's own button is, as after clicking it to hide the sidebar.
await sidebar.mouse.move(100, 30);
const hiding = await sampleWhile(() => dispatch({ type: "setSidebarVisible", isVisible: false }), LAYOUT_MOTION_MS + 250);
const hidingViewSteps = between(distinct(hiding.views), hiddenLeft, shownLeft);
const hidingCardSteps = between(distinct(hiding.cards), hiddenLeft, shownLeft);
check("⌘S: the page glides left instead of jumping", hidingViewSteps.length >= 3 && hiding.views.at(-1) === hiddenLeft, `${distinct(hiding.views).join(" ")}`);
check("and the card in the sidebar page moves with it", hidingCardSteps.length >= 3 && hiding.cards.at(-1) === hiddenLeft, `${distinct(hiding.cards).join(" ")}`);
// The strip that reveals the hidden sidebar moves with the card on its way to the window's edge and passes under the
// resting pointer: that is not the pointer touching the edge, and it opened a peek right after the sidebar's button
// hid the sidebar (the user's recording, 2026-11-29).
const isPeekingAfterHiding = await sidebar.evaluate(() => document.body.classList.contains("sidebar-peeking"));
check("hiding it with the pointer resting where its button is opens no peek", !isPeekingAfterHiding);

const showing = await sampleWhile(() => dispatch({ type: "setSidebarVisible", isVisible: true }), LAYOUT_MOTION_MS + 250);
check("⌘S again: the page glides back", between(distinct(showing.views), hiddenLeft, shownLeft).length >= 3 && showing.views.at(-1) === shownLeft, `${distinct(showing.views).join(" ")}`);

await dispatch({ type: "setSidebarVisible", isVisible: false });
await sidebar.waitForTimeout(LAYOUT_MOTION_MS + 200);
// The strip that reveals the hidden sidebar: along the window's left edge, and outside the window's drag area.
// Electron applies drag and no-drag areas in page order (the last one over a point wins) and never reports a pointer
// in a draggable area to the page, so a strip under the draggable frame (.main-column) never revealed the sidebar
// with a real pointer (the user, 2026-11-27). A pointer sent through the DevTools protocol skips that, so the hover
// below could not catch it alone: the drag areas are worked out here the way Electron does.
const revealStrip = await sidebar.evaluate(() => {
  const isDraggableAt = (pointX, pointY) => {
    let isDraggable = false;
    for (const element of document.querySelectorAll("*")) {
      const style = getComputedStyle(element);
      const region = style.getPropertyValue("-webkit-app-region") || style.getPropertyValue("app-region");
      const box = element.getBoundingClientRect();
      const isOver = pointX >= box.left && pointX < box.right && pointY >= box.top && pointY < box.bottom;
      if (isOver && (region === "drag" || region === "no-drag")) {
        isDraggable = region === "drag";
      }
    }
    return isDraggable;
  };
  const strip = document.getElementById("reveal-edge").getBoundingClientRect();
  return {
    x: Math.round(strip.x),
    width: Math.round(strip.width),
    height: Math.round(strip.height),
    windowHeight: window.innerHeight,
    isStripDraggable: isDraggableAt(strip.x + strip.width / 2, strip.y + strip.height / 2),
    // The frame above the card still moves the window (so the drag areas were found at all).
    isFrameDraggable: isDraggableAt(window.innerWidth / 2, 4),
  };
});
check("the hidden sidebar's reveal strip lies along the window's left edge", revealStrip.x === 0 && revealStrip.width === CARD_INSET && revealStrip.height === revealStrip.windowHeight, JSON.stringify(revealStrip));
check("and is not part of the window's drag area, so the page hears the pointer there", revealStrip.isFrameDraggable && !revealStrip.isStripDraggable, JSON.stringify(revealStrip));
// The traffic lights come back with the peek. Showing them makes macOS lay them out at its own default place, 7 pt
// higher (the user's recording, 2026-11-29), so they must be placed again after they are shown. A test cannot see
// the native buttons, so this watches the calls that show and place them.
await app.evaluate(({ BrowserWindow }) => {
  const win = BrowserWindow.getAllWindows().find((candidate) => candidate.webContents.getURL().endsWith("/renderer/index.html"));
  globalThis.windowButtonCalls = [];
  const showOrHide = win.setWindowButtonVisibility.bind(win);
  const place = win.setWindowButtonPosition.bind(win);
  win.setWindowButtonVisibility = (isVisible) => {
    globalThis.windowButtonCalls.push({ call: `visible ${isVisible}`, time: Date.now() });
    showOrHide(isVisible);
  };
  win.setWindowButtonPosition = (position) => {
    globalThis.windowButtonCalls.push({ call: `placed ${JSON.stringify(position)}`, time: Date.now() });
    place(position);
  };
});
await sidebar.mouse.move(CARD_INSET / 2, revealStrip.height / 2);
const isPeekingOnHover = await sidebar.waitForFunction(() => document.body.classList.contains("sidebar-peeking"), null, { timeout: 3000 }).then(() => true).catch(() => false);
check("pointing at the window's left edge reveals the hidden sidebar", isPeekingOnHover);
await sidebar.waitForTimeout(WINDOW_BUTTONS_SHOW_DELAY_MS + 150);
const windowButtonCalls = (await app.evaluate(() => globalThis.windowButtonCalls)).map((entry) => entry.call);
const configuredButtonPosition = await app.evaluate(({ BrowserWindow }) => {
  const win = BrowserWindow.getAllWindows().find((candidate) => candidate.webContents.getURL().endsWith("/renderer/index.html"));
  return JSON.stringify(win.getWindowButtonPosition());
});
const shownAt = windowButtonCalls.indexOf("visible true");
const isPlacedAfterShowing = shownAt !== -1 && windowButtonCalls[shownAt + 1] === `placed ${configuredButtonPosition}`;
check("its traffic lights are placed again right after they show, at the window's own position", isPlacedAfterShowing, windowButtonCalls.join(", "));
// A pointer pushed against the screen's edge can end up just outside the window (macOS's tiling leaves a margin): the
// sidebar stays, instead of hiding and coming back each time the pointer slips in and out (the user's recording).
await sidebar.waitForTimeout(LAYOUT_MOTION_MS + 100);
await sidebar.mouse.move(-4, revealStrip.height / 2);
await sidebar.waitForTimeout(PEEK_HIDE_DELAY_MS + 450);
const isPeekingPastLeftEdge = await sidebar.evaluate(() => document.body.classList.contains("sidebar-peeking"));
check("the pointer going past the window's left edge keeps it", isPeekingPastLeftEdge);
// macOS keeps a few points inside a window's edge for resizing: a pointer there is gone for the page, which hears it
// leave a few points inside its left edge. That keeps the peek as well; it closed it (the user's recording,
// 2026-11-29). The pointer is outside already, so the page hears no more from it, as there; the leave is sent the
// way macOS's would arrive.
await sidebar.evaluate(() => document.documentElement.dispatchEvent(new MouseEvent("mouseleave", { clientX: 6, clientY: 300 })));
await sidebar.waitForTimeout(PEEK_HIDE_DELAY_MS + 450);
const isPeekingAfterInsideLeave = await sidebar.evaluate(() => document.body.classList.contains("sidebar-peeking"));
check("and so does a leave a few points inside it, in macOS's resize border", isPeekingAfterInsideLeave);
await sidebar.mouse.move(CARD_INSET / 2, revealStrip.height / 2);
// Moving the pointer away, right of the sidebar, hides it again after a short delay.
await sidebar.mouse.move(revealStrip.height, revealStrip.height / 2);
const isHiddenAfterLeaving = await sidebar.waitForFunction(() => !document.body.classList.contains("sidebar-peeking"), null, { timeout: 3000 }).then(() => true).catch(() => false);
check("and moving the pointer away hides it again", isHiddenAfterLeaving);
await sidebar.waitForTimeout(LAYOUT_MOTION_MS + 200);
const peeking = await sampleWhile(() => dispatch({ type: "setSidebarPeek", isPeeking: true }), LAYOUT_MOTION_MS + 250);
check("the hidden sidebar peeking in slides the page aside smoothly", between(distinct(peeking.views), hiddenLeft, hiddenLeft + SIDEBAR_WIDTH).length >= 3 && peeking.views.at(-1) === hiddenLeft + SIDEBAR_WIDTH, `${distinct(peeking.views).join(" ")}`);
// The card's toolbar starts with the page instead of after it: the sidebar page heard of the peek only with the 50 ms
// runtime push, so the toolbar stood still while the page slid and trailed it by up to 116 pt (the user's recording,
// 2026-11-29; the median gap was about 70 pt then, 2 to 3 pt in step).
const peekGaps = gapsWhileMoving(peeking, hiddenLeft, hiddenLeft + SIDEBAR_WIDTH);
check("and the card's toolbar keeps up with the page instead of trailing it", peekGaps.length >= 3 && median(peekGaps) <= TOOLBAR_IN_STEP_PT, `median ${median(peekGaps)} pt of ${peekGaps.join(" ")}`);
// The traffic lights are native and show in an instant: they sat on the card's toolbar for a frame or two while the
// panel was still on its way (the user's recording, 2026-11-29). When they show, the card must be clear of them.
const lightsShown = (await app.evaluate(() => globalThis.windowButtonCalls)).filter((entry) => entry.call === "visible true").at(-1);
const cardWhenLightsShow = lightsShown === undefined ? undefined : peeking.timedCards.reduce((best, sample) => (Math.abs(sample.time - lightsShown.time) < Math.abs(best.time - lightsShown.time) ? sample : best));
check("its traffic lights show once the card has slid out from under them", cardWhenLightsShow !== undefined && cardWhenLightsShow.x >= TRAFFIC_LIGHTS_END, `card at ${cardWhenLightsShow?.x ?? "?"} pt when the lights showed; they end at ${TRAFFIC_LIGHTS_END}`);
// The card (and its toolbar) goes along at its full width: it used to fall into the hidden sidebar's empty grid
// column and shrink to nothing, so the page had no toolbar while the sidebar peeked.
const peekingCard = await sidebar.evaluate(() => {
  const card = document.getElementById("card").getBoundingClientRect();
  const toolbar = document.querySelector(".toolbar").getBoundingClientRect();
  return { cardX: Math.round(card.x), cardWidth: Math.round(card.width), toolbarWidth: Math.round(toolbar.width), windowWidth: window.innerWidth };
});
const fullCardWidth = peekingCard.windowWidth - 2 * CARD_INSET;
check("and the card with its toolbar slides with it, keeping its width", peekingCard.cardX === hiddenLeft + SIDEBAR_WIDTH && peekingCard.cardWidth === fullCardWidth && peekingCard.toolbarWidth === fullCardWidth, JSON.stringify(peekingCard));
await dispatch({ type: "setSidebarPeek", isPeeking: false });
await sidebar.waitForTimeout(LAYOUT_MOTION_MS + 200);
await dispatch({ type: "setSidebarVisible", isVisible: true });
await sidebar.waitForTimeout(LAYOUT_MOTION_MS + 200);

// Compact Mode (⌥⌘S): sidebar and toolbar hidden, the page at the card's top-left inset. Pointing at the window's top
// edge slides the toolbar in (the page moves down without resizing); moving down onto the page slides it out again.
// Focus Mode (⇧⌘F): the page fills the window; leaving it brings Compact Mode's layout back.
const pageBounds = () =>
  app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((candidate) => candidate.webContents.getURL().endsWith("/renderer/index.html"));
    const view = win.contentView.children.find((child) => child.webContents && child.webContents !== win.webContents && !child.webContents.getURL().includes("overlay") && !child.webContents.getURL().startsWith("file:"));
    const [width, height] = win.getContentSize();
    return { ...view.getBounds(), windowWidth: width, windowHeight: height };
  });
await dispatch({ type: "toggleCompactMode" });
await sidebar.waitForTimeout(LAYOUT_MOTION_MS + 300);
const compact = await pageBounds();
const compactToolbarShown = await sidebar.evaluate(() => getComputedStyle(document.querySelector(".toolbar")).display !== "none");
check("Compact Mode hides the sidebar and the toolbar: the page starts at the card's top-left inset", compact.x === CARD_INSET && compact.y === CARD_INSET && !compactToolbarShown, `${JSON.stringify(compact)} toolbar ${compactToolbarShown}`);
const edgeX = Math.round(compact.windowWidth / 2);
await sidebar.mouse.move(edgeX, CARD_INSET + 200);
await sidebar.mouse.move(edgeX, 3);
await sidebar.waitForTimeout(LAYOUT_MOTION_MS + 300);
const toolbarPeeking = await pageBounds();
const peekingToolbar = await sidebar.evaluate(() => {
  const toolbar = document.querySelector(".toolbar").getBoundingClientRect();
  return { top: Math.round(toolbar.top), height: Math.round(toolbar.height) };
});
check(
  "pointing at the top edge slides the toolbar in and the page down, without resizing it",
  toolbarPeeking.y === CARD_INSET + TOOLBAR_HEIGHT && toolbarPeeking.height === compact.height && peekingToolbar.top === CARD_INSET && peekingToolbar.height >= TOOLBAR_HEIGHT - 1,
  `${JSON.stringify(toolbarPeeking)} toolbar ${JSON.stringify(peekingToolbar)}`,
);
await sidebar.mouse.move(edgeX, CARD_INSET + TOOLBAR_HEIGHT + 200);
await sidebar.waitForTimeout(LAYOUT_MOTION_MS + 600);
const toolbarGone = await pageBounds();
check("moving down onto the page slides it out again", toolbarGone.y === CARD_INSET, JSON.stringify(toolbarGone));
const enteringFocus = await sampleWhile(() => dispatch({ type: "toggleFocusMode" }), LAYOUT_MOTION_MS + 250);
const focus = await pageBounds();
check("Focus Mode: the page fills the window, gliding there", focus.x === 0 && focus.y === 0 && focus.width === focus.windowWidth && focus.height === focus.windowHeight && distinct(enteringFocus.views).length >= 3, `${JSON.stringify(focus)} / ${distinct(enteringFocus.views).join(" ")}`);
await sidebar.mouse.move(edgeX, 3);
await sidebar.waitForTimeout(LAYOUT_MOTION_MS + 200);
check("and nothing peeks in Focus Mode", (await pageBounds()).y === 0);
await dispatch({ type: "toggleFocusMode" });
await sidebar.waitForTimeout(LAYOUT_MOTION_MS + 300);
const leftFocus = await pageBounds();
await dispatch({ type: "toggleCompactMode" });
await sidebar.waitForTimeout(LAYOUT_MOTION_MS + 300);
const normalAgain = await pageBounds();
check("leaving Focus Mode, then Compact Mode, brings each layout back", leftFocus.x === CARD_INSET && leftFocus.y === CARD_INSET && normalAgain.x === shownLeft && normalAgain.y === CARD_INSET + TOOLBAR_HEIGHT, `${JSON.stringify(leftFocus)} / ${JSON.stringify(normalAgain)}`);

// The Library takes the sidebar column, like Arc's: the page glides aside to make room for it, and back when it closes.
const libraryLeft = LIBRARY_COLUMN_WIDTH + CARD_GAP;
const openingLibrary = await sampleWhile(() => dispatch({ type: "openLibrary" }), LAYOUT_MOTION_MS + 250);
const libraryViewSteps = between(distinct(openingLibrary.views), shownLeft, libraryLeft);
check("opening the Library glides the page aside for its column, the card with it", libraryViewSteps.length >= 3 && openingLibrary.views.at(-1) === libraryLeft && openingLibrary.cards.at(-1) === libraryLeft, `${distinct(openingLibrary.views).join(" ")} / ${distinct(openingLibrary.cards).join(" ")}`);
const overlayPage = app.windows().find((candidate) => candidate.url().endsWith("/overlay/overlay.html"));
const closingLibrary = await sampleWhile(() => overlayPage.evaluate(() => window.overlayApi.close()), LAYOUT_MOTION_MS + 250);
check("closing it glides the page back", between(distinct(closingLibrary.views), shownLeft, libraryLeft).length >= 3 && closingLibrary.views.at(-1) === shownLeft, distinct(closingLibrary.views).join(" "));

// A split: the page already on screen glides from the full card to its half.
const widths = [];
await app.evaluate(() => {
  globalThis.widthSamples = [];
});
await app.evaluate(({ BrowserWindow }, duration) => {
  const win = BrowserWindow.getAllWindows().find((candidate) => candidate.webContents.getURL().endsWith("/renderer/index.html"));
  const view = win.contentView.children.find((child) => child.webContents && child.webContents !== win.webContents && !child.webContents.getURL().includes("overlay"));
  const started = Date.now();
  const timer = setInterval(() => {
    globalThis.widthSamples.push(view.getBounds().width);
    if (Date.now() - started > duration) clearInterval(timer);
  }, 10);
}, LAYOUT_MOTION_MS + 250);
await dispatch({ type: "splitTabs", firstTabId: "tab-a", secondTabId: "tab-b" });
await sidebar.waitForTimeout(LAYOUT_MOTION_MS + 350);
widths.push(...(await app.evaluate(() => globalThis.widthSamples)));
const distinctWidths = distinct(widths);
check("making a split glides the page to its half", distinctWidths.length >= 4 && distinctWidths.at(-1) < distinctWidths[0], distinctWidths.join(" "));

const resizing = await sampleWhile(
  () =>
    app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((candidate) => candidate.webContents.getURL().endsWith("/renderer/index.html"));
      const [width, height] = win.getContentSize();
      win.setContentSize(width - 100, height);
    }),
  150,
);
check("a window resize does not animate the page", distinct(resizing.views).length <= 2, `${distinct(resizing.views).join(" ")}`);

await app.close();
const failed = results.filter((result) => !result.ok).length;
console.log(`\n${results.length - failed}/${results.length} motion checks passed.`);
process.exit(failed === 0 ? 0 : 1);

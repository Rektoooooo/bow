// End-to-end check of pages with unsaved changes: a page whose beforeunload asks to stay once the user typed (an
// editor, a half-filled form). Electron cancels such an unload without a word unless someone answers its
// will-prevent-unload event, so ⌘R, the heavy page notice's Reload, a typed address, Back and the page's own links did
// nothing, and a sign-in popup with typing in it could not be closed and kept ⌘Q from quitting (tried 2026-11-30).
// Now (src/main/beforeUnload.ts) a native sheet asks "Leave …?" on the window that holds the page:
// - Stay keeps the page as it is, typing included; Leave lets ⌘R, the heavy page's Reload (on screen and off), ⌘L,
//   a link in the page and Back go on, in a tab, a Peek, a Little Window and a popup, each asked on its own window;
// - pages Bow closes itself are not asked and their beforeunload never runs: closing a tab, a Peek or a Little Window,
//   putting a tab to sleep, quitting with a tab that has unsaved changes;
// - a Peek that became a tab asks once, not twice;
// - a link clicked in a pinned tab still opens a Peek when Leave is answered slowly (the sheet comes between the click
//   and the navigation), and the pinned page keeps its typing;
// - quitting with such a popup asks nothing either: Bow quits (a Stay would leave it half quit); after a quit that
//   another window cancelled, a tab with unsaved changes still asks;
// - nothing of this made the main process log an error.
// The sheet is replaced here by a stand-in that records where it was asked and answers as told (a real sheet waits
// for a click). Pages come from a local server that counts their loads and the beforeunload events they report.
// usage: npm run build && node e2e/check-before-unload.mjs      (uses a throwaway --user-data-dir)
import "./background.mjs";
import { _electron } from "playwright-core";
import { createRequire } from "node:module";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";

const appDir = path.resolve(import.meta.dirname, "..");
const outDir = process.env.E2E_OUTPUT_DIR || path.join(appDir, "e2e", "output");
const mainFolder = path.join(appDir, "dist", "node", "main");
const userDataDir = path.join(outDir, "user-data-before-unload");
fs.rmSync(userDataDir, { recursive: true, force: true });

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
}
const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
async function waitFor(description, condition, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await condition()) return true;
    await pause(100);
  }
  console.log(`  (timed out waiting for: ${description})`);
  return false;
}

// ---------- The pages ----------
// /editor?n=<name>: a text field; once something is typed in it, beforeunload asks to stay. Each load and each
// beforeunload is counted per name (a beacon reaches the server even while the page goes away).
// /elsewhere: a plain page, with a link to another editor.
const TYPED_TEXT = "unsaved words";
const loadCounts = new Map();
const beforeUnloadNames = [];
const server = http.createServer((request, response) => {
  const url = new URL(request.url, "http://localhost");
  const name = url.searchParams.get("n") ?? "";
  if (url.pathname === "/beacon") {
    beforeUnloadNames.push(name);
    response.end("");
    return;
  }
  response.setHeader("content-type", "text/html");
  if (url.pathname === "/editor") {
    loadCounts.set(name, (loadCounts.get(name) ?? 0) + 1);
    response.end(`<!doctype html><title>Editor ${name}</title>
<textarea id="text"></textarea><a id="link" href="/elsewhere?from=${name}">Elsewhere</a>
<script>
  let hasUnsavedChanges = false;
  document.getElementById("text").addEventListener("input", () => { hasUnsavedChanges = true; });
  addEventListener("beforeunload", (event) => {
    navigator.sendBeacon("/beacon?n=${name}");
    if (hasUnsavedChanges) { event.preventDefault(); event.returnValue = ""; }
  });
</script>`);
    return;
  }
  response.end(`<!doctype html><title>Elsewhere</title><p>Elsewhere ${url.search}</p><a id="to-editor" href="/editor?n=back">Editor</a>`);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const loadsOf = (name) => loadCounts.get(name) ?? 0;
const beforeUnloadCount = (name) => beforeUnloadNames.filter((candidate) => candidate === name).length;

// ---------- The app ----------
const app = await _electron.launch({
  executablePath: createRequire(import.meta.url)("electron"),
  args: [`--user-data-dir=${userDataDir}`, "--skip-welcome", appDir],
  timeout: 30000,
});
let mainOutput = "";
app.process().stdout.on("data", (chunk) => {
  mainOutput += chunk.toString();
});
app.process().stderr.on("data", (chunk) => {
  mainOutput += chunk.toString();
});
let sidebar = null;
for (let attempt = 0; attempt < 150 && sidebar === null; attempt++) {
  sidebar = app.windows().find((candidate) => candidate.url().endsWith("/renderer/index.html")) ?? null;
  if (sidebar === null) await pause(200);
}
await sidebar.waitForSelector(".space-title");
const overlay = app.windows().find((candidate) => candidate.url().includes("/overlay/overlay.html"));
const dispatch = (action) => sidebar.evaluate((value) => window.browserApi.dispatch(value), action);
const getState = () => sidebar.evaluate(() => window.browserApi.getState());
const selectedTabId = async () => {
  const state = await getState();
  return state.selectedTabIdBySpace[state.activeSpaceId];
};
const requireMain = (name, run, argument) =>
  app.evaluate((_electron, { modulePath, code, argumentValue }) => new Function("module", "argument", code)(process.mainModule.require(modulePath), argumentValue), {
    modulePath: path.join(mainFolder, `${name}.js`),
    code: `return (${run.toString()})(module, argument);`,
    argumentValue: argument,
  });

// The sheet's stand-in: records the window it was put on and what it said, prints it (so a sheet during quitting is
// seen too), and answers with globalThis.leaveAnswer (0 Leave, 1 Stay) after globalThis.leaveDelayMs. Errors in the
// main process are printed too.
const LEAVE = 0;
const STAY = 1;
await app.evaluate(({ dialog }) => {
  const printError = (error) => console.log(`MAIN-ERROR ${String(error && error.stack ? error.stack : error).split("\n").slice(0, 3).join(" | ")}`);
  process.on("uncaughtException", printError);
  process.on("unhandledRejection", printError);
  globalThis.leaveSheets = [];
  globalThis.leaveAnswer = 1;
  globalThis.leaveDelayMs = 0;
  dialog.showMessageBoxSync = (...parts) => {
    // A person reads the sheet before answering, and the main process waits meanwhile, as with the real sheet.
    const answerAt = Date.now() + globalThis.leaveDelayMs;
    while (Date.now() < answerAt) {
      // waiting, like the sheet
    }
    const options = parts.at(-1);
    const window = parts.length > 1 ? parts[0] : null;
    const sheet = { windowUrl: window?.webContents.getURL() ?? null, message: options.message, detail: options.detail, buttons: options.buttons };
    globalThis.leaveSheets.push(sheet);
    console.log(`LEAVE-SHEET ${JSON.stringify(sheet)}`);
    return globalThis.leaveAnswer;
  };
});
const answerWith = (answer) => app.evaluate((_electron, value) => {
  globalThis.leaveAnswer = value;
}, answer);
const sheets = () => app.evaluate(() => globalThis.leaveSheets);
const lastSheet = async () => (await sheets()).at(-1) ?? null;
const isMainWindowSheet = (sheet) => sheet?.windowUrl?.endsWith("/renderer/index.html") === true;

async function findPage(addressPart) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const found = app.windows().find((candidate) => candidate.url().includes(addressPart));
    if (found) return found;
    await pause(150);
  }
  throw new Error(`No page at ${addressPart}`);
}
// Types into the editor like a user: Chromium asks before leaving only a page the user has interacted with.
async function typeInto(name) {
  const page = await findPage(`n=${name}`);
  await page.waitForSelector("#text");
  await page.click("#text");
  await page.keyboard.type(TYPED_TEXT);
  return page;
}
const typedTextOf = async (name) => (await findPage(`n=${name}`)).evaluate(() => document.getElementById("text").value);
const addressesOnServer = () =>
  app.evaluate(({ webContents }, wanted) => webContents.getAllWebContents().map((contents) => contents.getURL()).filter((url) => url.startsWith(wanted)), origin);
const hasPageAt = async (addressPart) => (await addressesOnServer()).some((url) => url.includes(addressPart));
// Presses an item of the app menu, as its shortcut does (⌘R is "Reload Page", ⌘[ "Back"): with a Peek open they act
// on the Peek's page.
const pressMenuItem = (label) =>
  app.evaluate(({ Menu }, wanted) => {
    const find = (items) => {
      for (const item of items) {
        if (item.label === wanted) return item;
        const inside = item.submenu ? find(item.submenu.items) : null;
        if (inside) return inside;
      }
      return null;
    };
    find(Menu.getApplicationMenu().items)?.click();
  }, label);
// Runs a script in a page as a user gesture, like a click (Playwright's own click waits for the navigation it starts).
const runInPage = (addressPart, script) =>
  app.evaluate(({ webContents }, [wanted, code]) => webContents.getAllWebContents().find((contents) => contents.getURL().includes(wanted))?.executeJavaScript(code, true), [addressPart, script]);

// ---------- 1. ⌘R in a tab: Stay, then Leave ----------
await dispatch({ type: "openTab", typedText: `${origin}/editor?n=tab` });
await findPage("n=tab");
await waitFor("the editor to load", () => loadsOf("tab") === 1);
const editorTabId = await selectedTabId();
await typeInto("tab");
await answerWith(STAY);
await pressMenuItem("Reload Page");
await waitFor("a sheet", async () => (await sheets()).length === 1);
await pause(800);
const staySheet = await lastSheet();
check("⌘R on a page with unsaved changes asks instead of doing nothing", (await sheets()).length === 1, JSON.stringify(await sheets()));
check("on the main window that shows the tab", isMainWindowSheet(staySheet), staySheet?.windowUrl);
check("naming the page, with Leave and Stay", staySheet?.message === "Leave “Editor tab”?" && staySheet?.detail === "Changes you made may not be saved." && JSON.stringify(staySheet?.buttons) === '["Leave","Stay"]', JSON.stringify(staySheet));
check("Stay: the page stays, not loaded again", loadsOf("tab") === 1, String(loadsOf("tab")));
check("with the typing still there", (await typedTextOf("tab")) === TYPED_TEXT, await typedTextOf("tab"));

await answerWith(LEAVE);
await pressMenuItem("Reload Page");
const reloadedOnLeave = await waitFor("the reload", () => loadsOf("tab") === 2);
check("Leave: ⌘R reloads the page", reloadedOnLeave && (await sheets()).length === 2, `${loadsOf("tab")} loads, ${(await sheets()).length} sheets`);
await waitFor("the new page", async () => (await typedTextOf("tab").catch(() => null)) === "");
check("and the typing is gone with it", (await typedTextOf("tab")) === "");

// ---------- 2. The heavy page notice's Reload, on screen and off ----------
const offerHeavyNotice = (tabId, kilobytes) =>
  app.evaluate((_electron, { modulePath, id, size }) => process.mainModule.require(modulePath).offerHeavyPageNotice(new Map([[id, size]]), [id]), {
    modulePath: path.join(mainFolder, "heavyPageNotice.js"),
    id: tabId,
    size: kilobytes,
  });
async function clickHeavyNoticeReload() {
  await sidebar.waitForSelector("#sidebar-notice:not([hidden])", { timeout: 3000 }).catch(() => undefined);
  const noticeText = await sidebar.textContent("#sidebar-notice .sidebar-notice-text").catch(() => null);
  await sidebar.click("#sidebar-notice .sidebar-notice-button");
  return noticeText;
}
const THREE_GIGABYTES = 3 * 1024 * 1024;
const ONE_AND_A_HALF_GIGABYTES = 1.5 * 1024 * 1024;
await typeInto("tab");
await offerHeavyNotice(editorTabId, THREE_GIGABYTES);
const onScreenNotice = await clickHeavyNoticeReload();
const heavyReloaded = await waitFor("the heavy page's reload", () => loadsOf("tab") === 3);
check("the heavy page notice's Reload asks, and Leave reloads the page", heavyReloaded && (await sheets()).length === 3 && isMainWindowSheet(await lastSheet()), `${onScreenNotice}: ${loadsOf("tab")} loads, ${(await sheets()).length} sheets`);

// Off screen: another tab is selected, the editor stays awake (in use for the notice). A reloaded page is offered again
// only after a measuring under the offer's mark (heavyPageNotice.ts), hence the 1.5 GB first.
await waitFor("the new page", async () => (await typedTextOf("tab").catch(() => null)) === "");
await typeInto("tab");
await dispatch({ type: "openTab", typedText: `${origin}/elsewhere?n=front` });
await waitFor("the other tab", () => hasPageAt("n=front"));
const isEditorOnScreen = await requireMain("tabViews", (module, id) => module.findWindowShowingTab(id) !== null, editorTabId);
await offerHeavyNotice(editorTabId, ONE_AND_A_HALF_GIGABYTES);
await offerHeavyNotice(editorTabId, THREE_GIGABYTES);
const offScreenNotice = await clickHeavyNoticeReload();
const offScreenReloaded = await waitFor("the off-screen page's reload", () => loadsOf("tab") === 4);
const offScreenSheet = await lastSheet();
check(
  "for a tab off screen it asks on the focused main window, naming the page, and Leave reloads it",
  !isEditorOnScreen && offScreenReloaded && (await sheets()).length === 4 && isMainWindowSheet(offScreenSheet) && offScreenSheet?.message === "Leave “Editor tab”?",
  `${offScreenNotice}: on screen ${isEditorOnScreen}, ${loadsOf("tab")} loads, ${JSON.stringify(offScreenSheet)}`,
);

// ---------- 3. ⌘L, a link in the page, Back ----------
await dispatch({ type: "selectTab", tabId: editorTabId });
await waitFor("the editor on screen", () => requireMain("tabViews", (module, id) => module.findWindowShowingTab(id) !== null, editorTabId));
await waitFor("the new page", async () => (await typedTextOf("tab").catch(() => null)) === "");
await typeInto("tab");
await dispatch({ type: "openCommandBar", mode: "editUrl" });
await overlay.waitForSelector(".command-input", { timeout: 5000 });
await overlay.fill(".command-input", `${origin}/elsewhere?from=address-bar`);
await overlay.waitForTimeout(400);
await overlay.press(".command-input", "Enter");
const typedAddressOpened = await waitFor("the typed address", () => hasPageAt("from=address-bar"));
check("⌘L asks, and Leave goes to the typed address", typedAddressOpened && (await sheets()).length === 5, `${JSON.stringify(await addressesOnServer())}, ${(await sheets()).length} sheets`);

await pressMenuItem("Back");
await waitFor("back to the editor", () => hasPageAt("n=tab"));
await typeInto("tab");
await runInPage("n=tab", "document.getElementById('link').click()");
const linkFollowed = await waitFor("the link", () => hasPageAt("from=tab"));
check("a link in the page asks, and Leave follows it", linkFollowed && (await sheets()).length === 6, `${JSON.stringify(await addressesOnServer())}, ${(await sheets()).length} sheets`);

await runInPage("from=tab", "document.getElementById('to-editor').click()");
await waitFor("the second editor", () => hasPageAt("n=back"));
await typeInto("back");
await pressMenuItem("Back");
const wentBack = await waitFor("back", async () => (await hasPageAt("from=tab")) && !(await hasPageAt("n=back")));
check("Back asks, and Leave goes back", wentBack && (await sheets()).length === 7, `${JSON.stringify(await addressesOnServer())}, ${(await sheets()).length} sheets`);

// ---------- 4. Pages Bow closes itself: no sheet, no beforeunload ----------
await dispatch({ type: "openTab", typedText: `${origin}/editor?n=close` });
await waitFor("the editor to close", () => loadsOf("close") === 1);
const closingTabId = await selectedTabId();
await typeInto("close");
await dispatch({ type: "closeTab", tabId: closingTabId });
await waitFor("the tab's page to go", async () => !(await hasPageAt("n=close")));
await pause(800);
check("closing a tab with unsaved changes asks nothing and closes it", !(await hasPageAt("n=close")) && (await sheets()).length === 7, `${(await sheets()).length} sheets`);
check("its beforeunload does not run (unchanged: Bow closes pages without asking them)", beforeUnloadCount("close") === 0, String(beforeUnloadCount("close")));

await dispatch({ type: "openTab", typedText: `${origin}/editor?n=sleep` });
await waitFor("the editor to sleep", () => loadsOf("sleep") === 1);
const sleepingTabId = await selectedTabId();
await typeInto("sleep");
await dispatch({ type: "selectTab", tabId: editorTabId });
await waitFor("the sleeper off screen", () => requireMain("tabViews", (module, id) => module.findWindowShowingTab(id) === null, sleepingTabId));
const slept = await requireMain("tabViews", (module, id) => module.sleepTabView(id), sleepingTabId);
await pause(800);
check("putting a tab with unsaved changes to sleep asks nothing", slept && (await sheets()).length === 7 && beforeUnloadCount("sleep") === 0, `slept ${slept}, ${(await sheets()).length} sheets, ${beforeUnloadCount("sleep")} beforeunload`);

// ---------- 5. A Peek ----------
await requireMain("peek", (module, url) => module.openPeek(url, null), `${origin}/editor?n=peek`);
await waitFor("the Peek's page", () => loadsOf("peek") === 1);
await typeInto("peek");
await pressMenuItem("Reload Page");
const peekReloaded = await waitFor("the Peek's reload", () => loadsOf("peek") === 2);
check("⌘R in a Peek asks on its main window, and Leave reloads it", peekReloaded && (await sheets()).length === 8 && isMainWindowSheet(await lastSheet()), `${loadsOf("peek")} loads, ${JSON.stringify(await lastSheet())}`);
await waitFor("the new page", async () => (await typedTextOf("peek").catch(() => null)) === "");
await typeInto("peek");
const peekBeforeUnloads = beforeUnloadCount("peek");
await requireMain("peek", (module) => module.closePeek());
const peekClosed = await waitFor("the Peek to close", async () => !(await requireMain("peek", (module) => module.isPeekOpen() || module.isPeekClosing())));
await pause(500);
check("closing a Peek with unsaved changes asks nothing", peekClosed && !(await hasPageAt("n=peek")) && (await sheets()).length === 8 && beforeUnloadCount("peek") === peekBeforeUnloads, `${(await sheets()).length} sheets, ${beforeUnloadCount("peek") - peekBeforeUnloads} beforeunload`);

// ---------- 6. A Little Window ----------
const littleWindowCount = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((window) => window.webContents.getURL().includes("/little/little.html")).length);
await requireMain("littleWindow", (module, url) => module.openLittleWindow(url), `${origin}/editor?n=little`);
await waitFor("the Little Window's page", () => loadsOf("little") === 1);
await typeInto("little");
// The page menu's Reload.
await app.evaluate(({ webContents }) => webContents.getAllWebContents().find((contents) => contents.getURL().includes("n=little")).reload());
const littleReloaded = await waitFor("the Little Window's reload", () => loadsOf("little") === 2);
const littleSheet = await lastSheet();
check("reloading a Little Window's page asks on the Little Window, and Leave reloads it", littleReloaded && (await sheets()).length === 9 && littleSheet?.windowUrl?.includes("/little/little.html"), `${loadsOf("little")} loads, ${JSON.stringify(littleSheet)}`);
await waitFor("the new page", async () => (await typedTextOf("little").catch(() => null)) === "");
await typeInto("little");
const littleBeforeUnloads = beforeUnloadCount("little");
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes("/little/little.html")).close());
const littleClosed = await waitFor("the Little Window to close", async () => (await littleWindowCount()) === 0);
await pause(500);
check("closing a Little Window with unsaved changes asks nothing", littleClosed && (await sheets()).length === 9 && beforeUnloadCount("little") === littleBeforeUnloads, `${(await sheets()).length} sheets, ${beforeUnloadCount("little") - littleBeforeUnloads} beforeunload`);

// ---------- 7. A sign-in popup: Stay and Leave when it closes ----------
const popupWindowCount = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((window) => window.webContents.getURL().includes("n=popup")).length);
const closePopupWindow = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes("n=popup"))?.close());
await dispatch({ type: "openTab", typedText: `${origin}/editor?n=opener` });
const openerPage = await findPage("n=opener");
await openerPage.click("#text");
await openerPage.evaluate((url) => window.open(url, "sign-in", "width=500,height=400"), `${origin}/editor?n=popup`);
await waitFor("the popup", async () => (await popupWindowCount()) === 1);
await typeInto("popup");
await answerWith(STAY);
await closePopupWindow();
await waitFor("a sheet", async () => (await sheets()).length === 10);
await pause(800);
const popupSheet = await lastSheet();
check("closing a popup with unsaved changes asks on the popup itself", (await sheets()).length === 10 && popupSheet?.windowUrl?.includes("n=popup"), JSON.stringify(popupSheet));
check("Stay: the popup stays open with its typing", (await popupWindowCount()) === 1 && (await typedTextOf("popup")) === TYPED_TEXT);
await answerWith(LEAVE);
await closePopupWindow();
check("Leave: the popup closes", await waitFor("the popup to close", async () => (await popupWindowCount()) === 0), `${(await sheets()).length} sheets`);

// ---------- 8. A Peek that became a tab asks once ----------
const sheetsBeforePeekTab = (await sheets()).length;
await requireMain("peek", (module, url) => module.openPeek(url, null), `${origin}/editor?n=peektab`);
await waitFor("the Peek's page", () => loadsOf("peektab") === 1);
await requireMain("peek", (module) => module.openPeekAsTab());
await waitFor("the Peek as a tab", async () => (await getState()).items[await selectedTabId()]?.url === `${origin}/editor?n=peektab`);
await typeInto("peektab");
await pressMenuItem("Reload Page");
const peekTabReloaded = await waitFor("the reload", () => loadsOf("peektab") === 2);
await pause(800);
check("a Peek that became a tab asks once, and Leave reloads it", peekTabReloaded && (await sheets()).length === sheetsBeforePeekTab + 1, `${loadsOf("peektab")} loads, ${(await sheets()).length - sheetsBeforePeekTab} sheets`);

// ---------- 9. A pinned tab's link, Leave answered slowly ----------
// A link to another site clicked in a pinned tab opens a Peek (Arc's rule), if the navigation comes within a second of
// the click (tabViews.ts). The sheet comes in between; here it is answered after 1.5 s. localhost is another site than
// 127.0.0.1 for Bow.
const otherSiteUrl = `http://localhost:${server.address().port}/elsewhere?from=pinned`;
await dispatch({ type: "openTab", typedText: `${origin}/editor?n=pinned` });
await waitFor("the pinned editor", () => loadsOf("pinned") === 1);
const pinnedTabId = await selectedTabId();
await dispatch({ type: "pinTab", tabId: pinnedTabId });
await waitFor("the tab pinned", async () => (await getState()).spaces.some((space) => space.pinnedIds.includes(pinnedTabId)));
const sheetsBeforePinned = (await sheets()).length;
await app.evaluate(() => {
  globalThis.leaveDelayMs = 1500;
});
await typeInto("pinned");
await runInPage("n=pinned", `document.getElementById("link").href = ${JSON.stringify(otherSiteUrl)}; document.getElementById("link").click()`);
const peekAddress = () => requireMain("peek", (module) => (module.isPeekOpen() ? module.getPeekContents()?.getURL() : null) ?? null);
const pinnedPeekOpened = await waitFor("the Peek on the link", async () => (await peekAddress()) === otherSiteUrl);
await app.evaluate(() => {
  globalThis.leaveDelayMs = 0;
});
check("a pinned tab's link asks, and a slow Leave still opens it in a Peek", pinnedPeekOpened && (await sheets()).length === sheetsBeforePinned + 1, `${await peekAddress()}, ${(await sheets()).length - sheetsBeforePinned} sheets`);
check("the pinned tab keeps its page and its typing", (await hasPageAt("n=pinned")) && (await typedTextOf("pinned")) === TYPED_TEXT, JSON.stringify(await addressesOnServer()));
await requireMain("peek", (module) => module.closePeek());
await waitFor("the Peek to close", async () => !(await requireMain("peek", (module) => module.isPeekOpen() || module.isPeekClosing())));

// ---------- 10. Quitting with a popup and a tab that both have unsaved changes ----------
// Bow closes its tabs' pages without asking them, and lets a popup's page go without a sheet too: Electron runs its
// beforeunload while closing its window, and a Stay there would leave Bow half quit. The stand-in would answer Stay.
// First a quit that another window cancels: a popup opened by the popup (Bow does not watch those) refuses to close
// without a word. Its window goes anyway once its opener has closed, but the quit stopped: Bow runs on with no window,
// still marked as quitting (mainWindows.ts). A tab with unsaved changes must still not lose them without asking then.
await openerPage.evaluate((url) => window.open(url, "sign-in", "width=500,height=400"), `${origin}/editor?n=popup`);
await waitFor("the popup again", async () => (await popupWindowCount()) === 1);
const popupPage = await typeInto("popup");
await popupPage.evaluate((url) => window.open(url, "nested", "width=400,height=300"), `${origin}/editor?n=nested`);
await waitFor("the popup's own popup", () => hasPageAt("n=nested"));
await typeInto("nested");
await dispatch({ type: "openTab", typedText: `${origin}/editor?n=quit` });
await waitFor("the last editor", () => loadsOf("quit") === 1);
await typeInto("quit");
const popupBeforeUnloadsBeforeQuit = beforeUnloadCount("popup");
await answerWith(STAY);
await app.evaluate(({ app: electronApp }) => electronApp.quit());
await pause(2500);
const isQuitCancelled = await app.evaluate(() => true).catch(() => false);
await app.evaluate(({ webContents }) => webContents.getAllWebContents().find((contents) => contents.getURL().includes("n=quit"))?.reload());
await pause(1500);
check("after a quit another window cancelled, a tab with unsaved changes still does not go without asking", isQuitCancelled && loadsOf("quit") === 1, `still running ${isQuitCancelled}, ${loadsOf("quit")} loads`);

// Then the real quit, once the popup's own popup is gone (destroy() closes it without asking its page).
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes("n=nested"))?.destroy());
const sheetsBeforeQuit = (await sheets()).length;
const tabBeforeUnloadsBeforeQuit = beforeUnloadCount("quit");
const quitOutcome = await Promise.race([app.close().then(() => "quit"), pause(15000).then(() => "still running after 15 s")]);
if (quitOutcome !== "quit") app.process().kill("SIGKILL");
await pause(500);
const quitSheets = mainOutput.split("\n").filter((line) => line.startsWith("LEAVE-SHEET")).slice(sheetsBeforeQuit);
check("quitting with a popup that has unsaved changes asks nothing and Bow quits", quitOutcome === "quit" && quitSheets.length === 0, `${quitOutcome}; ${quitSheets.join(" | ")}`);
check("the popup's page was let go (its beforeunload ran), the tab's was never asked", beforeUnloadCount("popup") > popupBeforeUnloadsBeforeQuit && beforeUnloadCount("quit") === tabBeforeUnloadsBeforeQuit, `popup ${beforeUnloadCount("popup") - popupBeforeUnloadsBeforeQuit}, tab ${beforeUnloadCount("quit") - tabBeforeUnloadsBeforeQuit}`);
server.close();

const errorLines = mainOutput.split("\n").filter((line) => line.startsWith("MAIN-ERROR") || /Uncaught|TypeError|Could not handle/i.test(line));
check("the main process logged no error", errorLines.length === 0, errorLines.slice(0, 3).join(" | "));
const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length === 0 ? 0 : 1);

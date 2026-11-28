// Checks that a trackpad pinch zooms into web pages, like in Chrome and Safari, and never into Bow's own pages
// (src/main/pinchZoom.ts). The pinch is Chromium's own synthesized gesture (DevTools protocol), sent to the page:
// - a tab's page zooms in (visualViewport.scale 2 for a 2× pinch), and no further than PINCH_ZOOM_MAXIMUM;
// - after the tab moves to another site (a new renderer) a pinch still zooms;
// - the sidebar never zooms;
// - nothing of this made the main process log an error.
// usage: npm run build && node e2e/check-pinch-zoom.mjs      (uses a throwaway --user-data-dir)
import "./background.mjs";
import { _electron } from "playwright-core";
import { createRequire } from "node:module";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";

const appDir = path.resolve(import.meta.dirname, "..");
const outDir = process.env.E2E_OUTPUT_DIR || path.join(appDir, "e2e", "output");
const userDataDir = path.join(outDir, "user-data-pinch-zoom");
fs.rmSync(userDataDir, { recursive: true, force: true });

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The same as PINCH_ZOOM_MAXIMUM in src/shared/settings.ts. */
const PINCH_ZOOM_MAXIMUM = 3;

const pageServer = http.createServer((request, response) => {
  response.setHeader("content-type", "text/html");
  response.end(`<!doctype html><title>Zoom</title><body style="height:3000px">Zoom page ${request.url}</body>`);
});
await new Promise((resolve) => pageServer.listen(0, "127.0.0.1", resolve));
const port = pageServer.address().port;

const app = await _electron.launch({
  executablePath: createRequire(import.meta.url)("electron"),
  args: [`--user-data-dir=${userDataDir}`, "--skip-welcome", appDir],
  timeout: 30000,
});
let appErrorOutput = "";
app.process().stderr.on("data", (chunk) => {
  appErrorOutput += chunk.toString();
});
let page = null;
for (let attempt = 0; attempt < 150 && page === null; attempt++) {
  page = app.windows().find((candidate) => candidate.url().endsWith("/renderer/index.html")) ?? null;
  if (page === null) await sleep(200);
}
await page.waitForSelector(".space-title");
const dispatch = (action) => page.evaluate((value) => window.browserApi.dispatch(value), action);

/** Pinches the page whose address contains `addressPart` by `scaleFactor` at its middle and returns its zoom. */
const pinch = (addressPart, scaleFactor) =>
  app.evaluate(async ({ webContents }, [wanted, factor]) => {
    const contents = webContents.getAllWebContents().find((candidate) => candidate.getURL().includes(wanted));
    if (contents === undefined) return "no page";
    if (!contents.debugger.isAttached()) contents.debugger.attach();
    const gesture = contents.debugger.sendCommand("Input.synthesizePinchGesture", { x: 150, y: 150, scaleFactor: factor, relativeSpeed: 400, gestureSourceType: "mouse" });
    const answer = await Promise.race([gesture.then(() => "done"), new Promise((resolve) => setTimeout(() => resolve("no answer"), 5000))]);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const scale = await contents.executeJavaScript("window.visualViewport.scale");
    return answer === "done" ? Math.round(scale * 100) / 100 : `gesture ${answer}, scale ${scale}`;
  }, [addressPart, scaleFactor]);

async function waitForPage(addressPart, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const isThere = await app.evaluate(({ webContents }, wanted) => webContents.getAllWebContents().some((candidate) => candidate.getURL().includes(wanted) && !candidate.isLoading()), addressPart);
    if (isThere) return true;
    await sleep(150);
  }
  return false;
}

// ---------- 1. A tab's page zooms, up to the limit ----------
await dispatch({ type: "openTab", typedText: `http://127.0.0.1:${port}/first` });
await waitForPage("/first");
await sleep(500);
const firstZoom = await pinch("/first", 2);
check("a pinch zooms into a tab's page", firstZoom === 2, String(firstZoom));
const cappedZoom = await pinch("/first", 4);
check(`and no further than ${PINCH_ZOOM_MAXIMUM}×`, cappedZoom === PINCH_ZOOM_MAXIMUM, String(cappedZoom));

// ---------- 2. Another site (a new renderer) still zooms ----------
await app.evaluate(({ webContents }, [wanted, address]) => {
  const contents = webContents.getAllWebContents().find((candidate) => candidate.getURL().includes(wanted));
  return contents.loadURL(address);
}, ["/first", `http://localhost:${port}/other-site`]);
await waitForPage("/other-site");
await sleep(500);
const otherSiteZoom = await pinch("/other-site", 2);
check("after moving to another site a pinch still zooms", otherSiteZoom === 2, String(otherSiteZoom));

// ---------- 3. Bow's own pages never zoom ----------
const sidebarZoom = await pinch("/renderer/index.html", 2);
check("the sidebar never zooms", sidebarZoom === 1, String(sidebarZoom));

await sleep(300);
await app.close();
pageServer.close();
check("the main process logged no error", !/Uncaught|TypeError/i.test(appErrorOutput), appErrorOutput.slice(-300));
const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length === 0 ? 0 : 1);

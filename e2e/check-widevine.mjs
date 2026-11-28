// Checks that pages in Bow can use Widevine, Google's DRM module, which sites with protected video need (F1 TV,
// Netflix, Spotify on the web). Bow runs castLabs' Electron, which downloads the module from Google on the first start
// (src/main/widevine.ts), so this check needs the network, like check-google-sign-in:
// - the app is castLabs' build (it has the `components` API and the Widevine component);
// - a tab's page (a profile session, with Bow's permission rules) gets "com.widevine.alpha", as F1 TV asks for it;
// - ClearKey still works, and the module stays after a restart (no second download needed);
// - nothing of this made the main process log an error.
// Every other check skips the download (BOW_E2E_SKIP_WIDEVINE in e2e/background.mjs); this one starts the app without it.
// usage: npm run build && node e2e/check-widevine.mjs      (uses a throwaway --user-data-dir)
import "./background.mjs";
import { _electron } from "playwright-core";
import { createRequire } from "node:module";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";

const appDir = path.resolve(import.meta.dirname, "..");
const outDir = process.env.E2E_OUTPUT_DIR || path.join(appDir, "e2e", "output");
const userDataDir = path.join(outDir, "user-data-widevine");
fs.rmSync(userDataDir, { recursive: true, force: true });

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The Widevine component's id in Chromium's component updater. */
const WIDEVINE_COMPONENT_ID = "oimompecagnajdejgnnjijobebaeigek";

// A page on 127.0.0.1: a secure context, which is where pages may ask for DRM at all.
const pageServer = http.createServer((_request, response) => {
  response.setHeader("content-type", "text/html");
  response.end("<!doctype html><title>Player</title><body>Player page</body>");
});
await new Promise((resolve) => pageServer.listen(0, "127.0.0.1", resolve));
const pageUrl = `http://127.0.0.1:${pageServer.address().port}/player`;

let app = null;
let page = null;
let appErrorOutput = "";
async function startApp() {
  app = await _electron.launch({
    executablePath: createRequire(import.meta.url)("electron"),
    args: [`--user-data-dir=${userDataDir}`, "--skip-welcome", appDir],
    env: { ...process.env, BOW_E2E_SKIP_WIDEVINE: "0" },
    timeout: 30000,
  });
  app.process().stderr.on("data", (chunk) => {
    appErrorOutput += chunk.toString();
  });
  page = null;
  for (let attempt = 0; attempt < 150 && page === null; attempt++) {
    page = app.windows().find((candidate) => candidate.url().endsWith("/renderer/index.html")) ?? null;
    if (page === null) await sleep(200);
  }
  await page.waitForSelector(".space-title");
}
const dispatch = (action) => page.evaluate((value) => window.browserApi.dispatch(value), action);

/** Asks the tab's page for a DRM system with the settings a streaming site uses (H.264 video, AAC audio, CENC). */
const askForKeySystem = (keySystem) =>
  app.evaluate(async ({ webContents }, [wanted, system]) => {
    const contents = webContents.getAllWebContents().find((candidate) => candidate.getURL().includes(wanted));
    if (contents === undefined) return "no tab";
    return contents.executeJavaScript(`
      navigator.requestMediaKeySystemAccess(${JSON.stringify(system)}, [{
        initDataTypes: ["cenc"],
        audioCapabilities: [{ contentType: 'audio/mp4; codecs="mp4a.40.2"' }],
        videoCapabilities: [{ contentType: 'video/mp4; codecs="avc1.4d401f"' }],
      }]).then(() => "available", (error) => "refused: " + error.name + " " + error.message)
    `);
  }, ["/player", keySystem]);

async function waitForWidevine(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let status = null;
  while (Date.now() < deadline) {
    status = await app.evaluate(({ components }) => (components === undefined ? null : components.status()));
    if (status?.[WIDEVINE_COMPONENT_ID]?.version) return status;
    await sleep(500);
  }
  return status;
}

// ---------- 1. The first start downloads the module ----------
await startApp();
const hasComponentsApi = await app.evaluate(({ components }) => components !== undefined);
check("the app runs castLabs' Electron (it has the components API)", hasComponentsApi);
const firstStatus = await waitForWidevine(60000);
const widevine = firstStatus?.[WIDEVINE_COMPONENT_ID];
check("the Widevine module is installed at the first start", typeof widevine?.version === "string", JSON.stringify(widevine));

// ---------- 2. A tab's page gets Widevine ----------
await dispatch({ type: "openTab", typedText: pageUrl });
for (let attempt = 0; attempt < 50 && (await askForKeySystem("org.w3.clearkey")) === "no tab"; attempt++) {
  await sleep(200);
}
check("a tab's page gets Widevine (com.widevine.alpha), as F1 TV asks for it", (await askForKeySystem("com.widevine.alpha")) === "available", await askForKeySystem("com.widevine.alpha"));
check("and ClearKey still works", (await askForKeySystem("org.w3.clearkey")) === "available");

// ---------- 3. After a restart it is there at once ----------
await sleep(1000);
await app.close();
await startApp();
const restartStatus = await app.evaluate(({ components }) => components.status());
const isRegisteredAtStart = typeof restartStatus?.[WIDEVINE_COMPONENT_ID]?.version === "string";
check("after a restart the module is there without a second download", isRegisteredAtStart, JSON.stringify(restartStatus?.[WIDEVINE_COMPONENT_ID]));
await dispatch({ type: "openTab", typedText: pageUrl });
await sleep(1500);
check("and the restored tab gets Widevine", (await askForKeySystem("com.widevine.alpha")) === "available", await askForKeySystem("com.widevine.alpha"));

await sleep(500);
await app.close();
pageServer.close();
check("the main process logged no error", !/Uncaught|TypeError|Widevine is not available/i.test(appErrorOutput), appErrorOutput.slice(-300));
const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length === 0 ? 0 : 1);

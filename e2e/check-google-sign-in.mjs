// WHY this file exists:
//   Google refused to sign anyone in to Bow 0.1.1 ("This browser or app may not be secure"): it runs desktop Chrome's
//   checks on a browser that says it is Chrome. Electron's own name got an older-looking sign-in, so Google's sign-in
//   pages now get Safari's name, in the request header and in the page's scripts (src/main/googleSignIn.ts,
//   src/preload/googleSignInPreload.ts), and a session falls back to Electron's after a refusal. This check proves
//   Google then serves its current sign-in ("GlifWebSignIn"), that header and scripts (its frames too) say the same with
//   none of Chromium's brand headers, that a Google frame inside another site and every other site keep the Chrome
//   name, and that a refusal starts the sign-in again under Electron's name ("WebLiteSignIn"). No email is ever typed:
//   the sign-in pages are only opened (the refusal page too, by its address).
// Data source: a local test server; the real accounts.google.com (its checks print SKIP when it cannot be reached).
// Data flow: open a local page → Chrome's name → open Google's sign-in → Safari's name, current flow → leave it →
//   Chrome's again → sign-in again, then Google's refusal page → Electron's name, lighter flow.
import "./background.mjs";
import { _electron } from "playwright-core";
import { createRequire } from "node:module";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";

const appDir = path.resolve(import.meta.dirname, "..");
const outDir = process.env.E2E_OUTPUT_DIR || path.join(appDir, "e2e", "output");
const userDataDir = path.join(outDir, "user-data-google-sign-in");
fs.rmSync(userDataDir, { recursive: true, force: true });
const profilesModulePath = path.join(appDir, "dist", "node", "main", "profiles.js");
const settingsModulePath = path.join(appDir, "dist", "node", "shared", "settings.js");
const SIGN_IN_ADDRESS = "https://accounts.google.com/ServiceLogin?hl=en&continue=https://www.google.com/";
/** The page Google shows when it refuses a sign-in; opened here by its address, which is what Bow watches for. */
const REFUSAL_ADDRESS = "https://accounts.google.com/v3/signin/rejected?hl=en";
const HELPER_ID = "bow-google-sign-in";

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
}
const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

/** The User-Agent header of each request the local server answered, by path. */
const headersByPath = new Map();
const server = http.createServer((request, response) => {
  headersByPath.set(request.url, request.headers["user-agent"]);
  response.writeHead(200, { "Content-Type": "text/html" });
  response.end(`<!doctype html><title>Local ${request.url}</title><p>A page that is not Google's sign-in.</p>`);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

const app = await _electron.launch({
  executablePath: createRequire(import.meta.url)("electron"),
  args: [`--user-data-dir=${userDataDir}`, "--skip-welcome", appDir],
  timeout: 30000,
});
async function findPage(matches, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const page = app.windows().find((candidate) => matches(candidate.url()));
    if (page) return page;
    await sleep(200);
  }
  return null;
}
const sidebar = await findPage((url) => url.endsWith("/renderer/index.html"));
await sidebar.waitForSelector(".space-title");
const dispatch = (action) => sidebar.evaluate((value) => window.browserApi.dispatch(value), action);

const userAgents = await app.evaluate(({ app: electronApp }, [modulePath, settingsPath]) => {
  const profiles = process.mainModule.require(modulePath);
  const settings = process.mainModule.require(settingsPath);
  return { chrome: electronApp.userAgentFallback, electron: profiles.getElectronUserAgent(), safari: settings.GOOGLE_SIGN_IN_SAFARI_USER_AGENT };
}, [profilesModulePath, settingsModulePath]);
check("Bow's user agent is Chrome's, without Electron or Bow in it", /Chrome\/\d/.test(userAgents.chrome) && !/Electron|Bow\//.test(userAgents.chrome), userAgents.chrome);
check(
  "the sign-in user agent is Electron's own, without Bow's name",
  userAgents.electron.includes(" Electron/") && !userAgents.electron.includes("Bow/") && userAgents.electron.replace(/ Electron\/\S+/, "") === userAgents.chrome,
  userAgents.electron,
);

const helperIds = await app.evaluate((_electron, modulePath) => {
  const profiles = process.mainModule.require(modulePath);
  const ofSession = (webSession) => webSession.getPreloadScripts().map((script) => script.id);
  return { profile: ofSession(profiles.getProfileSession("profile-default")), private: ofSession(profiles.createPrivateSession()) };
}, profilesModulePath);
check("a profile's pages get the sign-in helper", helperIds.profile.includes(HELPER_ID), JSON.stringify(helperIds.profile));
check("a private window's pages get it too", helperIds.private.includes(HELPER_ID), JSON.stringify(helperIds.private));

// Any other site: Chrome's user agent in the header and in the page.
await dispatch({ type: "openTab", typedText: `${origin}/first` });
const localPage = await findPage((url) => url.startsWith(`${origin}/first`));
await localPage.waitForLoadState("domcontentloaded");
check("another site's request carries the Chrome user agent", headersByPath.get("/first") === userAgents.chrome, headersByPath.get("/first"));
check("another site's scripts read the Chrome user agent", (await localPage.evaluate(() => navigator.userAgent)) === userAgents.chrome);

// What really leaves for Google (after Bow's own header changes): the User-Agent and whether any brand header went
// with it, per request, from the main process (onSendHeaders is free: Bow uses onBeforeRequest and onBeforeSendHeaders).
await app.evaluate((_electron, modulePath) => {
  const profiles = process.mainModule.require(modulePath);
  globalThis.googleRequests = [];
  profiles.getProfileSession("profile-default").webRequest.onSendHeaders((details) => {
    if (!details.url.startsWith("https://accounts.google.com/") && !details.url.includes("gstatic.com")) return;
    const headerNames = Object.keys(details.requestHeaders).map((name) => name.toLowerCase());
    globalThis.googleRequests.push({
      url: details.url,
      type: details.resourceType,
      userAgent: details.requestHeaders["User-Agent"],
      hasBrandHeaders: headerNames.some((name) => name.startsWith("sec-ch-ua")),
      page: details.webContents?.getURL() ?? "",
    });
  });
}, profilesModulePath);
const takeGoogleRequests = () => app.evaluate(() => globalThis.googleRequests.splice(0));

/** navigator.userAgent of every frame on Google's sign-in host inside the tab showing `pageAddress`. */
const signInFrameUserAgents = (pageAddress) =>
  app.evaluate(async ({ webContents }, address) => {
    const contents = webContents.getAllWebContents().find((candidate) => candidate.getURL() === address);
    if (contents === undefined) return null;
    const frames = contents.mainFrame.framesInSubtree.filter((frame) => frame !== contents.mainFrame && frame.url.startsWith("https://accounts.google.com/"));
    const agents = [];
    for (const frame of frames) {
      agents.push(await frame.executeJavaScript("navigator.userAgent").catch(() => "unreadable"));
    }
    return agents;
  }, pageAddress);

// Google's sign-in: Safari's name, Google's current flow, and the page reads exactly what its requests carry.
await takeGoogleRequests();
await dispatch({ type: "openTab", typedText: SIGN_IN_ADDRESS });
const signInPage = await findPage((url) => url.startsWith("https://accounts.google.com/") && url.includes("flowName="), 25000);
if (signInPage === null) {
  console.log("SKIP  accounts.google.com could not be reached (offline?): the sign-in flow is not checked");
} else {
  await signInPage.waitForLoadState("load").catch(() => undefined);
  await sleep(1500);
  const flowName = new URL(signInPage.url()).searchParams.get("flowName");
  check("Google serves its current sign-in (GlifWebSignIn) under Safari's name", flowName === "GlifWebSignIn", flowName ?? "no flow");
  const signInRequests = await takeGoogleRequests();
  const pageRequest = signInRequests.find((request) => request.type === "mainFrame");
  check("the sign-in page's request carries Safari's name", pageRequest?.userAgent === userAgents.safari, pageRequest?.userAgent ?? "no request seen");
  const requestsWithOtherNames = signInRequests.filter((request) => request.userAgent !== userAgents.safari);
  check("and so does everything the page loads", signInRequests.length >= 2 && requestsWithOtherNames.length === 0, `${signInRequests.length} requests; others: ${requestsWithOtherNames.map((request) => request.url.slice(0, 60)).join(", ")}`);
  const requestsWithBrands = signInRequests.filter((request) => request.hasBrandHeaders);
  check("none of them sends Chromium's brand headers, as Safari does not", requestsWithBrands.length === 0, requestsWithBrands.map((request) => request.url.slice(0, 60)).join(", "));
  const signInScripts = await signInPage.evaluate(() => ({ userAgent: navigator.userAgent, appVersion: navigator.appVersion }));
  check("the sign-in page's scripts read the same name as its requests", signInScripts.userAgent === userAgents.safari, signInScripts.userAgent);
  check("navigator.appVersion matches it", signInScripts.appVersion === userAgents.safari.replace(/^Mozilla\//, ""), signInScripts.appVersion);
  const frameAgents = await signInFrameUserAgents(signInPage.url());
  const framesWithOtherNames = (frameAgents ?? []).filter((agent) => agent !== userAgents.safari);
  check("its frames on Google's sign-in host read the same name", frameAgents !== null && framesWithOtherNames.length === 0, `${frameAgents?.length ?? "?"} frames; ${framesWithOtherNames.join(" | ")}`);
  // Leaving the sign-in page (the page's own navigation) returns to Chrome.
  await signInPage.evaluate((address) => {
    location.href = address;
  }, `${origin}/after-sign-in`);
  const leftPage = await findPage((url) => url.startsWith(`${origin}/after-sign-in`));
  await leftPage?.waitForLoadState("domcontentloaded");
  check("after leaving it, the next site gets the Chrome user agent again", headersByPath.get("/after-sign-in") === userAgents.chrome, headersByPath.get("/after-sign-in"));
  const leftScripts = await leftPage?.evaluate(() => navigator.userAgent);
  check("and its scripts read the Chrome user agent", leftScripts === userAgents.chrome, leftScripts);

  // A Google frame inside another site keeps Chrome's name in its request (its scripts get nothing from the helper).
  await takeGoogleRequests();
  await dispatch({ type: "openTab", typedText: `${origin}/with-google-frame` });
  const framedPage = await findPage((url) => url.startsWith(`${origin}/with-google-frame`));
  await framedPage?.waitForLoadState("domcontentloaded");
  await framedPage?.evaluate(() => {
    const frame = document.createElement("iframe");
    frame.src = "https://accounts.google.com/ServiceLogin?hl=en";
    document.body.append(frame);
  });
  await sleep(2500);
  const frameRequest = (await takeGoogleRequests()).find((request) => request.type === "subFrame");
  check("a Google frame inside another site keeps the Chrome user agent", frameRequest?.userAgent === userAgents.chrome, frameRequest?.userAgent ?? "no frame request seen");

  // Google refuses: the session takes Electron's own name and the sign-in starts again where it began.
  await dispatch({ type: "openTab", typedText: SIGN_IN_ADDRESS });
  const secondSignIn = await findPage((url) => url.startsWith("https://accounts.google.com/") && url.includes("flowName=GlifWebSignIn") && url !== signInPage.url(), 25000);
  await secondSignIn?.waitForLoadState("domcontentloaded");
  await secondSignIn?.evaluate((address) => {
    location.href = address;
  }, REFUSAL_ADDRESS);
  const startedAgain = await findPage((url) => url.startsWith("https://accounts.google.com/") && url.includes("flowName=WebLiteSignIn"), 25000);
  check("after Google's refusal page, the sign-in starts again with Google's lighter flow", startedAgain !== null, startedAgain?.url().slice(0, 90) ?? app.windows().map((page) => page.url().slice(0, 60)).join(" | "));
  await startedAgain?.waitForLoadState("domcontentloaded");
  const fallbackScripts = await startedAgain?.evaluate(() => navigator.userAgent);
  check("under Electron's own name, in its scripts too", fallbackScripts === userAgents.electron, fallbackScripts);
}

await app.close();
server.close();
const failed = results.filter((result) => !result.ok).length;
console.log(`\n${results.length - failed}/${results.length} Google sign-in checks passed.`);
process.exit(failed === 0 ? 0 : 1);

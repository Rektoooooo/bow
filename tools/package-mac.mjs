// WHY this file exists:
//   tools/package-mac.sh used to run the packager from its command line, which takes no hooks and signs inside the
//   packager. Bow needs a step in between twice:
//   - right after the packager unpacks Electron, its executables get build UUIDs of their own (tools/build-uuids.mjs:
//     macOS's Local Network privacy tracks programs by that UUID);
//   - before Apple's signature, castLabs' production Widevine signature (VMP): castLabs' Electron ships a development
//     one, and F1 TV's licence server refused it ("DEVELOPMENT_CERTIFICATE_NOT_ALLOWED", 2026-11-28). On macOS the
//     VMP signature must come first, so Apple's signing (@electron/osx-sign, as the packager called it) runs here after.
//
// Data source:
//   Command-line flags from tools/package-mac.sh; BOW_SIGN_IDENTITY (set by tools/release-mac.sh) for a signed build;
//   package.json for the version; castLabs' EVS tool (castlabs-evs, the owner's own account) at BOW_EVS_PYTHON or
//   ~/.local/share/castlabs-evs.
//
// Data flow:
//   package-mac.sh → this → @electron/packager: unpack Electron → afterExtract: makeBuildUuidsOwn → copy the app,
//   rename (unsigned) → EVS sign-pkg + verify-pkg (VMP) → osx-sign (when an identity is given; otherwise
//   package-mac.sh signs ad hoc) → release/Bow-darwin-<arch>/Bow.app
//
// usage: node tools/package-mac.mjs --arch=arm64 --extend-info=<plist> --tmpdir=<folder> [--electron-zip-dir=<folder>]
import { sign } from "@electron/osx-sign";
import { packager } from "@electron/packager";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { parseArgs } from "node:util";
import { makeBuildUuidsOwn } from "./build-uuids.mjs";

const BUNDLE_ID = "io.github.rektoooooo.sidebar-browser";
/** The helper without a kind in its name; its siblings are "Bow Helper (GPU)", "(Plugin)" and "(Renderer)". */
const PLAIN_HELPER_NAME = "Bow Helper";
/** castLabs' EVS tool in its own Python environment (install and account: CLAUDE.md, Widevine). */
const EVS_PYTHON = process.env.BOW_EVS_PYTHON ?? path.join(os.homedir(), ".local", "share", "castlabs-evs", "bin", "python");
const appDir = path.resolve(import.meta.dirname, "..");
const packageJson = JSON.parse(fs.readFileSync(path.join(appDir, "package.json"), "utf8"));

const { values: flags } = parseArgs({
  options: {
    arch: { type: "string" },
    "extend-info": { type: "string" },
    tmpdir: { type: "string" },
    "electron-zip-dir": { type: "string" },
  },
});

/** A Developer ID release (BOW_SIGN_IDENTITY set by tools/release-mac.sh) or an ad-hoc package for this Mac. */
const buildKind = process.env.BOW_SIGN_IDENTITY ? "release" : "local";

/** The unpacked Electron's executables get UUIDs of their own before anything is renamed or signed. */
function giveExecutablesOwnUuids(hookArgs) {
  const changes = makeBuildUuidsOwn(hookArgs.buildPath, BUNDLE_ID, packageJson.version, hookArgs.electronVersion, hookArgs.arch, buildKind);
  for (const change of changes) {
    console.log(`Build UUID ${change}`);
  }
}

const options = {
  dir: appDir,
  name: "Bow",
  platform: "darwin",
  arch: flags.arch,
  out: path.join(appDir, "release"),
  overwrite: true,
  tmpdir: flags.tmpdir,
  icon: path.join(appDir, "build", "icon.icns"),
  appBundleId: BUNDLE_ID,
  extendInfo: flags["extend-info"],
  // The command line's defaults, kept: the app's code in app.asar, dev dependencies pruned, junk files left out.
  asar: true,
  prune: true,
  junk: true,
  // Bow runs castLabs' Electron (Widevine, src/main/widevine.ts). Without a cached zip the packager downloads Electron
  // itself, by version; this makes that castLabs' build, checked against the checksums their package ships, never
  // Electron's own (which has no Widevine and no "+wvcus" versions).
  download: {
    mirrorOptions: { mirror: "https://github.com/castlabs/electron-releases/releases/download/" },
    checksums: JSON.parse(fs.readFileSync(path.join(appDir, "node_modules", "electron", "checksums.json"), "utf8")),
  },
  // The integrity digest is written into the Electron Framework binary, which castLabs' Widevine signature (VMP)
  // covers, so it would break that signature (castLabs' FAQ). It only guards the asar integrity fuse, which Bow
  // does not turn on.
  asarIntegrityDigest: false,
  afterExtract: [giveExecutablesOwnUuids],
  ignore: [
    /^\/(src|tests|e2e|docs|reference|tools|tasks|build|release|\.handoffs|\.claude|\.github)(\/|$)/,
    /^\/node_modules\/(?!(electron-chrome-extensions|debug|ms)(\/|$))/,
    /^\/(tsconfig[^/]*\.json|vitest\.config\.ts|README\.md|CLAUDE\.md|\.nvmrc|\.gitignore)$/,
  ],
};
if (flags["electron-zip-dir"] !== undefined) {
  options.electronZipDir = flags["electron-zip-dir"];
}

/**
 * Widevine's module comes from Google, signed by Google, and runs in the plain helper (Chromium's CdmServiceBroker
 * utility, seen 2026-11-28). Under the hardened runtime macOS loads only code signed by the app's own team, so
 * without this the module failed to load ("CreateCdmFunc not available") in a hardened build and protected video
 * stayed off. That helper keeps @electron/osx-sign's default entitlements (camera, microphone, …: the audio and video
 * capture services run there too) and gets this one on top; every other file keeps the defaults (`{}` = no change).
 */
function entitlementsForFile(filePath) {
  const isPlainHelper = filePath.includes(`${PLAIN_HELPER_NAME}.app`);
  if (!isPlainHelper) {
    return {};
  }
  return { entitlements: [...readDefaultEntitlements(), "com.apple.security.cs.disable-library-validation"] };
}

/** The entitlements osx-sign gives an app and its plain helper by default, read from its own file (all are `true`). */
function readDefaultEntitlements() {
  const defaultsFile = path.join(appDir, "node_modules", "@electron", "osx-sign", "entitlements", "default.darwin.plist");
  const defaultsJson = execFileSync("plutil", ["-convert", "json", "-o", "-", defaultsFile]).toString();
  const defaults = JSON.parse(defaultsJson);
  return Object.keys(defaults).filter((key) => defaults[key] === true);
}

/**
 * castLabs' production Widevine signature for the Electron Framework in `packageFolder` (the folder that holds
 * Bow.app), then a check that it is valid. A release without it would ship video that production services refuse, so
 * it stops there; a local package keeps castLabs' development signature, with a warning, when the tool is missing.
 */
function signForWidevine(packageFolder) {
  if (!fs.existsSync(EVS_PYTHON)) {
    if (buildKind === "release") {
      throw new Error(`A release needs castLabs' production Widevine signature, and castlabs-evs is not at ${EVS_PYTHON}.`);
    }
    console.warn(`castlabs-evs is not at ${EVS_PYTHON}: this package keeps castLabs' development Widevine signature, which production services (F1 TV, Netflix) refuse.`);
    return;
  }
  // -n: never ask; the account's sign-in is cached by `castlabs_evs.account signup` or `reauth`.
  execFileSync(EVS_PYTHON, ["-m", "castlabs_evs.vmp", "-n", "sign-pkg", packageFolder], { stdio: "inherit" });
  execFileSync(EVS_PYTHON, ["-m", "castlabs_evs.vmp", "-n", "verify-pkg", packageFolder], { stdio: "inherit" });
}

const packageFolders = await packager(options);
const packageFolder = packageFolders[0];
signForWidevine(packageFolder);
if (process.env.BOW_SIGN_IDENTITY) {
  // What the packager passed to osx-sign (createSignOpts), except that a failed signature now stops the build instead
  // of leaving an unsigned app behind.
  await sign({
    identity: process.env.BOW_SIGN_IDENTITY,
    optionsForFile: entitlementsForFile,
    platform: "darwin",
    app: path.join(packageFolder, "Bow.app"),
    version: readElectronVersion(),
    continueOnError: false,
  });
}

/** The Electron version osx-sign gets, as the packager passed it: the installed package's ("44.9.3+wvcus"). */
function readElectronVersion() {
  const electronPackage = JSON.parse(fs.readFileSync(path.join(appDir, "node_modules", "electron", "package.json"), "utf8"));
  return electronPackage.version;
}

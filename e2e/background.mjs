// WHY this file exists:
//   The e2e checks start the real app many times for many minutes. Imported first by each check, this makes the app
//   run in the background (src/main/backgroundTesting.ts): no Dock icon, invisible windows that never take the
//   focus and let clicks pass, so the Mac stays usable meanwhile. BOW_E2E_FOREGROUND=1 shows the windows instead,
//   to watch a check.
//   BOW_E2E_MOCK_KEYCHAIN=1 is set always (also in foreground runs): the saved-passwords vault then uses a test key
//   instead of the real Keychain, so a run never shows a Keychain dialog or creates a Keychain item.
//   BOW_E2E_IMPORT_KEYCHAIN_SECRET is the stand-in for a browser's Keychain secret that imports use to read saved passwords
//   (src/main/chromiumPasswordsImport.ts, only under the mock keychain); it matches the secret e2e/fixtures/importHome.mjs
//   encrypts its logins with. A check may set it to "deny" (the user refusing macOS's question) before the import.
//   BOW_E2E_SKIP_WIDEVINE=1 is set always: the app neither asks for the Widevine module nor runs Chromium's component
//   updater (src/main/widevine.ts), so a check never downloads it from Google into its throwaway profile.
//   check-widevine starts the app without it.
// Data flow: process.env.BOW_E2E_BACKGROUND, BOW_E2E_MOCK_KEYCHAIN, BOW_E2E_SKIP_WIDEVINE → Playwright passes the environment to the app it starts.
if (process.env.BOW_E2E_FOREGROUND !== "1") {
  process.env.BOW_E2E_BACKGROUND = "1";
}
process.env.BOW_E2E_MOCK_KEYCHAIN = "1";
process.env.BOW_E2E_IMPORT_KEYCHAIN_SECRET ??= "bow-test-safe-storage";
process.env.BOW_E2E_SKIP_WIDEVINE = "1";

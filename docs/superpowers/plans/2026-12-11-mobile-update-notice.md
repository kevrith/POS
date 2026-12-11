# Mobile New-Version Notice Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** All four phone apps say when a newer app file exists and offer the download.

**Architecture:** The release workflow uploads `<apk-name>.version.json` next to each APK on `mobile-latest`. Each app reads its own file, compares it with the version it runs, and shows a strip on its tab screens; "Check for updates" asks the same file before looking for a small update.

**Tech Stack:** Expo SDK 51, React Native, expo-updates, AsyncStorage, GitHub Actions, Jest (ts-jest, in `apps/mobile-pos`).

**Spec:** [docs/superpowers/specs/2026-12-11-mobile-update-notice-design.md](../specs/2026-12-11-mobile-update-notice-design.md)

## Global Constraints

- No new dependencies and no new native code; no database or server change.
- Download address is built in the app from fixed parts. Nothing read from the version file is opened as a link.
- Nothing about the user or business is sent.
- Files that are the same in all four apps stay byte-identical (the update button already works this way).
- Work on `main`. No commit, push or tag until the user asks. No `Co-Authored-By` line.
- No emoji in code, copy or comments.

## Review Focus

1. Version file missing or unreachable: no strip, and the button says it could not check, never "latest".
2. A sign-in page of a Wi-Fi network answering 200 with HTML: treated as a failed check, not as a version.
3. Phone clock set back after "Later": the strip must not stay hidden for weeks.
4. App left open for days: it checks again on return, and "Later" runs out.
5. Phone running a newer version than the published one: nothing is offered.

---

### Task 1: Version rules

**Files:**
- Create: `apps/mobile-{pos,customer,driver,agent}/lib/newVersion.ts` (identical)
- Create: `apps/mobile-{pos,customer,driver,agent}/lib/appRelease.ts` (one constant each)
- Test: `apps/mobile-pos/__tests__/newVersion.test.ts`, `apps/mobile-pos/__tests__/updateFiles.test.ts`

**Interfaces:**
- Consumes: `UpdatesApi`, `checkForAppUpdate` from `./appUpdates`.
- Produces:
  - `appRelease.ts`: `APK_NAME` = `kastra-pos-cashier` | `kastra-order-customer` | `kastra-driver` | `kastra-agent`
  - `newVersion.ts` (no React Native imports):
    - `RECHECK_AFTER_MS = 4 * 60 * 60 * 1000`
    - `apkUrl(apk: string): string`, `versionUrl(apk: string): string`, both under `https://github.com/kevrith/POS/releases/download/mobile-latest/`
    - `isNewer(candidate: string, running: string): boolean` (numeric `x.y.z`; anything else is false)
    - `fetchLatestVersion(apk: string, fetchFn: typeof fetch = fetch, timeoutMs = 8000): Promise<string>`
    - `type Snooze = { version: string; until: number }`
    - `snooze(version: string, now: Date): Snooze` (`until` = start of the next local day)
    - `offeredVersion(latest: string, running: string, snoozed: Snooze | null, now: Date): string | null` (a snooze more than 48 hours ahead is ignored)
    - `dueForCheck(lastCheckedAt: number | null, now: number): boolean`
    - `type ButtonOutcome = { kind: 'new-version'; version: string } | { kind: 'downloaded' | 'up-to-date' | 'unsupported' | 'could-not-check' }`
    - `checkFromButton(d: { running: string; latest: () => Promise<string>; updates: UpdatesApi }): Promise<ButtonOutcome>`

- [ ] **Step 1: Write the failing tests**

`newVersion.test.ts`, one `it` per line, importing from `../lib/newVersion`:

```ts
expect(isNewer('1.4.0', '1.3.0')).toBe(true);
expect(isNewer('1.10.0', '1.9.0')).toBe(true);
expect(isNewer('1.3.0', '1.3.0')).toBe(false);
expect(isNewer('1.3.0', '1.4.0')).toBe(false);
expect(isNewer('<html>', '1.3.0')).toBe(false);

// fetchLatestVersion with a stand-in fetch
await expect(fetchLatestVersion('kastra-driver', ok('{"version":"1.4.0"}'))).resolves.toBe('1.4.0');
await expect(fetchLatestVersion('kastra-driver', status(404))).rejects.toThrow();
await expect(fetchLatestVersion('kastra-driver', ok('<html>Sign in to Wi-Fi</html>'))).rejects.toThrow();
await expect(fetchLatestVersion('kastra-driver', ok('{"version":"latest"}'))).rejects.toThrow();
await expect(fetchLatestVersion('kastra-driver', neverAnswers, 20)).rejects.toThrow();
// the address asked is versionUrl('kastra-driver')

const monday = new Date(2026, 11, 14, 9, 0);
const later = snooze('1.4.0', monday);
expect(offeredVersion('1.4.0', '1.3.0', null, monday)).toBe('1.4.0');
expect(offeredVersion('1.4.0', '1.3.0', later, new Date(2026, 11, 14, 23, 59))).toBeNull();
expect(offeredVersion('1.4.0', '1.3.0', later, new Date(2026, 11, 15, 0, 0))).toBe('1.4.0');
expect(offeredVersion('1.5.0', '1.3.0', later, monday)).toBe('1.5.0');
expect(offeredVersion('1.4.0', '1.3.0', later, new Date(2026, 10, 1))).toBe('1.4.0'); // clock set back
expect(offeredVersion('1.3.0', '1.4.0', null, monday)).toBeNull();

expect(dueForCheck(null, 0)).toBe(true);
expect(dueForCheck(1000, 1000 + RECHECK_AFTER_MS - 1)).toBe(false);
expect(dueForCheck(1000, 1000 + RECHECK_AFTER_MS)).toBe(true);
expect(dueForCheck(RECHECK_AFTER_MS, 0)).toBe(true); // clock set back
```

`checkFromButton` cases, with `running: '1.3.0'`:

| `latest()` | small-update check | outcome |
| --- | --- | --- |
| `'1.4.0'` | not called | `new-version`, `1.4.0` |
| `'1.3.0'` | nothing new | `up-to-date` |
| `'1.3.0'` | new | `downloaded` |
| throws | nothing new | `could-not-check` |
| throws | throws | `could-not-check` |
| throws | new | `downloaded` |
| not called | disabled (`isEnabled: false`) | `unsupported` |

When `latest()` answers and the small-update check throws, the error is let through, as `checkForAppUpdate` does today.

`updateFiles.test.ts`, reading files with `fs`:
- `lib/newVersion.ts` is the same text in all four apps (so is `lib/appUpdates.ts`).
- each app's `lib/appRelease.ts` names an APK that `.github/workflows/mobile-release.yml` builds with `--output ./build/<APK_NAME>.apk`, and no two apps share a name.

- [ ] **Step 2: Run them and see them fail**

Run: `cd apps/mobile-pos && npx jest newVersion updateFiles --watchman=false`
Expected: FAIL, cannot find module `../lib/newVersion`.

- [ ] **Step 3: Write `newVersion.ts` and the four `appRelease.ts`, copy `newVersion.ts` to the other three apps**

- [ ] **Step 4: Run and see them pass**

Run: `cd apps/mobile-pos && npx jest --watchman=false && npm run typecheck`
Expected: all suites pass, typecheck silent.

---

### Task 2: The strip and the button

**Files:**
- Create: `apps/mobile-{pos,customer,driver,agent}/components/NewVersionBanner.tsx` (identical)
- Modify: `apps/mobile-{pos,customer,driver,agent}/components/UpdateCheck.tsx` (stay identical)
- Modify: `apps/mobile-{pos,customer,driver,agent}/app/(tabs)/_layout.tsx`
- Test: add both component files to the "same text in all four apps" list in `updateFiles.test.ts`

**Interfaces:**
- Consumes: everything Task 1 produces; `APP_VERSION`, `BUILD_SHA` from `../lib/buildInfo`; `expo.name` from `../app.json`.
- Produces: `NewVersionBanner({ padTop = true }: { padTop?: boolean })`.

- [ ] **Step 1: Extend `updateFiles.test.ts` and see it fail** (`NewVersionBanner.tsx` does not exist)

- [ ] **Step 2: Write `NewVersionBanner.tsx`**

Behaviour:
- Does nothing when `BUILD_SHA === 'dev'`.
- Checks on mount, and when `AppState` becomes `active` and `dueForCheck`. Every failure is silent.
- Keeps the snooze in AsyncStorage under `kastra_update_snooze`; shows only what `offeredVersion` returns.
- Copy: `<expo.name> <version> is available`, buttons `Download` (`Linking.openURL(apkUrl(APK_NAME))`) and `Later`.
- Both buttons have `accessibilityRole="button"` and are at least 44 high.
- When `padTop`, adds the top safe-area inset as padding. Screens below use `SafeAreaView edges={['top']}`, which adds nothing once it sits under the strip.

- [ ] **Step 3: Mount it above everything in each tab layout**

- cashier: `<NewVersionBanner />` before `<SyncBanner />`.
- customer and driver: wrap `<Tabs>` in `<View style={{ flex: 1 }}>` with `<NewVersionBanner />` first.
- agent: `<NewVersionBanner padTop={false} />` first inside its `SafeAreaView`, which already pads the top.
- Not in any root `_layout.tsx`: payment, checkout and delivery screens are outside the tabs and must not show it.

- [ ] **Step 4: Make the button ask for a newer app first**

`UpdateCheck.tsx` calls `checkFromButton`. For `new-version`: text `Version <version> is available` and a `Download` button. For `could-not-check`: `Could not check for a newer version. Check your internet connection and try again.` The other outcomes keep today's words.

- [ ] **Step 5: Verify**

Run: `cd apps/mobile-pos && npm test -- --watchman=false`, then `npm run typecheck` in each of the four apps.
Expected: all pass.

---

### Task 3: Publish the version files, and document it

**Files:**
- Modify: `.github/workflows/mobile-release.yml` (publish job, after "Upload APKs")
- Modify: `README.md` (Mobile versioning), the "Check for updates" section of each `apps/mobile-*/README.md`, and `docs/user-guide.md`
- Test: `apps/mobile-pos/__tests__/updateFiles.test.ts`

**Interfaces:**
- Consumes: `APK_NAME` per app.
- Produces: `<APK_NAME>.version.json` on `mobile-latest`, body `{"version":"x.y.z"}`.

- [ ] **Step 1: Add the failing test**: the workflow names a `.version.json` upload, and its APK-to-app map pairs every `APK_NAME` with its own `apps/mobile-*` folder.

- [ ] **Step 2: Add the step "Say which version each app file is"**

For each APK this run produced, read `expo.version` from that app's `app.json` (not the run's single version: apps can be bumped one at a time), write the file, and upload with `--clobber`. It runs after the APKs are uploaded, so a version is never announced before its file is there. An app that failed to build keeps its old file.

- [ ] **Step 3: Verify the step without GitHub**

Run the step's script from a scratch folder with a stand-in `gh` that records its arguments, once with all four APKs present and once with one missing.
Expected: four files, then three; none for the missing app.

- [ ] **Step 4: Update the documents, then `bash scripts/build-docs.sh --html`**

Expected: `Done.`

---

### Task 4: Look at it on a phone screen

An emulator is available (`Pixel_6`). This is the only check of the layout.

- [ ] **Step 1: Build the cashier and agent apps onto the emulator** with `npx expo run:android`
- [ ] **Step 2: Temporarily make the strip show a fixed version** (a development build never checks), screenshot the tab screens of both apps
  Expected: the strip sits below the status bar, with no double gap above the screen title, and Later removes it.
- [ ] **Step 3: Undo the temporary change**
  Run: `git diff --stat` and confirm it lists only the files of Tasks 1 to 3.

If the build cannot be made, say so in the report; do not call the layout checked.

---

### Task 5: Release 1.4.0 (only when the user says so)

- [ ] **Step 1:** commit, push `main`, wait for CI to pass
- [ ] **Step 2:** `node scripts/bump-mobile-version.mjs 1.4.0`, commit `release: mobile 1.4.0 (...)`, push, `git tag mobile-v1.4.0 && git push origin mobile-v1.4.0`
- [ ] **Step 3:** after the build, check that `mobile-latest` holds four APKs and four version files saying `1.4.0`

/**
 * "A newer app file exists" logic, kept free of React Native / Expo imports so it runs under plain Node in tests.
 * components/NewVersionBanner.tsx and components/UpdateCheck.tsx hand it the real fetch, clock and expo-updates.
 *
 * The release workflow publishes <apk-name>.version.json next to each APK on the rolling `mobile-latest` release.
 * A phone reads its own app's file and compares it with the version it runs. Only the version number is read from the
 * file: the download address is built here, so nothing fetched is ever opened as a link.
 *
 * The four apps keep identical copies of this file (__tests__/updateFiles.test.ts fails if they drift).
 */
import { checkForAppUpdate, type UpdatesApi } from './appUpdates';

const BASE = 'https://github.com/kevrith/POS/releases/download/mobile-latest';
const VERSION = /^\d+\.\d+\.\d+$/;
const HOUR = 60 * 60 * 1000;

/** How long an open app waits before asking again when it comes back to the screen. */
export const RECHECK_AFTER_MS = 4 * HOUR;

export const apkUrl = (apk: string) => `${BASE}/${apk}.apk`;
export const versionUrl = (apk: string) => `${BASE}/${apk}.version.json`;

const parts = (v: string) => v.split('.').map(Number);

/** True only when both are plain x.y.z and `candidate` is the higher one. */
export function isNewer(candidate: string, running: string): boolean {
  if (!VERSION.test(candidate) || !VERSION.test(running)) return false;
  const a = parts(candidate);
  const b = parts(running);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

/** The newest published version of this app. Anything but a clean answer (no signal, 404, a Wi-Fi sign-in page) throws. */
export async function fetchLatestVersion(apk: string, fetchFn: typeof fetch = fetch, timeoutMs = 8000): Promise<string> {
  const controller = typeof AbortController === 'undefined' ? null : new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller?.abort();
      reject(new Error('The version check timed out'));
    }, timeoutMs);
  });
  const work = (async () => {
    const res = await fetchFn(versionUrl(apk), { signal: controller?.signal, headers: { 'Cache-Control': 'no-cache' } });
    if (!res.ok) throw new Error(`The version file answered ${res.status}`);
    const version = (JSON.parse(await res.text()) as { version?: unknown } | null)?.version;
    if (typeof version !== 'string' || !VERSION.test(version)) throw new Error('The version file did not hold a version');
    return version;
  })();
  work.catch(() => undefined); // a late failure after the timeout has nobody left to hear it
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export interface Snooze { version: string; until: number }

/** "Later": hidden until the next day starts (local time). */
export function snooze(version: string, now: Date): Snooze {
  return { version, until: new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() };
}

/** The version to announce, or null. A snooze only hides the version it was made for, and a clock set back cannot stretch it. */
export function offeredVersion(latest: string, running: string, snoozed: Snooze | null, now: Date): string | null {
  if (!isNewer(latest, running)) return null;
  const left = snoozed ? snoozed.until - now.getTime() : 0;
  if (snoozed && snoozed.version === latest && left > 0 && left <= 48 * HOUR) return null;
  return latest;
}

/** Whether an app that has been open a while should ask again. A clock set back counts as due. */
export function dueForCheck(lastCheckedAt: number | null, now: number): boolean {
  return lastCheckedAt === null || lastCheckedAt > now || now - lastCheckedAt >= RECHECK_AFTER_MS;
}

export type ButtonOutcome =
  | { kind: 'new-version'; version: string }
  | { kind: 'downloaded' | 'up-to-date' | 'unsupported' | 'could-not-check' };

/**
 * What "Check for updates" does: a newer app file first, then the small update for this version. It says "up to date"
 * only when the newest version was really read, so a failed check can never pass for a good one.
 */
export async function checkFromButton(d: { running: string; latest: () => Promise<string>; updates: UpdatesApi }): Promise<ButtonOutcome> {
  if (!d.updates.isEnabled) return { kind: 'unsupported' };
  let latest: string | null = null;
  try {
    latest = await d.latest();
  } catch {
    latest = null;
  }
  if (latest !== null && isNewer(latest, d.running)) return { kind: 'new-version', version: latest };
  if (latest !== null) return checkForAppUpdate(d.updates) as Promise<ButtonOutcome>;
  try {
    const small = await checkForAppUpdate(d.updates);
    return small.kind === 'downloaded' ? { kind: 'downloaded' } : { kind: 'could-not-check' };
  } catch {
    return { kind: 'could-not-check' };
  }
}

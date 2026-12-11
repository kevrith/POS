import {
  RECHECK_AFTER_MS, apkUrl, versionUrl, isNewer, fetchLatestVersion, snooze, offeredVersion, dueForCheck, checkFromButton,
} from '../lib/newVersion';
import type { UpdatesApi } from '../lib/appUpdates';

const reply = (body: string, status = 200) =>
  jest.fn(async (_url: unknown) => ({ ok: status >= 200 && status < 300, status, text: async () => body })) as unknown as typeof fetch & jest.Mock;
const neverAnswers = (() => new Promise(() => undefined)) as unknown as typeof fetch;

describe('addresses', () => {
  it('point at the files on the rolling release', () => {
    expect(apkUrl('kastra-driver')).toBe('https://github.com/kevrith/POS/releases/download/mobile-latest/kastra-driver.apk');
    expect(versionUrl('kastra-driver')).toBe('https://github.com/kevrith/POS/releases/download/mobile-latest/kastra-driver.version.json');
  });
});

describe('isNewer', () => {
  it('compares numbers, not text', () => {
    expect(isNewer('1.4.0', '1.3.0')).toBe(true);
    expect(isNewer('1.10.0', '1.9.0')).toBe(true);
    expect(isNewer('2.0.0', '1.99.99')).toBe(true);
  });
  it('is false for the same or an older version', () => {
    expect(isNewer('1.3.0', '1.3.0')).toBe(false);
    expect(isNewer('1.3.0', '1.4.0')).toBe(false);
  });
  it('is false for anything that is not x.y.z', () => {
    expect(isNewer('<html>', '1.3.0')).toBe(false);
    expect(isNewer('1.4', '1.3.0')).toBe(false);
    expect(isNewer('1.4.0', 'dev')).toBe(false);
  });
});

describe('fetchLatestVersion', () => {
  it('reads the version and asks for this app\'s file', async () => {
    const f = reply('{"version":"1.4.0"}');
    await expect(fetchLatestVersion('kastra-driver', f)).resolves.toBe('1.4.0');
    expect((f as jest.Mock).mock.calls[0][0]).toBe(versionUrl('kastra-driver'));
  });
  it('fails when the file is missing', async () => {
    await expect(fetchLatestVersion('kastra-driver', reply('Not Found', 404))).rejects.toThrow();
  });
  it('fails on a Wi-Fi sign-in page that answers 200', async () => {
    await expect(fetchLatestVersion('kastra-driver', reply('<html>Sign in to Wi-Fi</html>'))).rejects.toThrow();
  });
  it('fails when the version is not x.y.z', async () => {
    await expect(fetchLatestVersion('kastra-driver', reply('{"version":"latest"}'))).rejects.toThrow();
    await expect(fetchLatestVersion('kastra-driver', reply('{}'))).rejects.toThrow();
  });
  it('gives up when nothing answers', async () => {
    await expect(fetchLatestVersion('kastra-driver', neverAnswers, 20)).rejects.toThrow(/time/i);
  });
});

describe('Later', () => {
  const monday = new Date(2026, 11, 14, 9, 0);
  const later = snooze('1.4.0', monday);

  it('shows a newer version that was not dismissed', () => {
    expect(offeredVersion('1.4.0', '1.3.0', null, monday)).toBe('1.4.0');
  });
  it('hides it until the next day starts', () => {
    expect(offeredVersion('1.4.0', '1.3.0', later, new Date(2026, 11, 14, 23, 59))).toBeNull();
    expect(offeredVersion('1.4.0', '1.3.0', later, new Date(2026, 11, 15, 0, 0))).toBe('1.4.0');
  });
  it('shows a still newer version at once', () => {
    expect(offeredVersion('1.5.0', '1.3.0', later, monday)).toBe('1.5.0');
  });
  it('does not stay hidden for weeks when the phone clock was set back', () => {
    expect(offeredVersion('1.4.0', '1.3.0', later, new Date(2026, 10, 1))).toBe('1.4.0');
  });
  it('offers nothing when the phone runs a newer version than the published one', () => {
    expect(offeredVersion('1.3.0', '1.4.0', null, monday)).toBeNull();
  });
});

describe('dueForCheck', () => {
  it('checks when it never has', () => expect(dueForCheck(null, 0)).toBe(true));
  it('waits a few hours between checks', () => {
    expect(dueForCheck(1000, 1000 + RECHECK_AFTER_MS - 1)).toBe(false);
    expect(dueForCheck(1000, 1000 + RECHECK_AFTER_MS)).toBe(true);
  });
  it('checks again when the phone clock was set back', () => expect(dueForCheck(RECHECK_AFTER_MS, 0)).toBe(true));
});

describe('the Check for updates button', () => {
  const updates = (over: Partial<UpdatesApi> = {}): UpdatesApi => ({
    isEnabled: true,
    checkForUpdateAsync: jest.fn(async () => ({ isAvailable: false })),
    fetchUpdateAsync: jest.fn(async () => ({ isNew: true })),
    ...over,
  });
  const found = (v: string) => async () => v;
  const broken = async (): Promise<string> => { throw new Error('offline'); };
  const small = (isAvailable: boolean) => ({ checkForUpdateAsync: jest.fn(async () => ({ isAvailable })) });

  it('offers a newer app without looking for a small update', async () => {
    const u = updates();
    expect(await checkFromButton({ running: '1.3.0', latest: found('1.4.0'), updates: u })).toEqual({ kind: 'new-version', version: '1.4.0' });
    expect(u.checkForUpdateAsync).not.toHaveBeenCalled();
  });
  it('is up to date only when the newest version is known and nothing small is waiting', async () => {
    expect(await checkFromButton({ running: '1.3.0', latest: found('1.3.0'), updates: updates() })).toEqual({ kind: 'up-to-date' });
  });
  it('downloads a small update when the app itself is current', async () => {
    expect(await checkFromButton({ running: '1.3.0', latest: found('1.3.0'), updates: updates(small(true)) })).toEqual({ kind: 'downloaded' });
  });
  it('never says up to date when the newest version could not be read', async () => {
    expect(await checkFromButton({ running: '1.3.0', latest: broken, updates: updates() })).toEqual({ kind: 'could-not-check' });
  });
  it('says it could not check when neither side could be reached', async () => {
    const u = updates({ checkForUpdateAsync: jest.fn(async () => { throw new Error('offline'); }) });
    expect(await checkFromButton({ running: '1.3.0', latest: broken, updates: u })).toEqual({ kind: 'could-not-check' });
  });
  it('still applies a small update when only the version file was unreachable', async () => {
    expect(await checkFromButton({ running: '1.3.0', latest: broken, updates: updates(small(true)) })).toEqual({ kind: 'downloaded' });
  });
  it('lets a small-update error through when the version was read', async () => {
    const u = updates({ checkForUpdateAsync: jest.fn(async () => { throw new Error('Network request failed'); }) });
    await expect(checkFromButton({ running: '1.3.0', latest: found('1.3.0'), updates: u })).rejects.toThrow('Network request failed');
  });
  it('is unsupported in a development build, without asking anything', async () => {
    const latest = jest.fn(found('1.4.0'));
    expect(await checkFromButton({ running: '1.3.0', latest, updates: updates({ isEnabled: false }) })).toEqual({ kind: 'unsupported' });
    expect(latest).not.toHaveBeenCalled();
  });
});

/**
 * The four apps keep their own copy of the update code (the button always worked this way), so these tests are what
 * stops the copies drifting apart, and what ties each app's file name to the one the release workflow builds.
 */
import * as fs from 'fs';
import * as path from 'path';

const APPS = ['mobile-pos', 'mobile-customer', 'mobile-driver', 'mobile-agent'];
const appsDir = path.resolve(__dirname, '../..');
const read = (app: string, file: string) => fs.readFileSync(path.join(appsDir, app, file), 'utf8');
const workflow = fs.readFileSync(path.resolve(appsDir, '../.github/workflows/mobile-release.yml'), 'utf8');

describe('code shared by the four apps', () => {
  it.each(['lib/appUpdates.ts', 'lib/newVersion.ts', 'components/UpdateCheck.tsx', 'components/NewVersionBanner.tsx'])('%s is the same text in every app', (file) => {
    const first = read(APPS[0], file);
    for (const app of APPS.slice(1)) expect([app, read(app, file) === first]).toEqual([app, true]);
  });
});

describe('each app\'s file name', () => {
  const names = APPS.map((app) => ({ app, name: /APK_NAME\s*=\s*'([^']+)'/.exec(read(app, 'lib/appRelease.ts'))?.[1] }));

  it('is set', () => {
    expect(names.filter((n) => !n.name)).toEqual([]);
  });
  it('is different for every app', () => {
    expect(new Set(names.map((n) => n.name)).size).toBe(APPS.length);
  });
  it.each(names)('$app: the release workflow builds $name.apk', ({ name }) => {
    expect(workflow).toContain(`--output ./build/${name}.apk`);
  });
});

describe('the version files the release workflow publishes', () => {
  it('are uploaded, and only after the app files they announce', () => {
    const apks = workflow.indexOf('Upload APKs, replacing only what this run rebuilt');
    const versions = workflow.indexOf('.version.json');
    expect(versions).toBeGreaterThan(-1);
    expect(versions).toBeGreaterThan(apks);
  });
  it.each(APPS)('%s: its file name is paired with its own app.json', (app) => {
    const name = /APK_NAME\s*=\s*'([^']+)'/.exec(read(app, 'lib/appRelease.ts'))?.[1];
    expect(workflow).toContain(`[${name}]=${app}`);
  });
});

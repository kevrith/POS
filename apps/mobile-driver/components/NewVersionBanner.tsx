import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import appJson from '../app.json';
import { Colors, TOUCH_TARGET } from '../constants/theme';
import { APP_VERSION, BUILD_SHA } from '../lib/buildInfo';
import { APK_NAME } from '../lib/appRelease';
import { apkUrl, dueForCheck, fetchLatestVersion, offeredVersion, snooze, type Snooze } from '../lib/newVersion';

const SNOOZE_KEY = 'kastra_update_snooze';
const APP_NAME = (appJson as { expo: { name: string } }).expo.name;

async function loadSnooze(): Promise<Snooze | null> {
  try {
    const saved = JSON.parse((await AsyncStorage.getItem(SNOOZE_KEY)) ?? 'null') as Partial<Snooze> | null;
    return saved && typeof saved.version === 'string' && typeof saved.until === 'number' ? { version: saved.version, until: saved.until } : null;
  } catch {
    return null;
  }
}

/**
 * "A newer version of this app is available", with Download and Later. Sits at the top of the tab screens, never over
 * payment or checkout. It checks when the app opens and when it comes back to the screen after a few hours, and every
 * failure (no signal, no version file yet) is silent: only the Check for updates button reports a failed check.
 *
 * The tab screens below each pad their own top for the status bar (SafeAreaView edges={['top']} always adds the full
 * inset on Android, wherever it sits), so the strip pads for the status bar itself and then pulls the screens up by that
 * same amount, painting over their now-empty padding; without that there is a blank band under the strip. Pass
 * padTop={false} where a parent already owns the inset (the agent app), which turns both off. Pass overlap={false}
 * when something other than a screen follows the strip (the cashier's sync bar), so it is not painted over.
 */
export function NewVersionBanner({ padTop = true, overlap = true }: { padTop?: boolean; overlap?: boolean }) {
  const insets = useSafeAreaInsets();
  const [latest, setLatest] = useState<string | null>(null);
  const [snoozed, setSnoozed] = useState<Snooze | null>(null);
  const [now, setNow] = useState(() => new Date());
  const lastChecked = useRef<number | null>(null);

  const check = useCallback(async () => {
    if (BUILD_SHA === 'dev') return; // a development build is not a release
    try {
      setLatest(await fetchLatestVersion(APK_NAME));
      lastChecked.current = Date.now();
    } catch {
      // Nothing to say: the next return to the app tries again.
    }
  }, []);

  useEffect(() => {
    void loadSnooze().then(setSnoozed);
    void check();
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      setNow(new Date());
      if (dueForCheck(lastChecked.current, Date.now())) void check();
    });
    return () => sub.remove();
  }, [check]);

  const offered = latest ? offeredVersion(latest, APP_VERSION, snoozed, now) : null;
  if (!offered) return null;

  const later = () => {
    const saved = snooze(offered, new Date());
    setSnoozed(saved);
    void AsyncStorage.setItem(SNOOZE_KEY, JSON.stringify(saved)).catch(() => undefined);
  };

  return (
    <View
      style={[s.bar, { paddingTop: (padTop ? insets.top : 0) + 8, marginBottom: padTop && overlap ? -insets.top : 0 }]}
      accessibilityLiveRegion="polite"
    >
      <Text style={s.text} numberOfLines={2}>{APP_NAME} {offered} is available</Text>
      <View style={s.buttons}>
        <TouchableOpacity
          style={[s.button, s.download]}
          onPress={() => void Linking.openURL(apkUrl(APK_NAME)).catch(() => undefined)}
          accessibilityRole="button"
          accessibilityLabel={`Download ${APP_NAME} ${offered}`}
        >
          <Text style={s.downloadText}>Download</Text>
        </TouchableOpacity>
        <TouchableOpacity style={s.button} onPress={later} accessibilityRole="button" accessibilityLabel="Remind me tomorrow">
          <Text style={s.laterText}>Later</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  bar: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8,
    backgroundColor: Colors.primaryDark, paddingBottom: 8, paddingHorizontal: 12,
    zIndex: 1, elevation: 8, // above the screens it overlaps
  },
  text: { flex: 1, color: '#FFF', fontSize: 13, fontWeight: '700' },
  buttons: { flexDirection: 'row', gap: 4 },
  button: { minHeight: TOUCH_TARGET, minWidth: TOUCH_TARGET, paddingHorizontal: 12, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  download: { backgroundColor: '#FFF' },
  downloadText: { color: Colors.primaryDark, fontSize: 13, fontWeight: '700' },
  laterText: { color: '#FFF', fontSize: 13, fontWeight: '600' },
});

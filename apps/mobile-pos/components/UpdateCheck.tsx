import { View, Text, TouchableOpacity, ActivityIndicator, Linking, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Updates from 'expo-updates';
import { useState } from 'react';
import { Colors } from '../constants/theme';
import { updateErrorMessage } from '../lib/appUpdates';
import { APP_VERSION } from '../lib/buildInfo';
import { APK_NAME } from '../lib/appRelease';
import { apkUrl, checkFromButton, fetchLatestVersion } from '../lib/newVersion';

type State =
  | { kind: 'idle' }
  | { kind: 'busy'; step: 'checking' | 'downloading' }
  | { kind: 'message'; text: string; tone: 'ok' | 'error' }
  | { kind: 'new-version'; version: string }
  | { kind: 'ready' };

/**
 * A "Check for updates" row for the About / Profile screen. It looks for a newer app first (an APK to download and
 * install), then for a small update, which it downloads quietly before asking to restart.
 */
export default function UpdateCheck() {
  const [state, setState] = useState<State>({ kind: 'idle' });

  async function run() {
    setState({ kind: 'busy', step: 'checking' });
    try {
      // A small update is checked first-hand only when no newer app exists, and downloaded only when there is one.
      const outcome = await checkFromButton({
        running: APP_VERSION,
        latest: () => fetchLatestVersion(APK_NAME),
        updates: {
          isEnabled: Updates.isEnabled,
          checkForUpdateAsync: () => Updates.checkForUpdateAsync(),
          fetchUpdateAsync: async () => {
            setState({ kind: 'busy', step: 'downloading' });
            return Updates.fetchUpdateAsync();
          },
        },
      });
      if (outcome.kind === 'new-version') setState({ kind: 'new-version', version: outcome.version });
      else if (outcome.kind === 'downloaded') setState({ kind: 'ready' });
      else if (outcome.kind === 'could-not-check') {
        setState({ kind: 'message', text: 'Could not check for a newer version. Check your internet connection and try again.', tone: 'error' });
      }
      else if (outcome.kind === 'up-to-date') setState({ kind: 'message', text: 'You have the latest version.', tone: 'ok' });
      else setState({ kind: 'message', text: 'Updates are not available in a development build.', tone: 'error' });
    } catch (e) {
      setState({ kind: 'message', text: updateErrorMessage(e), tone: 'error' });
    }
  }

  const busy = state.kind === 'busy';
  return (
    <View style={s.wrap}>
      {state.kind === 'new-version' ? (
        <>
          <Text style={[s.msg, { color: Colors.success, marginTop: 0, marginBottom: 8 }]}>Version {state.version} is available.</Text>
          <TouchableOpacity
            style={s.btn}
            onPress={() => void Linking.openURL(apkUrl(APK_NAME)).catch(() => undefined)}
            accessibilityRole="button"
            accessibilityLabel={`Download version ${state.version}`}
          >
            <Ionicons name="download-outline" size={20} color="#FFF" />
            <Text style={s.btnText}>Download</Text>
          </TouchableOpacity>
        </>
      ) : state.kind === 'ready' ? (
        <TouchableOpacity
          style={s.btn}
          onPress={() => void Updates.reloadAsync()}
          accessibilityRole="button"
          accessibilityLabel="Restart to apply the update"
        >
          <Ionicons name="refresh-circle" size={20} color="#FFF" />
          <Text style={s.btnText}>Update ready — restart now</Text>
        </TouchableOpacity>
      ) : (
        <TouchableOpacity
          style={[s.btn, s.btnOutline, busy && { opacity: 0.7 }]}
          onPress={() => void run()}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel="Check for updates"
        >
          {busy ? <ActivityIndicator color={Colors.primary} /> : <Ionicons name="cloud-download-outline" size={20} color={Colors.primary} />}
          <Text style={[s.btnText, { color: Colors.primary }]}>
            {state.kind === 'busy' ? (state.step === 'downloading' ? 'Downloading update…' : 'Checking…') : 'Check for updates'}
          </Text>
        </TouchableOpacity>
      )}
      {state.kind === 'message' && (
        <Text style={[s.msg, { color: state.tone === 'error' ? Colors.error : Colors.success }]}>{state.text}</Text>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { marginTop: 12 },
  btn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    paddingVertical: 12, borderRadius: 12, backgroundColor: Colors.primary, minHeight: 44,
  },
  btnOutline: { backgroundColor: 'transparent', borderWidth: 1.5, borderColor: Colors.primary },
  btnText: { color: '#FFF', fontSize: 15, fontWeight: '700' },
  msg: { marginTop: 8, fontSize: 13, textAlign: 'center' },
});

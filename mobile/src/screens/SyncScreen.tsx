import { useEffect, useRef, useState } from 'react';
import { Alert, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { Screen } from '../components/Screen';
import { Card } from '../components/Card';
import { Button } from '../components/Button';
import { Chip } from '../components/Chip';
import { Field } from '../components/Field';
import { Banner } from '../components/Banner';
import { ModalSheet } from '../components/ModalSheet';
import { useToast } from '../components/Toast';
import { useNavigation } from '../nav-context';
import { useStore } from '../store/useStore';
import {
  APP_VERSION,
  AVOCADO_CLOUD_URL,
  changePassword,
  deleteSnapshot,
  diffSnapshots,
  health,
  hasStoredSession,
  listSnapshots,
  login,
  loginWithGoogle,
  logout,
  me,
  normalizeBaseUrl,
  pushSnapshot,
  register,
  SnapshotDiff,
  SyncError,
} from '../lib/sync';
import { formatBytes } from '../lib/snapshot';
import { scheduleLink, useCallScheduleStatus } from '../lib/scheduleSync';
import { formatDateTime, formatDate } from '../lib/dates';
import { AuthSession, SnapshotMeta } from '../types';
import { colors, radii, spacing, fonts, text } from '../theme';

type AuthMode = 'login' | 'register';

function errorMessage(error: unknown): string {
  if (error instanceof SyncError) return error.message;
  if (error instanceof Error) return error.message;
  return 'Something went wrong. Try again.';
}

function shortChecksum(checksum: string): string {
  return checksum ? `${checksum.slice(0, 8)}…` : '—';
}

function changeValue(value: unknown): string {
  if (value === null || value === undefined) return 'empty';
  if (typeof value === 'string') return value.length > 80 ? `${value.slice(0, 80)}…` : value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  const json = JSON.stringify(value);
  return json.length > 90 ? `${json.slice(0, 90)}…` : json;
}

export function SyncScreen() {
  const navigation = useNavigation();
  const toast = useToast();
  const profile = useStore((state) => state.profile);
  const settings = useStore((state) => state.settings);
  const syncAccount = useStore((state) => state.syncAccount);
  const currentScheduleLink = scheduleLink(settings.sync_server_url, syncAccount?.id);
  const scheduleEnabled = !!currentScheduleLink && settings.schedule_sync_link === currentScheduleLink;
  const scheduleStatus = useCallScheduleStatus((state) => state.status);
  const storedSnapshots = useStore((state) => state.snapshots);
  const updateProfile = useStore((state) => state.updateProfile);
  const updateSettings = useStore((state) => state.updateSettings);
  const setSyncAccount = useStore((state) => state.setSyncAccount);
  const setSnapshots = useStore((state) => state.setSnapshots);
  const addSnapshot = useStore((state) => state.addSnapshot);
  const removeSnapshot = useStore((state) => state.removeSnapshot);

  const [serverUrl, setServerUrl] = useState(settings.sync_server_url);
  const [signedIn, setSignedIn] = useState(false);
  const [checking, setChecking] = useState(true);
  const [authMode, setAuthMode] = useState<AuthMode>('login');
  const [email, setEmail] = useState(syncAccount?.email ?? '');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState(profile.name);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [history, setHistory] = useState<SnapshotMeta[]>(storedSnapshots);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [diff, setDiff] = useState<SnapshotDiff | null>(null);
  const [diffOpen, setDiffOpen] = useState(false);
  const googleAttempt = useRef<AbortController | null>(null);

  useEffect(() => () => googleAttempt.current?.abort(), []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const stored = await hasStoredSession();
        if (!stored) return;
        const base = normalizeBaseUrl(settings.sync_server_url);
        const user = await me(base);
        if (cancelled) return;
        setSyncAccount(user);
        setSignedIn(true);
        const list = await listSnapshots(base);
        if (cancelled) return;
        setHistory(list);
        setSnapshots(list);
      } catch (caught) {
        if (!cancelled) {
          const unauthorized = caught instanceof SyncError && (caught.status === 401 || caught.status === 403);
          if (useStore.getState().syncAccount && !unauthorized) {
            setSignedIn(true);
            setError(errorMessage(caught));
          } else {
            setSignedIn(false);
            setSyncAccount(null);
          }
        }
      } finally {
        if (!cancelled) setChecking(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // Intentionally once per mount: the server URL is read from the store snapshot.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function baseUrlOrError(): string | null {
    try {
      return normalizeBaseUrl(serverUrl);
    } catch (caught) {
      setError(errorMessage(caught));
      return null;
    }
  }

  async function refreshHistory() {
    const base = baseUrlOrError();
    if (!base) return;
    try {
      const list = await listSnapshots(base);
      setHistory(list);
      setSnapshots(list);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  async function testConnection() {
    const base = baseUrlOrError();
    if (!base) return;
    setBusy('test');
    setError(null);
    setStatus(null);
    try {
      const result = await health(base);
      setStatus(`Server reachable${result.status ? ` · ${result.status}` : ''}.`);
      updateSettings({ sync_server_url: base });
      toast.show('The sync server answered.', 'success');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(null);
    }
  }

  async function authenticate() {
    const base = baseUrlOrError();
    if (!base) return;
    if (!email.trim() || !password) {
      setError('Enter your email and password.');
      return;
    }
    if (authMode === 'register' && password.length < 8) {
      setError('Use at least 8 characters for the sync password.');
      return;
    }
    setBusy('auth');
    setError(null);
    setStatus(null);
    try {
      const session =
        authMode === 'register'
          ? await register(base, email, password, displayName || profile.name)
          : await login(base, email, password);
      await finishSignIn(base, session, authMode === 'register');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(null);
    }
  }

  async function finishSignIn(base: string, session: AuthSession, registration = false) {
    setSignedIn(true);
    setSyncAccount(session.user);
    setPassword('');
    setServerUrl(base);
    updateSettings({ sync_server_url: base });
    if (!profile.email) updateProfile({ email: session.user.email });
    setStatus(registration ? 'Account created. Sign-in is active.' : 'Signed in. Nothing uploaded yet.');
    toast.show(registration ? 'Sync account created.' : 'Signed in to sync.', 'success');
    const list = await listSnapshots(base);
    setHistory(list);
    setSnapshots(list);
  }

  async function authenticateGoogle() {
    if (busy || googleAttempt.current) return;
    const attempt = new AbortController();
    googleAttempt.current = attempt;
    setBusy('google');
    setError(null);
    setStatus(null);
    try {
      const session = await loginWithGoogle(attempt.signal);
      if (session) await finishSignIn(AVOCADO_CLOUD_URL, session);
    } catch (caught) {
      if (!attempt.signal.aborted) setError(errorMessage(caught));
    } finally {
      googleAttempt.current = null;
      setBusy(null);
    }
  }

  async function signOut() {
    const baseUrl = settings.sync_server_url || serverUrl;
    setBusy('logout');
    setError(null);
    try {
      if (baseUrl) await logout(baseUrl);
    } finally {
      setSignedIn(false);
      setSyncAccount(null);
      setHistory([]);
      setSnapshots([]);
      setBusy(null);
      toast.show('Signed out. Local data is untouched.', 'info');
    }
  }

  async function syncNow() {
    const base = baseUrlOrError();
    if (!base) return;
    if (!signedIn) {
      setError('Sign in to the desktop server first.');
      return;
    }
    setBusy('sync');
    setError(null);
    setStatus(null);
    try {
      const payload = useStore.getState().snapshotPayload();
      const result = await pushSnapshot(base, payload, {
        platform: Platform.OS,
        app_version: APP_VERSION,
        name: profile.name.trim() || 'Avocado phone',
      });
      addSnapshot(result);
      setHistory((current) => [result, ...current.filter((item) => item.id !== result.id)]);
      setStatus(`Snapshot uploaded · ${formatBytes(result.size_bytes ?? 0)} · checksum ${shortChecksum(result.checksum)}.`);
      toast.show('Snapshot uploaded. Desktop can view it now.', 'success');
      updateSettings({ sync_server_url: base });
      await refreshHistory();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(null);
    }
  }

  async function remove(snapshot: SnapshotMeta) {
    const base = baseUrlOrError();
    if (!base) return;
    setBusy(`delete-${snapshot.id}`);
    setError(null);
    try {
      await deleteSnapshot(base, snapshot.id);
      setHistory((current) => current.filter((item) => item.id !== snapshot.id));
      removeSnapshot(snapshot.id);
      toast.show('Snapshot deleted from the server. Local data is untouched.', 'success');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(null);
    }
  }

  async function compareLatest() {
    const base = baseUrlOrError();
    if (!base || history.length < 2) return;
    const current = history[0];
    const previous = history[1];
    if (!current || !previous) return;
    setBusy('diff');
    setError(null);
    try {
      const result = await diffSnapshots(base, current.id, previous.id);
      setDiff(result);
      setDiffOpen(true);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(null);
    }
  }

  async function submitPassword() {
    const base = baseUrlOrError();
    if (!base) return;
    if (newPassword.length < 8) {
      toast.show('Use at least 8 characters for the new password.', 'warning');
      return;
    }
    setBusy('password');
    setError(null);
    try {
      await changePassword(base, currentPassword, newPassword);
      setPasswordOpen(false);
      setCurrentPassword('');
      setNewPassword('');
      setSignedIn(false);
      setSyncAccount(null);
      setHistory([]);
      setSnapshots([]);
      toast.show('Password changed. Every session was revoked; sign in again.', 'success');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(null);
    }
  }

  if (checking) {
    return (
      <Screen title="Sync" subtitle="Checking your saved session…" onBack={() => navigation.pop()}>
        <Card style={styles.centerCard}>
          <Ionicons name="sync-outline" size={26} color={colors.sage} />
          <Text style={styles.centerText}>Checking this device’s key store…</Text>
        </Card>
      </Screen>
    );
  }

  return (
    <Screen
      title="Sync"
      subtitle="Snapshots are immutable and upload only when you press Sync. The desktop is read-only."
      onBack={() => navigation.pop()}
      headerLayout="stacked"
      right={
        signedIn ? (
          <Chip label="Connected" tone="sage" icon="checkmark-circle-outline" />
        ) : (
          <Chip label="Offline" icon="cloud-offline-outline" />
        )
      }
    >
      {error ? <Banner tone="error" title="Sync problem" message={error} onDismiss={() => setError(null)} /> : null}
      {status ? <Banner tone="success" message={status} onDismiss={() => setStatus(null)} /> : null}

      <Card style={styles.card}>
        <View style={styles.cardHeading}>
          <View style={styles.iconCircle}>
            <Ionicons name="server-outline" size={18} color={colors.deep} />
          </View>
          <View style={styles.flex}>
            <Text style={styles.cardTitle}>Desktop sync</Text>
            <Text style={styles.cardCaption}>
              {signedIn ? 'Sign out to change the sync address.' : 'Enter the HTTPS address of your sync server or desktop tunnel.'}
            </Text>
          </View>
        </View>
        <Field
          label="HTTPS server URL"
          value={serverUrl}
          editable={!checking && !signedIn && !busy}
          onChangeText={setServerUrl}
          placeholder="https://sync.example.com"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
        />
        <View style={styles.row}>
          <Button
            label="Test connection"
            icon="pulse-outline"
            size="sm"
            variant="secondary"
            loading={busy === 'test'}
            disabled={!!busy}
            onPress={() => void testConnection()}
            style={styles.testButton}
          />
          <Text style={styles.urlHint}>
            Open Avocado Desktop while you sync.
          </Text>
        </View>
      </Card>

      {!signedIn ? (
        <Card style={styles.card}>
          <View style={styles.authHeader}>
            <View style={styles.segment}>
              <Pressable
                onPress={() => setAuthMode('login')}
                accessibilityRole="tab"
                accessibilityState={{ selected: authMode === 'login' }}
                style={[styles.segmentItem, authMode === 'login' && styles.segmentActive]}
              >
                <Text style={[styles.segmentLabel, authMode === 'login' && styles.segmentLabelActive]}>Sign in</Text>
              </Pressable>
              <Pressable
                onPress={() => setAuthMode('register')}
                accessibilityRole="tab"
                accessibilityState={{ selected: authMode === 'register' }}
                style={[styles.segmentItem, authMode === 'register' && styles.segmentActive]}
              >
                <Text style={[styles.segmentLabel, authMode === 'register' && styles.segmentLabelActive]}>Create account</Text>
              </Pressable>
            </View>
          </View>
          <Text style={styles.cardCaption}>
            {authMode === 'login'
              ? 'Use the same account on the desktop viewer.'
              : 'A local email/password account on your own server. Not a cloud account.'}
          </Text>
          {authMode === 'register' ? (
            <Field label="Display name" value={displayName} onChangeText={setDisplayName} placeholder="Your name" />
          ) : null}
          <Field
            label="Email"
            value={email}
            onChangeText={setEmail}
            placeholder="you@example.com"
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
          />
          <Field
            label="Password"
            value={password}
            onChangeText={setPassword}
            placeholder={authMode === 'register' ? 'At least 8 characters' : 'Your password'}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
          />
          <Button
            label={authMode === 'register' ? 'Create and sign in' : 'Sign in'}
            icon={authMode === 'register' ? 'person-add-outline' : 'log-in-outline'}
            fullWidth
            loading={busy === 'auth'}
            disabled={!!busy}
            onPress={() => void authenticate()}
          />
          {Platform.OS === 'android' ? (
            busy === 'google' ? (
              <Button label="Cancel Google sign-in" fullWidth variant="secondary" onPress={() => googleAttempt.current?.abort()} />
            ) : (
              <>
                <Button label="Sign in with Google" icon="logo-google" fullWidth variant="secondary" disabled={!!busy} onPress={() => void authenticateGoogle()} />
                <Text style={styles.cardCaption}>Google connects to Avocado Cloud sync.</Text>
              </>
            )
          ) : null}
        </Card>
      ) : (
        <Card style={styles.card}>
          <View style={styles.accountRow}>
            <View style={styles.accountAvatar}>
              <Ionicons name="person-outline" size={18} color={colors.deep} />
            </View>
            <View style={styles.flex}>
              <Text style={styles.cardTitle}>{syncAccount?.display_name || syncAccount?.email || 'Signed in'}</Text>
              <Text style={styles.cardCaption}>{syncAccount?.email ?? 'Sync account'}</Text>
            </View>
            <Button label="Sign out" size="sm" variant="secondary" loading={busy === 'logout'} onPress={() => void signOut()} />
          </View>

          <View style={styles.syncBox}>
            <View style={styles.flex}>
              <Text style={styles.syncTitle}>Upload a snapshot</Text>
              <Text style={styles.cardCaption}>
                {history.length === 0
                  ? 'No snapshots yet. This is the first.'
                  : `${history.length} on the server · latest ${formatDate(history[0]?.created_at ?? null)}`}
              </Text>
            </View>
            <Button
              label="Sync now"
              icon="cloud-upload-outline"
              variant="gold"
              loading={busy === 'sync'}
              onPress={() => void syncNow()}
            />
          </View>
          <Text style={styles.note}>
            Includes conversations, promises, people and assistant chat. Excludes API keys, passwords, tokens and audio.
          </Text>

          <View style={styles.syncBox}>
            <View style={styles.flex}>
              <Text style={styles.syncTitle}>Automatic schedule sync</Text>
              <Text style={styles.cardCaption}>
                {scheduleEnabled
                  ? scheduleStatus || 'Connecting…'
                  : 'Share your plan with the schedule website and receive entries created by phone calls.'}
              </Text>
            </View>
            <Button
              label={scheduleEnabled ? 'Turn off' : 'Turn on'}
              variant="secondary"
              size="sm"
              onPress={() => updateSettings({ schedule_sync_link: scheduleEnabled ? '' : currentScheduleLink })}
            />
          </View>

          <View style={styles.linkRow}>
            <Button label="Change password" icon="key-outline" size="sm" variant="ghost" onPress={() => setPasswordOpen(true)} />
            <Button label="Refresh history" icon="refresh" size="sm" variant="ghost" onPress={() => void refreshHistory()} />
          </View>
        </Card>
      )}

      {signedIn ? (
        <>
          <View style={styles.historyHeader}>
            <Text style={styles.historyTitle}>Snapshots</Text>
            <View style={styles.historyActions}>
              {history.length >= 2 ? (
                <Button
                  label="Changes"
                  icon="git-compare-outline"
                  size="sm"
                  variant="secondary"
                  loading={busy === 'diff'}
                  onPress={() => void compareLatest()}
                />
              ) : null}
              <Chip label={`${history.length}`} />
            </View>
          </View>

          {history.length === 0 ? (
            <Card style={styles.emptyCard}>
              <Ionicons name="cloud-outline" size={24} color={colors.sage} />
              <Text style={styles.emptyTitle}>Nothing uploaded yet</Text>
              <Text style={styles.cardCaption}>Press Sync now above. The desktop only sees what you send.</Text>
            </Card>
          ) : (
            <View style={styles.list}>
              {history.map((snapshot, index) => (
                <Card key={snapshot.id} style={styles.snapshotCard}>
                  <View style={styles.snapshotTop}>
                    <View style={[styles.snapshotIndex, index === 0 && styles.snapshotIndexLatest]}>
                      <Text style={[styles.snapshotIndexText, index === 0 && styles.snapshotIndexTextLatest]}>
                        {history.length - index}
                      </Text>
                    </View>
                    <View style={styles.flex}>
                      <View style={styles.snapshotTitleRow}>
                        <Text style={styles.snapshotDate}>{formatDateTime(snapshot.created_at)}</Text>
                        {index === 0 ? <Chip label="Latest" tone="sage" /> : null}
                      </View>
                      <Text style={styles.cardCaption}>
                        {formatBytes(snapshot.size_bytes ?? 0)} · checksum {shortChecksum(snapshot.checksum)} · schema v{snapshot.schema_version ?? 1}
                      </Text>
                      {snapshot.device ? (
                        <Text style={styles.device}>
                          {snapshot.device.name} · {snapshot.device.platform} · app {snapshot.device.app_version}
                        </Text>
                      ) : null}
                    </View>
                    <Button
                      iconOnly
                      icon="trash-outline"
                      size="sm"
                      variant="secondary"
                      loading={busy === `delete-${snapshot.id}`}
                      accessibilityLabel="Delete snapshot"
                      onPress={() =>
                        Alert.alert(
                          'Delete this server snapshot?',
                          'This removes the server copy only. The phone and its data are untouched.',
                          [
                            { text: 'Keep', style: 'cancel' },
                            { text: 'Delete', style: 'destructive', onPress: () => void remove(snapshot) },
                          ],
                        )
                      }
                    />
                  </View>
                </Card>
              ))}
            </View>
          )}
        </>
      ) : null}

      <Text style={styles.footerNote}>
        Tokens are stored in the device keystore. Expired access tokens refresh once automatically. No background sync exists.
      </Text>

      <ModalSheet
        visible={passwordOpen}
        onClose={() => setPasswordOpen(false)}
        title="Change sync password"
        subtitle="Every refresh token is revoked, on every device."
        footer={
          <Button
            label="Change password and sign out"
            icon="key-outline"
            fullWidth
            loading={busy === 'password'}
            onPress={() => void submitPassword()}
          />
        }
      >
        <Field
          label="Current password"
          value={currentPassword}
          onChangeText={setCurrentPassword}
          secureTextEntry
          autoCapitalize="none"
        />
        <Field
          label="New password"
          value={newPassword}
          onChangeText={setNewPassword}
          secureTextEntry
          autoCapitalize="none"
          hint="At least 8 characters."
        />
        <Text style={styles.note}>
          You will need to sign in again here and on the desktop. Local data on this phone is not affected.
        </Text>
      </ModalSheet>

      <ModalSheet
        visible={diffOpen}
        onClose={() => setDiffOpen(false)}
        title="What changed"
        subtitle={diff ? `${formatDate(diff.from)} → ${formatDate(diff.to)} · ${diff.changes.length} changes` : undefined}
      >
        {diff && diff.changes.length === 0 ? (
          <Text style={styles.note}>These two snapshots are identical.</Text>
        ) : null}
        {diff?.changes.slice(0, 60).map((change, index) => (
          <View key={`${change.path}-${index}`} style={styles.changeRow}>
            <Chip
              label={change.kind}
              tone={change.kind === 'added' ? 'sage' : change.kind === 'removed' ? 'danger' : 'gold'}
            />
            <Text style={styles.changePath}>{change.path}</Text>
            <Text style={styles.changeValues}>
              {changeValue(change.before)} → {changeValue(change.after)}
            </Text>
          </View>
        ))}
        {diff && diff.changes.length > 60 ? (
          <Text style={styles.note}>Showing the first 60 changes.</Text>
        ) : null}
      </ModalSheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  card: { gap: spacing.md, marginBottom: spacing.md },
  cardHeading: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  iconCircle: {
    width: 38,
    height: 38,
    borderRadius: radii.md,
    backgroundColor: colors.sageSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardTitle: { ...text.small, fontFamily: fonts.sansBold, fontSize: 14.5 },
  cardCaption: { ...text.tiny, color: colors.muted, lineHeight: 16 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.md },
  testButton: { flexBasis: 130, flexGrow: 1 },
  urlHint: { ...text.micro, fontSize: 11, color: colors.faint, lineHeight: 13, flexBasis: 130, flexGrow: 1, flexShrink: 1 },
  authHeader: { flexDirection: 'row' },
  segment: {
    flexDirection: 'row',
    backgroundColor: colors.creamDeep,
    borderRadius: radii.md,
    padding: 3,
    flex: 1,
  },
  segmentItem: {
    flex: 1,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
    borderRadius: radii.sm,
  },
  segmentLabel: {
    textAlign: 'center',
    borderRadius: radii.sm,
    ...text.tiny,
    fontFamily: fonts.sansBold,
    color: colors.muted,
    overflow: 'hidden',
  },
  segmentActive: { backgroundColor: colors.surface },
  segmentLabelActive: { color: colors.deep },
  accountRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  accountAvatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.sageSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  syncBox: {
    backgroundColor: colors.goldSoft,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: '#E9D3A2',
    padding: spacing.md,
    gap: spacing.sm,
  },
  syncTitle: { ...text.small, fontFamily: fonts.sansBold, color: '#6E5214' },
  note: { ...text.micro, fontSize: 11, color: colors.faint, lineHeight: 15 },
  linkRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  historyHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: spacing.sm, marginBottom: spacing.sm },
  historyTitle: { ...text.heading, fontSize: 17 },
  historyActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  list: { gap: spacing.sm },
  snapshotCard: { padding: spacing.md },
  snapshotTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  snapshotIndex: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.creamDeep,
    alignItems: 'center',
    justifyContent: 'center',
  },
  snapshotIndexLatest: { backgroundColor: colors.sage },
  snapshotIndexText: { ...text.small, fontFamily: fonts.sansBold, color: colors.muted },
  snapshotIndexTextLatest: { color: colors.cream },
  snapshotTitleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: 2 },
  snapshotDate: { ...text.tiny, fontFamily: fonts.sansBold, color: colors.ink },
  device: { ...text.micro, fontSize: 11, color: colors.faint, marginTop: 2 },
  emptyCard: { alignItems: 'center', paddingVertical: spacing.xxl, gap: spacing.sm },
  emptyTitle: { ...text.small, fontFamily: fonts.sansBold },
  centerCard: { alignItems: 'center', paddingVertical: spacing.xxl, gap: spacing.md },
  centerText: { ...text.small, color: colors.muted },
  changeRow: { gap: 4, borderBottomWidth: 1, borderBottomColor: colors.border, paddingBottom: spacing.sm, marginBottom: spacing.sm },
  changePath: { ...text.mono, fontSize: 11, color: colors.deep },
  changeValues: { ...text.tiny, color: colors.muted, lineHeight: 16 },
  footerNote: { ...text.micro, fontSize: 11, color: colors.faint, textAlign: 'center', marginTop: spacing.lg, lineHeight: 14 },
});

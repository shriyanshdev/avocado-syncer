import { useEffect, useState } from 'react';
import { Alert, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, useWindowDimensions, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';

import { Screen } from '../components/Screen';
import { Card } from '../components/Card';
import { Button } from '../components/Button';
import { Chip } from '../components/Chip';
import { Field } from '../components/Field';
import { Banner } from '../components/Banner';
import { useToast } from '../components/Toast';
import { useNavigation } from '../nav-context';
import { useStore } from '../store/useStore';
import { hasLlmKey, hasSttKey, setLlmKey, setSttKey } from '../lib/secure';
import { LLM_PROVIDERS } from '../lib/llm';
import { STT_LABEL } from '../lib/stt';
import { exportSnapshot } from '../lib/export';
import { decryptBackup, exportEncryptedBackup } from '../lib/backup';
import { pendingReminderCount, requestNotificationPermission } from '../lib/notifications';
import { APP_VERSION } from '../lib/sync';
import { parseExclusionInput, describeRule } from '../lib/exclusions';
import { formatBytes } from '../lib/snapshot';
import { pickCallFolder } from '../lib/callFolder';
import { scanCallRecordings } from '../lib/callPipeline';
import { CallFilterMode, LLMProvider, STTProvider } from '../types';
import { colors, radii, spacing, fonts, text } from '../theme';

const sttProviders: STTProvider[] = ['elevenlabs', 'fishaudio'];
const llmProviders = Object.keys(LLM_PROVIDERS) as LLMProvider[];
const callFilterOptions = [
  {
    mode: 'off',
    title: 'No restrictions',
    caption: 'Transcribe every call recording.',
    icon: 'chatbubbles-outline',
  },
  {
    mode: 'exclude',
    title: 'Exclude numbers',
    caption: 'Skip calls from the numbers on your list. Transcribe everyone else.',
    icon: 'ban-outline',
  },
  {
    mode: 'include',
    title: 'Include numbers',
    caption: 'Only transcribe calls from the numbers on your list. Ignore everyone else.',
    icon: 'checkmark-circle-outline',
  },
] as const satisfies ReadonlyArray<{
  mode: CallFilterMode;
  title: string;
  caption: string;
  icon: keyof typeof Ionicons.glyphMap;
}>;

export function SettingsScreen() {
  const navigation = useNavigation();
  const toast = useToast();
  const { width } = useWindowDimensions();
  const narrowProfile = width < 380;
  const profile = useStore((state) => state.profile);
  const settings = useStore((state) => state.settings);
  const contacts = useStore((state) => state.contacts);
  const conversations = useStore((state) => state.conversations);
  const tasks = useStore((state) => state.tasks);
  const meetings = useStore((state) => state.meetings);
  const reminders = useStore((state) => state.reminders);
  const syncAccount = useStore((state) => state.syncAccount);
  const updateProfile = useStore((state) => state.updateProfile);
  const updateSettings = useStore((state) => state.updateSettings);
  const addExclusion = useStore((state) => state.addExclusion);
  const removeExclusion = useStore((state) => state.removeExclusion);
  const restoreBackup = useStore((state) => state.restoreBackup);

  const [sttKey, setSttKeyValue] = useState('');
  const [llmKey, setLlmKeyValue] = useState('');
  const [sttKeySet, setSttKeySet] = useState(settings.stt_key_set);
  const [llmKeySet, setLlmKeySet] = useState(settings.llm_key_set);
  const [savingStt, setSavingStt] = useState(false);
  const [savingLlm, setSavingLlm] = useState(false);
  const [filterInput, setFilterInput] = useState('');
  const [exporting, setExporting] = useState(false);
  const [scheduled, setScheduled] = useState(0);
  const [folderBusy, setFolderBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [backupPassword, setBackupPassword] = useState('');
  const [backupBusy, setBackupBusy] = useState<'export' | 'restore' | null>(null);

  useEffect(() => {
    void hasSttKey(settings.stt_provider).then(setSttKeySet);
  }, [settings.stt_provider]);

  useEffect(() => {
    void hasLlmKey(settings.llm_provider).then(setLlmKeySet);
  }, [settings.llm_provider]);

  useEffect(() => {
    void pendingReminderCount().then(setScheduled);
  }, [reminders.length]);

  async function saveSttKey() {
    setSavingStt(true);
    try {
      await setSttKey(settings.stt_provider, sttKey);
      const present = await hasSttKey(settings.stt_provider);
      setSttKeySet(present);
      updateSettings({ stt_key_set: present });
      setSttKeyValue('');
      toast.show(present ? `${STT_LABEL[settings.stt_provider]} key saved to the keystore.` : 'Key removed.', 'success');
    } catch {
      toast.show('Could not save the key. Check device storage and try again.', 'error');
    } finally {
      setSavingStt(false);
    }
  }

  async function saveLlmKey() {
    setSavingLlm(true);
    try {
      await setLlmKey(settings.llm_provider, llmKey);
      const present = await hasLlmKey(settings.llm_provider);
      setLlmKeySet(present);
      updateSettings({ llm_key_set: present });
      setLlmKeyValue('');
      toast.show(present ? `${LLM_PROVIDERS[settings.llm_provider].label} key saved to the keystore.` : 'Key removed.', 'success');
    } catch {
      toast.show('Could not save the key. Check device storage and try again.', 'error');
    } finally {
      setSavingLlm(false);
    }
  }

  async function toggleNotifications(next: boolean) {
    if (!next) {
      updateSettings({ notifications_enabled: false });
      return;
    }
    const granted = await requestNotificationPermission();
    if (!granted) {
      updateSettings({ notifications_enabled: false });
      toast.show('Notification permission was not granted. Enable it in Android settings.', 'warning');
      return;
    }
    updateSettings({ notifications_enabled: true });
    setScheduled(await pendingReminderCount());
  }

  async function doExport() {
    setExporting(true);
    try {
      const payload = useStore.getState().snapshotPayload();
      const result = await exportSnapshot(payload);
      if (result.mode === 'shared') toast.show('Snapshot ready to share. No keys are included.', 'success');
      else if (result.mode === 'saved') toast.show(`Saved ${result.fileName} on this phone.`, 'success');
      else toast.show('Snapshot JSON copied to the clipboard.', 'success');
    } catch (caught) {
      toast.show(caught instanceof Error ? caught.message : 'Export failed.', 'error');
    } finally {
      setExporting(false);
    }
  }

  async function doEncryptedBackup() {
    if (backupPassword.length < 8) {
      toast.show('Use a backup password with at least 8 characters.', 'warning');
      return;
    }
    setBackupBusy('export');
    try {
      const result = await exportEncryptedBackup(useStore.getState(), backupPassword);
      if (result.mode === 'shared') toast.show('Encrypted backup ready to save. Keep the password safe.', 'success');
      else if (result.mode === 'saved') toast.show(`Saved ${result.fileName} on this phone.`, 'success');
      else toast.show('Encrypted backup copied to the clipboard.', 'success');
    } catch (caught) {
      toast.show(caught instanceof Error ? caught.message : 'Backup failed.', 'error');
    } finally {
      setBackupBusy(null);
    }
  }

  async function doRestoreBackup() {
    if (!backupPassword) {
      toast.show('Enter the backup password first.', 'warning');
      return;
    }
    setBackupBusy('restore');
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        type: ['application/octet-stream', 'application/json', '*/*'],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (picked.canceled || !picked.assets[0]) return;
      const asset = picked.assets[0];
      const text = await FileSystem.readAsStringAsync(asset.uri, {
        encoding: FileSystem.EncodingType.UTF8,
      });
      const data = await decryptBackup(text, backupPassword);
      if (asset.uri.startsWith('file://')) {
        void FileSystem.deleteAsync(asset.uri, { idempotent: true }).catch(() => undefined);
      }
      Alert.alert(
        'Restore this backup?',
        'This replaces the conversations, promises, people, and settings currently on this phone. Provider keys and the desktop sync session are kept.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Restore',
            style: 'destructive',
            onPress: () => {
              restoreBackup(data);
              setBackupPassword('');
              toast.show('Backup restored. Provider keys were not included.', 'success');
            },
          },
        ],
      );
    } catch (caught) {
      toast.show(caught instanceof Error ? caught.message : 'Restore failed.', 'error');
    } finally {
      setBackupBusy(null);
    }
  }

  async function chooseCallFolder() {
    if (Platform.OS !== 'android') {
      toast.show('Folder scanning uses Android’s document picker. Choose an audio file instead.', 'info');
      return;
    }
    setFolderBusy(true);
    try {
      const folder = await pickCallFolder();
      if (!folder) return;
      updateSettings({
        call_recording_folder_uri: folder.uri,
        call_recording_folder_name: folder.name,
      });
      toast.show(
        settings.auto_import_call_recordings
          ? `Watching ${folder.name} for new call recordings.`
          : `Folder connected. Use Scan now whenever you want to import.`,
        'success',
      );
    } catch (caught) {
      toast.show(caught instanceof Error ? caught.message : 'Could not open that folder.', 'error');
    } finally {
      setFolderBusy(false);
    }
  }

  async function scanNow() {
    setScanning(true);
    try {
      const result = await scanCallRecordings(settings.call_recording_folder_uri || undefined, {
        recursive: settings.recursive_call_scan,
      });
      const bits: string[] = [];
      if (result.processed.length > 0) {
        bits.push(
          `${result.processed.length} ${result.processed.length === 1 ? 'call' : 'calls'} transcribed`,
        );
      }
      if (result.excluded > 0) bits.push(`${result.excluded} ignored by caller filter`);
      if (result.failed.length > 0) bits.push(`${result.failed.length} failed`);
      const remaining =
        result.total - result.processed.length - result.excluded - result.failed.length;
      if (remaining > 0) bits.push(`${remaining} more ready for the next scan`);
      if (result.processed.length === 0 && result.excluded === 0 && result.failed.length === 0) {
        bits.push('No new recordings found');
      }
      const suggestions = result.processed.reduce((sum, item) => sum + item.suggestionCount, 0);
      if (suggestions > 0) bits.push(`${suggestions} commitments to review`);
      toast.show(bits.join(' · '), result.failed.length > 0 ? 'warning' : 'success');
      if (result.failed.length > 0) {
        const first = result.failed[0];
        if (first) toast.show(`${first.fileName}: ${first.error}`, 'error');
      } else {
        const note = result.processed.flatMap((item) => item.notes)[0];
        if (note) toast.show(note, 'info');
      }
      const newest = result.processed[result.processed.length - 1];
      if (newest) {
        navigation.push({ name: 'review', conversationId: newest.conversation.id });
      }
    } catch (caught) {
      toast.show(caught instanceof Error ? caught.message : 'Could not scan that folder.', 'error');
    } finally {
      setScanning(false);
    }
  }

  const counts = {
    conversations: conversations.length,
    tasks: tasks.filter((task) => !task.done).length,
    meetings: meetings.filter((meeting) => meeting.status === 'scheduled').length,
    contacts: contacts.length,
  };

  return (
    <Screen title="Settings" subtitle="Keys in the device keystore. Data on this phone. Sync only when you ask.">
      <Card style={styles.profileCard}>
        <View style={styles.profileTop}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{profile.name.trim()[0]?.toUpperCase() ?? 'A'}</Text>
          </View>
          <View style={styles.flex}>
            <Text style={styles.profileName}>{profile.name.trim() || 'Your name'}</Text>
            <Text style={styles.profileSub}>{profile.email || 'Local account · no cloud login'}</Text>
          </View>
          {narrowProfile ? null : <Chip label="On this device" tone="sage" icon="phone-portrait-outline" />}
        </View>
        {narrowProfile ? (
          <View style={styles.profileChipRow}>
            <Chip label="On this device" tone="sage" icon="phone-portrait-outline" />
          </View>
        ) : null}
        <Field label="Name" value={profile.name} onChangeText={(name) => updateProfile({ name })} placeholder="What should Avocado call you?" />
        <Field
          label="Timezone"
          value={profile.timezone}
          onChangeText={(timezone) => updateProfile({ timezone })}
          placeholder="Europe/Lisbon"
          autoCapitalize="none"
          autoCorrect={false}
          hint="IANA timezone. Natural-language dates resolve here."
        />
      </Card>

      <SettingSection
        icon="mic-outline"
        title="Speech to text"
        caption={`Choose where audio is transcribed. Only ${STT_LABEL[settings.stt_provider]} needs a key.`}
        tone="sage"
      >
        <View style={styles.chipWrap}>
          {sttProviders.map((provider) => (
            <Chip
              key={provider}
              label={STT_LABEL[provider]}
              selected={settings.stt_provider === provider}
              onPress={() => {
                updateSettings({ stt_provider: provider });
                setSttKeyValue('');
                setSttKeySet(false);
              }}
            />
          ))}
        </View>
        <View style={styles.statusRow}>
          <Chip
            label={sttKeySet ? 'Key saved' : 'No key yet'}
            tone={sttKeySet ? 'sage' : 'neutral'}
            icon={sttKeySet ? 'lock-closed-outline' : 'lock-open-outline'}
          />
          <Text style={styles.statusHint}>Stored in SecureStore, never in snapshots.</Text>
        </View>
        <Field
          label={`${STT_LABEL[settings.stt_provider]} API key`}
          value={sttKey}
          onChangeText={setSttKeyValue}
          placeholder={sttKeySet ? '••••••••  (enter a new key to replace)' : 'Paste the API key'}
          secureTextEntry
          autoCapitalize="none"
          rightLabel={sttKeySet ? 'Remove' : undefined}
          onRightPress={() => {
            setSttKeyValue('');
            void setSttKey(settings.stt_provider, '').then(() => {
              setSttKeySet(false);
              updateSettings({ stt_key_set: false });
              toast.show('Speech key removed.', 'info');
            });
          }}
        />
        <Button
          label={sttKey ? 'Save key' : 'Save empty (remove)'}
          icon="key-outline"
          size="sm"
          variant="secondary"
          loading={savingStt}
          onPress={() => void saveSttKey()}
        />
      </SettingSection>

      <SettingSection
        icon="sparkles-outline"
        title="Intelligence"
        caption="Summaries, commitment extraction and the assistant all use this provider."
        tone="gold"
      >
        <View style={styles.chipWrap}>
          {llmProviders.map((provider) => (
            <Chip
              key={provider}
              label={LLM_PROVIDERS[provider].label}
              selected={settings.llm_provider === provider}
              onPress={() => {
                if (provider === settings.llm_provider) return;
                // A model name is provider-specific. Clear it so the new
                // provider's current default is used instead of a stale name.
                updateSettings({ llm_provider: provider, llm_model: '' });
                setLlmKeyValue('');
                setLlmKeySet(false);
              }}
            />
          ))}
        </View>
        <Field
          label="Model"
          value={settings.llm_model}
          onChangeText={(llm_model) => updateSettings({ llm_model })}
          placeholder={LLM_PROVIDERS[settings.llm_provider].defaultModel}
          autoCapitalize="none"
          autoCorrect={false}
          hint={`Default: ${LLM_PROVIDERS[settings.llm_provider].defaultModel} · ${LLM_PROVIDERS[settings.llm_provider].hint}`}
        />
        <View style={styles.statusRow}>
          <Chip
            label={
              settings.llm_provider === 'ollama'
                ? 'No key required'
                : llmKeySet
                  ? 'Key saved'
                  : 'No key yet'
            }
            tone={settings.llm_provider === 'ollama' || llmKeySet ? 'sage' : 'neutral'}
            icon="lock-closed-outline"
          />
          <Text style={styles.statusHint}>Direct from phone to provider.</Text>
        </View>
        {settings.llm_provider !== 'ollama' ? (
          <>
            <Field
              label={`${LLM_PROVIDERS[settings.llm_provider].label} API key`}
              value={llmKey}
              onChangeText={setLlmKeyValue}
              placeholder={llmKeySet ? '••••••••  (enter a new key to replace)' : LLM_PROVIDERS[settings.llm_provider].keyPlaceholder}
              secureTextEntry
              autoCapitalize="none"
              rightLabel={llmKeySet ? 'Remove' : undefined}
              onRightPress={() => {
                setLlmKeyValue('');
                void setLlmKey(settings.llm_provider, '').then(() => {
                  setLlmKeySet(false);
                  updateSettings({ llm_key_set: false });
                  toast.show('LLM key removed.', 'info');
                });
              }}
            />
            <Button
              label={llmKey ? 'Save key' : 'Save empty (remove)'}
              icon="key-outline"
              size="sm"
              variant="secondary"
              loading={savingLlm}
              onPress={() => void saveLlmKey()}
            />
          </>
        ) : (
          <Text style={styles.note}>
            Ollama runs at {LLM_PROVIDERS.ollama.defaultBaseUrl}. Change the model to one you have pulled. No key is stored.
          </Text>
        )}
      </SettingSection>

      <SettingSection
        icon="shield-outline"
        title="Call recording"
        caption="Speakerphone recordings only, with consent. Choose whether to transcribe every caller or filter by number."
        tone="clay"
      >
        <View style={styles.toggleRow}>
          <View style={styles.flex}>
            <Text style={styles.toggleTitle}>Allow call recording</Text>
            <Text style={styles.toggleCaption}>Turns the recorder on or off everywhere in the app.</Text>
          </View>
          <Switch
            value={settings.recording_enabled}
            onValueChange={(recording_enabled) => updateSettings({ recording_enabled })}
            trackColor={{ false: colors.borderStrong, true: colors.sage }}
            thumbColor={colors.cream}
            ios_backgroundColor={colors.borderStrong}
          />
        </View>

        <View style={styles.divider} />

        <Text style={styles.subLabel}>Who gets transcribed?</Text>
        <Text style={styles.note}>
          Phone numbers match by suffix digits, so country codes do not matter. Names match case-insensitively.
        </Text>
        <View style={styles.filterModes}>
          {callFilterOptions.map((option) => {
            const selected = settings.call_filter_mode === option.mode;
            return (
              <Pressable
                key={option.mode}
                onPress={() => updateSettings({ call_filter_mode: option.mode })}
                style={[styles.filterMode, selected && styles.filterModeSelected]}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected }}
                accessibilityLabel={option.title}
              >
                <View style={[styles.filterRadio, selected && styles.filterRadioOn]}>
                  {selected ? <View style={styles.filterRadioDot} /> : null}
                </View>
                <View style={styles.filterModeIcon}>
                  <Ionicons name={option.icon} size={16} color={selected ? colors.deep : colors.muted} />
                </View>
                <View style={styles.filterModeText}>
                  <Text style={styles.filterModeTitle}>{option.title}</Text>
                  <Text style={styles.filterModeCaption}>{option.caption}</Text>
                </View>
              </Pressable>
            );
          })}
        </View>

        {settings.call_filter_mode === 'off' ? (
          <Text style={styles.emptyNote}>
            All calls are transcribed. Choose Exclude or Include to use the caller list.
          </Text>
        ) : (
          <>
            <Text style={styles.subLabel}>
              {settings.call_filter_mode === 'include' ? 'Only these callers' : 'Callers to skip'}
            </Text>
            <Text style={styles.note}>
              {settings.call_filter_mode === 'include'
                ? 'Only calls that match this list are transcribed. Every other recording is ignored.'
                : 'Calls that match this list are ignored. Every other recording is transcribed.'}
            </Text>
            <View style={styles.exclusionAdd}>
              <View style={styles.flex}>
                <Field
                  value={filterInput}
                  onChangeText={setFilterInput}
                  placeholder={
                    settings.call_filter_mode === 'include'
                      ? 'Phone number or name to include'
                      : 'Phone number or name to exclude'
                  }
                  autoCapitalize="none"
                />
              </View>
              <Button
                iconOnly
                icon="add"
                variant="secondary"
                onPress={() => {
                  const parsed = parseExclusionInput(filterInput);
                  if (!parsed.name && !parsed.phone) {
                    toast.show('Enter a phone number or name first.', 'warning');
                    return;
                  }
                  addExclusion(parsed);
                  setFilterInput('');
                  toast.show(
                    settings.call_filter_mode === 'include'
                      ? 'Caller added to the include list.'
                      : 'Caller added to the exclude list.',
                    'success',
                  );
                }}
              />
            </View>

            {settings.call_filter_mode === 'include' && settings.excluded_callers.length === 0 ? (
              <Banner
                tone="warning"
                message="The include list is empty. Add at least one caller before scanning, or every recording will be ignored."
              />
            ) : null}

            {settings.excluded_callers.length === 0 ? (
              <Text style={styles.emptyNote}>
                {settings.call_filter_mode === 'include'
                  ? 'No callers on the include list yet.'
                  : 'No callers on the exclude list yet.'}
              </Text>
            ) : (
              <View style={styles.exclusionList}>
                {settings.excluded_callers.map((rule) => (
                  <View key={rule.id} style={styles.exclusionRow}>
                    <Ionicons
                      name={settings.call_filter_mode === 'include' ? 'checkmark-circle-outline' : 'ban-outline'}
                      size={15}
                      color={settings.call_filter_mode === 'include' ? colors.sage : colors.clay}
                    />
                    <Text style={styles.exclusionLabel} numberOfLines={1}>{describeRule(rule)}</Text>
                    <Pressable onPress={() => removeExclusion(rule.id)} hitSlop={8} accessibilityLabel="Remove from caller filter">
                      <Ionicons name="close-circle" size={18} color={colors.faint} />
                    </Pressable>
                  </View>
                ))}
              </View>
            )}
          </>
        )}
      </SettingSection>

      <SettingSection
        icon="folder-open-outline"
        title="Call recording folder"
        caption="Let Avocado find recordings your phone's call recorder already saved."
        tone="sage"
      >
        <View style={styles.statusRow}>
          <View style={styles.flex}>
            <Text style={styles.toggleTitle}>
              {settings.call_recording_folder_name || 'No folder chosen'}
            </Text>
            <Text style={styles.toggleCaption}>
              {settings.call_recording_folder_uri
                ? 'Android keeps this folder permission until you remove it.'
                : 'Pick the folder where your recorder stores call audio.'}
            </Text>
          </View>
          <Chip
            label={settings.call_recording_folder_uri ? 'Connected' : 'Not set'}
            tone={settings.call_recording_folder_uri ? 'sage' : 'neutral'}
            icon="folder-outline"
          />
        </View>

        <View style={styles.rowButtons}>
          <Button
            label={settings.call_recording_folder_uri ? 'Change folder' : 'Choose folder'}
            icon="folder-open-outline"
            variant="secondary"
            loading={folderBusy}
            onPress={() => void chooseCallFolder()}
            style={styles.wideButton}
          />
          <Button
            label="Scan now"
            icon="refresh"
            loading={scanning}
            disabled={!settings.call_recording_folder_uri || scanning}
            onPress={() => void scanNow()}
            style={styles.wideButton}
          />
        </View>

        {settings.call_recording_folder_uri ? (
          <Pressable
            onPress={() => updateSettings({ call_recording_folder_uri: '', call_recording_folder_name: '' })}
            hitSlop={8}
            accessibilityLabel="Stop using call recording folder"
            style={styles.forgetRow}
          >
            <Ionicons name="close-circle-outline" size={15} color={colors.faint} />
            <Text style={styles.forgetText}>Stop using this folder</Text>
          </Pressable>
        ) : null}

        <View style={styles.divider} />

        <View style={styles.toggleRow}>
          <View style={styles.flex}>
            <Text style={styles.toggleTitle}>Auto-import new calls</Text>
            <Text style={styles.toggleCaption}>
              When this is on, new files are transcribed when you choose the folder, when Avocado opens, and when it returns to the foreground. Callers blocked by the filter are skipped.
            </Text>
          </View>
          <Switch
            value={settings.auto_import_call_recordings}
            onValueChange={(auto_import_call_recordings) => updateSettings({ auto_import_call_recordings })}
            trackColor={{ false: colors.borderStrong, true: colors.sage }}
            thumbColor={colors.cream}
            ios_backgroundColor={colors.borderStrong}
          />
        </View>

        <View style={styles.toggleRow}>
          <View style={styles.flex}>
            <Text style={styles.toggleTitle}>Scan subfolders</Text>
            <Text style={styles.toggleCaption}>
              Best effort. Android SAF does not always expose child folders, so Avocado tries readable subfolders and ignores the rest.
            </Text>
          </View>
          <Switch
            value={settings.recursive_call_scan}
            onValueChange={(recursive_call_scan) => updateSettings({ recursive_call_scan })}
            trackColor={{ false: colors.borderStrong, true: colors.sage }}
            thumbColor={colors.cream}
            ios_backgroundColor={colors.borderStrong}
          />
        </View>

        <View style={styles.toggleRow}>
          <View style={styles.flex}>
            <Text style={styles.toggleTitle}>Speaker diarization</Text>
            <Text style={styles.toggleCaption}>
              ElevenLabs Scribe labels speakers as Speaker 1, Speaker 2. Fish Audio ignores this setting.
            </Text>
          </View>
          <Switch
            value={settings.diarize_recordings}
            onValueChange={(diarize_recordings) => updateSettings({ diarize_recordings })}
            trackColor={{ false: colors.borderStrong, true: colors.sage }}
            thumbColor={colors.cream}
            ios_backgroundColor={colors.borderStrong}
          />
        </View>

        <Text style={styles.note}>
          Avocado reads the caller name and number from the filename, then sends the current transcript plus earlier calls with
          that caller as context to your selected LLM. Android does not allow silent call-audio capture, so this works with the
          call recorder already installed on your phone.
        </Text>
      </SettingSection>

      <SettingSection icon="notifications-outline" title="Reminders" caption="Local notifications for approved reminders." tone="gold">
        <View style={styles.toggleRow}>
          <View style={styles.flex}>
            <Text style={styles.toggleTitle}>Allow notifications</Text>
            <Text style={styles.toggleCaption}>
              {settings.notifications_enabled
                ? `${scheduled} notification${scheduled === 1 ? '' : 's'} currently scheduled.`
                : 'Reminders still appear in Plan, just without an alert.'}
            </Text>
          </View>
          <Switch
            value={settings.notifications_enabled}
            onValueChange={(next) => void toggleNotifications(next)}
            trackColor={{ false: colors.borderStrong, true: colors.sage }}
            thumbColor={colors.cream}
            ios_backgroundColor={colors.borderStrong}
          />
        </View>
        <Text style={styles.note}>
          Android may delay background alerts when battery saver is aggressive. Avocado schedules everything on-device.
        </Text>
      </SettingSection>

      <SettingSection icon="sync-outline" title="Desktop sync" caption="Manual snapshots only. No background sync, ever." tone="sage">
        <Field
          label="Server URL"
          value={settings.sync_server_url}
          onChangeText={(sync_server_url) => updateSettings({ sync_server_url })}
          placeholder="http://192.168.1.20:8000"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          hint="Use your computer's LAN address, not localhost. HTTPS for production."
        />
        <View style={styles.syncRow}>
          <View style={styles.flex}>
            <Text style={styles.toggleTitle}>{syncAccount ? syncAccount.email : 'Not connected'}</Text>
            <Text style={styles.toggleCaption}>
              {syncAccount ? 'Signed in. Snapshots upload only when you press Sync.' : 'Sign in or create an account in the Sync sheet.'}
            </Text>
          </View>
          <Button label="Open sync" icon="arrow-forward" size="sm" onPress={() => navigation.push({ name: 'sync' })} />
        </View>
      </SettingSection>

      <SettingSection icon="download-outline" title="Your data" caption="A portable JSON snapshot with no keys, audio or passwords." tone="clay">
        <View style={styles.statGrid}>
          <MiniStat label="Conversations" value={counts.conversations} />
          <MiniStat label="Open tasks" value={counts.tasks} />
          <MiniStat label="Meetings" value={counts.meetings} />
          <MiniStat label="People" value={counts.contacts} />
        </View>
        <Button
          label="Export JSON snapshot"
          icon="download-outline"
          variant="secondary"
          loading={exporting}
          onPress={() => void doExport()}
        />
        <Text style={styles.note}>
          Export writes a file on this phone and opens the share sheet. Provider keys live in SecureStore and are never included.
        </Text>

        <View style={styles.divider} />

        <Field
          label="Backup password"
          value={backupPassword}
          onChangeText={setBackupPassword}
          placeholder="At least 8 characters"
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          hint="AES-256-GCM with PBKDF2-SHA256. There is no password recovery."
        />
        <View style={styles.rowButtons}>
          <Button
            label="Encrypted backup"
            icon="lock-closed-outline"
            variant="secondary"
            loading={backupBusy === 'export'}
            disabled={backupBusy !== null}
            onPress={() => void doEncryptedBackup()}
            style={styles.flex}
          />
          <Button
            label="Restore"
            icon="time-outline"
            variant="secondary"
            loading={backupBusy === 'restore'}
            disabled={backupBusy !== null}
            onPress={() => void doRestoreBackup()}
            style={styles.flex}
          />
        </View>
        <Text style={styles.note}>
          The encrypted .avocado file includes conversations, promises, people, and preferences, but never API keys, audio, or sync tokens.
          Restoring replaces local data after you confirm.
        </Text>
      </SettingSection>

      <Card style={styles.aboutCard}>
        <View style={styles.aboutTop}>
          <View style={styles.aboutLeaf}>
            <Ionicons name="leaf" size={18} color={colors.deep} />
          </View>
          <View style={styles.flex}>
            <Text style={styles.aboutTitle}>Avocado {APP_VERSION}</Text>
            <Text style={styles.toggleCaption}>Local-first commitment intelligence.</Text>
          </View>
        </View>
        <Text style={styles.note}>
          Your phone is the source of truth. Provider calls go directly from this device. Snapshots are only sent when you press Sync,
          and they never contain API keys, passwords, refresh tokens, or audio.
        </Text>
        <View style={styles.aboutChips}>
          <Chip label="No cloud account" icon="phone-portrait-outline" />
          <Chip label="Keys in keystore" icon="lock-closed-outline" />
          <Chip label="Manual sync" icon="hand-left-outline" />
        </View>
      </Card>

      <Text style={styles.footerNote}>
        Snapshot size on this phone is not fixed; the server reports each upload's size after sync.
      </Text>
    </Screen>
  );
}

function SettingSection({
  icon,
  title,
  caption,
  tone,
  children,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  caption: string;
  tone: 'sage' | 'gold' | 'clay';
  children: React.ReactNode;
}) {
  const toneMap = {
    sage: { bg: colors.sageSoft, fg: colors.deep },
    gold: { bg: colors.goldSoft, fg: '#7A5A12' },
    clay: { bg: colors.claySoft, fg: colors.clay },
  }[tone];
  return (
    <Card style={styles.section}>
      <View style={styles.sectionHeader}>
        <View style={[styles.sectionIcon, { backgroundColor: toneMap.bg }]}>
          <Ionicons name={icon} size={18} color={toneMap.fg} />
        </View>
        <View style={styles.flex}>
          <Text style={styles.sectionTitle}>{title}</Text>
          <Text style={styles.sectionCaption}>{caption}</Text>
        </View>
      </View>
      {children}
    </Card>
  );
}

function MiniStat({ label, value }: { label: string; value: number }) {
  return (
    <View style={styles.miniStat}>
      <Text style={styles.miniValue}>{value}</Text>
      <Text style={styles.miniLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  profileCard: { gap: spacing.md, marginBottom: spacing.md },
  profileTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  profileChipRow: { flexDirection: 'row' },
  avatar: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.deep,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { ...text.title, color: colors.cream, fontSize: 21 },
  profileName: { ...text.heading, fontSize: 18 },
  profileSub: { ...text.tiny, color: colors.muted },
  section: { gap: spacing.md, marginBottom: spacing.md },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  sectionIcon: {
    width: 38,
    height: 38,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionTitle: { ...text.small, fontFamily: fonts.sansBold, fontSize: 15 },
  sectionCaption: { ...text.tiny, color: colors.muted, lineHeight: 16 },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  statusHint: { ...text.micro, fontSize: 11, color: colors.faint, flex: 1 },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  toggleTitle: { ...text.small, fontFamily: fonts.sansBold, color: colors.ink },
  toggleCaption: { ...text.tiny, color: colors.muted, lineHeight: 16, marginTop: 1 },
  rowButtons: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  wideButton: { flexBasis: 150, flexGrow: 1 },
  forgetRow: { flexDirection: 'row', alignItems: 'center', gap: 5, alignSelf: 'flex-start' },
  forgetText: { ...text.micro, fontSize: 11, color: colors.faint, fontFamily: fonts.sansSemi },
  divider: { height: 1, backgroundColor: colors.border },
  subLabel: { ...text.label, color: colors.muted },
  note: { ...text.micro, fontSize: 11, color: colors.faint, lineHeight: 15 },
  emptyNote: { ...text.tiny, color: colors.faint, fontStyle: 'italic' },
  filterModes: { gap: 7 },
  filterMode: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    backgroundColor: colors.surface,
    paddingVertical: 9,
    paddingHorizontal: spacing.sm,
  },
  filterModeSelected: { borderColor: colors.deep, backgroundColor: colors.sageSoft },
  filterRadio: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterRadioOn: { borderColor: colors.deep },
  filterRadioDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.deep },
  filterModeIcon: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterModeText: { flex: 1, gap: 1 },
  filterModeTitle: { ...text.small, fontFamily: fonts.sansBold, color: colors.ink },
  filterModeCaption: { ...text.tiny, color: colors.muted, lineHeight: 16 },
  exclusionAdd: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm },
  exclusionList: { gap: 6 },
  exclusionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.sm,
    paddingVertical: 7,
    paddingHorizontal: spacing.sm,
  },
  exclusionLabel: { ...text.tiny, flex: 1, color: colors.ink, fontFamily: fonts.sansSemi },
  syncRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  statGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  miniStat: {
    flexBasis: '47%',
    flexGrow: 1,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
  },
  miniValue: { ...text.heading, fontSize: 22, color: colors.deep },
  miniLabel: { ...text.micro, fontSize: 11, color: colors.muted, fontFamily: fonts.sansBold, textTransform: 'uppercase', letterSpacing: 0.4 },
  aboutCard: { gap: spacing.md, backgroundColor: colors.surfaceAlt },
  aboutTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  aboutLeaf: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.sageSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  aboutTitle: { ...text.small, fontFamily: fonts.sansBold },
  aboutChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  footerNote: { ...text.micro, fontSize: 11, color: colors.faint, textAlign: 'center', marginTop: spacing.lg, lineHeight: 14 },
});

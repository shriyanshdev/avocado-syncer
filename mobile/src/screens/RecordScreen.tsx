import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as FileSystem from 'expo-file-system/legacy';
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio';

import { Screen } from '../components/Screen';
import { Card } from '../components/Card';
import { Button } from '../components/Button';
import { Chip } from '../components/Chip';
import { Field } from '../components/Field';
import { Banner } from '../components/Banner';
import { ProgressSteps } from '../components/ProgressSteps';
import { useToast } from '../components/Toast';
import { useNavigation } from '../nav-context';
import { useStore } from '../store/useStore';
import { getLlmKey, getSttKey } from '../lib/secure';
import { STT_LABEL, transcribeAudioDetailed } from '../lib/stt';
import { summarizeConversation, extractCommitments, LlmError } from '../lib/llm';
import { buildCallerContext } from '../lib/callRecordings';
import { LLM_PROVIDERS } from '../lib/llm';
import { checkCallFilter } from '../lib/exclusions';
import { formatDuration } from '../lib/dates';
import { newId, nowIso } from '../lib/id';
import { TranscriptMessage } from '../types';
import { colors, radii, spacing, fonts, text } from '../theme';

type Phase = 'setup' | 'recording' | 'processing' | 'error';

const PROCESS_STEPS = ['Transcribing audio', 'Saving the conversation', 'Writing a summary', 'Finding commitments'];

function sliceTranscript(text: string, speaker: string, startedAt: string): TranscriptMessage[] {
  const clean = text.replace(/\r\n?/g, '\n').trim();
  if (!clean) return [];
  const paragraphs = clean.split(/\n{2,}/).flatMap((paragraph) => {
    if (paragraph.length <= 520) return [paragraph.trim()];
    const sentences = paragraph.match(/[^.!?]+[.!?]+|\S[^.!?]*$/g) ?? [paragraph];
    const chunks: string[] = [];
    let buffer = '';
    sentences.forEach((sentence) => {
      if ((buffer + sentence).length > 380 && buffer) {
        chunks.push(buffer.trim());
        buffer = sentence;
      } else {
        buffer += sentence;
      }
    });
    if (buffer.trim()) chunks.push(buffer.trim());
    return chunks;
  });
  const base = new Date(startedAt).getTime();
  return paragraphs
    .filter(Boolean)
    .map((paragraph, index) => ({
      id: newId('msg'),
      speaker,
      text: paragraph,
      at: new Date(base + index * 45000).toISOString(),
    }));
}

function messagesFromSegments(
  segments: Array<{ speaker: string; text: string }>,
  startedAt: string,
): TranscriptMessage[] {
  const base = new Date(startedAt).getTime();
  return segments.map((segment, index) => ({
    id: newId('msg'),
    speaker: segment.speaker,
    text: segment.text,
    at: new Date(base + index * 30000).toISOString(),
  }));
}

function errorMessage(error: unknown): string {
  if (error instanceof LlmError) return error.message;
  if (error instanceof Error) return error.message;
  return 'Something went wrong. Try again.';
}

export function RecordScreen() {
  const navigation = useNavigation();
  const toast = useToast();
  const profile = useStore((state) => state.profile);
  const settings = useStore((state) => state.settings);
  const contacts = useStore((state) => state.contacts);
  const addConversation = useStore((state) => state.addConversation);
  const updateConversation = useStore((state) => state.updateConversation);
  const addSuggestions = useStore((state) => state.addSuggestions);

  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const recorderState = useAudioRecorderState(recorder, 250);
  const [phase, setPhase] = useState<Phase>('setup');
  const [consent, setConsent] = useState(false);
  const [wantsSummary, setWantsSummary] = useState(true);
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [selectedContactId, setSelectedContactId] = useState<string | null>(null);
  const [step, setStep] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [audioUri, setAudioUri] = useState<string | null>(null);
  const [durationSec, setDurationSec] = useState(0);
  const [activeContact, setActiveContact] = useState<{ name: string; phone: string }>({ name: '', phone: '' });
  const startedAtRef = useRef<string>(nowIso());
  const phaseRef = useRef<Phase>('setup');
  phaseRef.current = phase;

  const callFilter = useMemo(
    () =>
      checkCallFilter(
        { name: contactName, phone: contactPhone },
        settings.call_filter_mode,
        settings.excluded_callers,
      ),
    [contactName, contactPhone, settings.call_filter_mode, settings.excluded_callers],
  );
  const filterBlockedMessage = callFilter.allowed
    ? ''
    : callFilter.mode === 'include'
      ? 'This caller is not on your include list. Avocado only records callers you add to that list.'
      : `This caller matches your exclude list${callFilter.match.rule?.name ? ` (“${callFilter.match.rule.name}”)` : ''}. Avocado will not record them.`;

  useEffect(
    () => () => {
      if (recorder.isRecording) {
        void recorder.stop().catch(() => undefined);
      }
    },
    [recorder],
  );

  const displayTimer = phase === 'recording' ? formatDuration(recorderState.durationMillis / 1000) : formatDuration(durationSec);

  function selectContact(id: string | null) {
    setSelectedContactId(id);
    if (!id) {
      setContactName('');
      setContactPhone('');
      return;
    }
    const contact = contacts.find((item) => item.id === id);
    if (contact) {
      setContactName(contact.name);
      setContactPhone(contact.phone);
    }
  }

  async function startRecording() {
    setError(null);
    if (!settings.recording_enabled) {
      setError('Call recording is turned off in Settings.');
      return;
    }
    if (!consent) {
      toast.show('Confirm that everyone consents to being recorded.', 'warning');
      return;
    }
    if (!callFilter.allowed) {
      setError(filterBlockedMessage);
      return;
    }
    try {
      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted) {
        setError('Microphone permission is needed. Enable it in Android settings, then try again.');
        return;
      }
      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
        shouldPlayInBackground: true,
        allowsBackgroundRecording: true,
        interruptionMode: 'doNotMix',
      });
      await recorder.prepareToRecordAsync();
      recorder.record();
      startedAtRef.current = nowIso();
      setActiveContact({ name: contactName.trim(), phone: contactPhone.trim() });
      setPhase('recording');
    } catch (caught) {
      setError(errorMessage(caught));
      void setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
    }
  }

  async function stopRecording() {
    try {
      const status = recorder.getStatus();
      const seconds = Math.max(1, Math.round(status.durationMillis / 1000));
      const uri = recorder.uri ?? status.url;
      await recorder.stop();
      await setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
      setDurationSec(seconds);
      if (!uri) {
        setError('The recording could not be saved. Check microphone permission and storage, then try again.');
        setPhase('error');
        return;
      }
      setAudioUri(uri);
      const filter = checkCallFilter(
        activeContact,
        settings.call_filter_mode,
        settings.excluded_callers,
      );
      if (!filter.allowed) {
        await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined);
        setAudioUri(null);
        setPhase('setup');
        setError(
          filter.mode === 'include'
            ? 'This caller is not on your include list, so the recording was deleted without transcribing.'
            : 'This caller is on your exclude list, so the recording was deleted without transcribing.',
        );
        return;
      }
      await processAudio(uri, seconds, activeContact);
    } catch (caught) {
      setError(errorMessage(caught));
      setPhase('error');
    }
  }

  async function processAudio(uri: string, seconds: number, caller: { name: string; phone: string }) {
    setPhase('processing');
    setError(null);
    setStep(0);
    try {
      const sttKey = await getSttKey(settings.stt_provider);
      if (!sttKey) {
        throw new Error(`Add your ${STT_LABEL[settings.stt_provider]} API key in Settings, then retry this recording.`);
      }
      const transcription = await transcribeAudioDetailed(
        {
          uri,
          name: `call-${new Date(startedAtRef.current).getTime()}.m4a`,
          type: 'audio/m4a',
        },
        {
          provider: settings.stt_provider,
          apiKey: sttKey,
          diarize: settings.diarize_recordings,
        },
      );
      const transcript = transcription.segments.length > 0
        ? messagesFromSegments(transcription.segments, startedAtRef.current)
        : sliceTranscript(
            transcription.text,
            caller.name.trim() || 'Caller',
            startedAtRef.current,
          );

      setStep(1);
      const participants = Array.from(
        new Set([profile.name.trim() || 'Me', caller.name.trim() || 'Caller']),
      );
      const conversation = addConversation({
        title: caller.name.trim() ? `Call with ${caller.name.trim()}` : 'Recorded call',
        source: 'recording',
        started_at: startedAtRef.current,
        duration_sec: seconds,
        participants,
        summary: '',
        transcript,
        caller_name: caller.name.trim() || undefined,
        caller_phone: caller.phone.trim() || undefined,
      });

      let extractionNote: string | null = null;
      const llmKey = await getLlmKey(settings.llm_provider);
      const llmReady = Boolean(llmKey) || !LLM_PROVIDERS[settings.llm_provider].requiresKey;
      if (!llmReady) {
        extractionNote = 'Transcript saved. Add an LLM key in Settings to summarize and extract commitments.';
      } else {
        const earlierContext = buildCallerContext(
          useStore.getState().conversations,
          {
            name: caller.name.trim() || 'Unknown caller',
            phone: caller.phone.trim(),
            displayPhone: caller.phone.trim(),
          },
          conversation.id,
        );
        setStep(2);
        if (wantsSummary) {
          try {
            const summary = await summarizeConversation(
              conversation,
              {
                provider: settings.llm_provider,
                apiKey: llmKey ?? '',
                model: settings.llm_model,
              },
              earlierContext,
            );
            updateConversation(conversation.id, { summary });
          } catch (caught) {
            extractionNote = `Summary skipped: ${errorMessage(caught)}`;
          }
        }
        setStep(3);
        try {
          const outcome = await extractCommitments(
            conversation,
            { provider: settings.llm_provider, apiKey: llmKey ?? '', model: settings.llm_model },
            { timezone: profile.timezone, earlierContext },
          );
          if (outcome.result.suggestions.length > 0) {
            addSuggestions(conversation.id, outcome.result.suggestions);
            toast.show(
              `${outcome.result.suggestions.length} ${outcome.result.suggestions.length === 1 ? 'commitment' : 'commitments'} found for review.`,
              'success',
            );
          } else {
            extractionNote = outcome.result.errors[0] ?? 'No commitments were found. The transcript is saved.';
          }
        } catch (caught) {
          extractionNote = `Extraction skipped: ${errorMessage(caught)}`;
        }
      }

      await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined);
      setAudioUri(null);
      if (extractionNote) toast.show(extractionNote, 'warning');

      if (extractionNote && !llmReady) {
        navigation.replaceAll({ name: 'conversation', id: conversation.id });
      } else {
        navigation.replaceAll({ name: 'review', conversationId: conversation.id });
      }
    } catch (caught) {
      setError(errorMessage(caught));
      setPhase('error');
    }
  }

  async function discard() {
    if (audioUri) await FileSystem.deleteAsync(audioUri, { idempotent: true }).catch(() => undefined);
    setAudioUri(null);
    setError(null);
    setConsent(false);
    setPhase('setup');
    setDurationSec(0);
  }

  function handleBack() {
    if (phase === 'recording') {
      Alert.alert('Stop recording?', 'The recording will be discarded.', [
        { text: 'Keep recording', style: 'cancel' },
        {
          text: 'Discard',
          style: 'destructive',
          onPress: () => {
            void recorder.stop();
            setPhase('setup');
            navigation.pop();
          },
        },
      ]);
      return;
    }
    if (phase === 'processing') {
      toast.show('Give transcription a moment to finish.', 'info');
      return;
    }
    navigation.pop();
  }

  return (
    <Screen
      title={phase === 'recording' ? 'Listening' : phase === 'processing' ? 'Making sense of it' : 'Record a call'}
      subtitle={
        phase === 'recording'
          ? 'Stay on speakerphone. Speak normally; Avocado is listening.'
          : phase === 'processing'
            ? 'Transcribe, summarize, then find the promises. Keep the app open.'
            : 'The microphone records the room. Android cannot capture cellular audio directly.'
      }
      onBack={handleBack}
    >
      {phase === 'setup' || phase === 'error' ? (
        <>
          {!settings.recording_enabled ? (
            <Banner
              tone="warning"
              title="Recording is off"
              message="Turn on call recording in Settings to capture a new call."
              actionLabel="Open settings"
              onAction={() => navigation.setTab('settings')}
            />
          ) : null}

          {settings.stt_key_set === false ? (
            <Banner
              tone="info"
              title="No speech-to-text key yet"
              message={`Add a ${STT_LABEL[settings.stt_provider]} key in Settings before you record. Audio is deleted after transcription.`}
              actionLabel="Settings"
              onAction={() => navigation.setTab('settings')}
            />
          ) : null}

          {phase === 'error' && error ? (
            <Banner
              tone="error"
              title="That did not work"
              message={error}
              actionLabel={audioUri ? 'Try again' : undefined}
              onAction={
                audioUri
                  ? () => {
                      void processAudio(audioUri, durationSec, activeContact);
                    }
                  : undefined
              }
            />
          ) : null}

          <Card style={styles.consentCard}>
            <View style={styles.cardHeading}>
              <View style={styles.iconCircle}>
                <Ionicons name="shield-checkmark-outline" size={19} color={colors.deep} />
              </View>
              <View style={styles.flex}>
                <Text style={styles.cardTitle}>Consent first</Text>
                <Text style={styles.cardCaption}>Recording laws vary. Get a clear yes from everyone.</Text>
              </View>
            </View>
            <Text style={styles.consentBody}>
              Put the call on speakerphone before you start. Android blocks normal apps from capturing cellular call audio,
              so the microphone records the room. Record only calls you are part of, with everyone's knowledge.
            </Text>
            <Pressable
              onPress={() => setConsent((value) => !value)}
              style={styles.checkRow}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: consent }}
            >
              <View style={[styles.checkbox, consent && styles.checkboxOn]}>
                {consent ? <Ionicons name="checkmark" size={14} color={colors.cream} /> : null}
              </View>
              <Text style={styles.checkLabel}>Everyone on this call consents to being recorded.</Text>
            </Pressable>
          </Card>

          <Card style={styles.contactCard}>
            <View style={styles.cardHeading}>
              <View style={[styles.iconCircle, styles.iconCircleGold]}>
                <Ionicons name="person-outline" size={18} color="#7A5A12" />
              </View>
              <View style={styles.flex}>
                <Text style={styles.cardTitle}>Who is on the call?</Text>
                <Text style={styles.cardCaption}>Used for the caller filter and for naming the conversation.</Text>
              </View>
            </View>

            {contacts.length > 0 ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.contactChips}>
                <Chip label="No contact" selected={!selectedContactId} onPress={() => selectContact(null)} />
                {contacts.slice(0, 12).map((contact) => (
                  <Chip
                    key={contact.id}
                    label={contact.name}
                    selected={selectedContactId === contact.id}
                    onPress={() => selectContact(contact.id)}
                  />
                ))}
              </ScrollView>
            ) : null}

            <Field
              label="Caller name"
              value={contactName}
              onChangeText={(value) => {
                setContactName(value);
                setSelectedContactId(null);
              }}
              placeholder="e.g. Ana Ruiz"
            />
            <Field
              label="Phone number (optional)"
              value={contactPhone}
              onChangeText={(value) => {
                setContactPhone(value);
                setSelectedContactId(null);
              }}
              placeholder="+1 555 010 2222"
              keyboardType="phone-pad"
              autoCapitalize="none"
            />
            {!callFilter.allowed ? (
              <Banner
                tone="error"
                message={`${filterBlockedMessage} Recording is blocked and no audio will be kept.`}
              />
            ) : null}
          </Card>

          <Card style={styles.summaryCard}>
            <Pressable
              onPress={() => setWantsSummary((value) => !value)}
              style={styles.checkRow}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: wantsSummary }}
            >
              <View style={[styles.checkbox, wantsSummary && styles.checkboxOn]}>
                {wantsSummary ? <Ionicons name="checkmark" size={14} color={colors.cream} /> : null}
              </View>
              <View style={styles.flex}>
                <Text style={styles.summaryTitle}>Write a summary too</Text>
                <Text style={styles.cardCaption}>
                  Adds a short {LLM_PROVIDERS[settings.llm_provider].label} summary before extraction. You can delete it later.
                </Text>
              </View>
            </Pressable>
          </Card>

          {phase === 'error' && audioUri ? (
            <View style={styles.row}>
              <Button label="Discard recording" variant="danger" icon="trash-outline" onPress={() => void discard()} style={styles.flex} />
              <Button
                label="Retry"
                icon="refresh"
                onPress={() => void processAudio(audioUri, durationSec, activeContact)}
                style={styles.flex}
              />
            </View>
          ) : (
            <Button
              label="Start recording"
              icon="mic"
              size="lg"
              fullWidth
              disabled={!settings.recording_enabled || !callFilter.allowed || !consent}
              onPress={() => void startRecording()}
            />
          )}
          {!consent ? <Text style={styles.hintCenter}>Confirm consent to enable recording.</Text> : null}
        </>
      ) : null}

      {phase === 'recording' ? (
        <>
          <Card tone="deep" style={styles.recordingCard}>
            <View style={styles.liveRow}>
              <View style={styles.liveDot} />
              <Text style={styles.liveText}>RECORDING</Text>
              <View style={styles.flex} />
              <Ionicons name="mic" size={18} color={colors.sage} />
            </View>
            <Text style={styles.timer}>{displayTimer}</Text>
            <Text style={styles.recordingWith}>
              {activeContact.name ? `With ${activeContact.name}` : 'Call recording'}
              {activeContact.phone ? ` · ${activeContact.phone}` : ''}
            </Text>
            <View style={styles.waveRow}>
              {Array.from({ length: 19 }).map((_, index) => (
                <View
                  key={index}
                  style={[
                    styles.waveBar,
                    {
                      height: 8 + Math.abs(Math.sin(index * 1.7 + recorderState.durationMillis / 240)) * 26,
                      opacity: phase === 'recording' ? 0.95 : 0.4,
                    },
                  ]}
                />
              ))}
            </View>
            <Button label="Stop and transcribe" icon="stop" variant="gold" size="lg" fullWidth onPress={() => void stopRecording()} />
          </Card>
          <Banner
            tone="info"
            message="You can lock the screen while recording. Keep the call on speakerphone, and stop here when the conversation ends."
          />
        </>
      ) : null}

      {phase === 'processing' ? (
        <>
          <Card style={styles.processingCard}>
            <View style={styles.processingHeader}>
              <View style={[styles.iconCircle, styles.iconCircleGold]}>
                <Ionicons name="sparkles-outline" size={19} color="#7A5A12" />
              </View>
              <View style={styles.flex}>
                <Text style={styles.cardTitle}>{PROCESS_STEPS[step] ?? 'Finishing'}</Text>
                <Text style={styles.cardCaption}>The audio stays only until transcription completes.</Text>
              </View>
            </View>
            <ProgressSteps steps={PROCESS_STEPS} current={step} />
            <View style={styles.timerChip}>
              <Ionicons name="time-outline" size={14} color={colors.muted} />
              <Text style={styles.timerChipText}>{formatDuration(durationSec)} recorded · please wait</Text>
            </View>
          </Card>
          <Banner
            tone="warning"
            title="Do not close the app"
            message="Transcription and extraction run directly against the providers you selected. Long calls can take a minute or two."
          />
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', gap: spacing.sm },
  consentCard: { gap: spacing.md },
  contactCard: { gap: spacing.md, marginTop: spacing.md },
  summaryCard: { marginTop: spacing.md },
  processingCard: { gap: spacing.lg },
  cardHeading: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  iconCircle: {
    width: 38,
    height: 38,
    borderRadius: radii.md,
    backgroundColor: colors.sageSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconCircleGold: { backgroundColor: colors.goldSoft },
  cardTitle: { ...text.small, fontFamily: fonts.sansBold, color: colors.ink },
  cardCaption: { ...text.tiny, color: colors.muted, lineHeight: 16 },
  consentBody: { ...text.small, color: colors.muted, lineHeight: 20 },
  checkRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 7,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  checkboxOn: { backgroundColor: colors.deep, borderColor: colors.deep },
  checkLabel: { ...text.small, flex: 1, color: colors.ink, fontFamily: fonts.sansSemi, lineHeight: 19 },
  contactChips: { gap: spacing.sm, paddingRight: spacing.md },
  summaryTitle: { ...text.small, fontFamily: fonts.sansBold, color: colors.ink },
  hintCenter: { ...text.tiny, textAlign: 'center', color: colors.faint, marginTop: spacing.sm },
  recordingCard: { gap: spacing.md, padding: spacing.xl, borderColor: colors.deep },
  liveRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.clay },
  liveText: { ...text.label, color: colors.sage, fontSize: 11, letterSpacing: 1.4 },
  timer: {
    ...text.display,
    fontSize: 52,
    lineHeight: 58,
    color: colors.cream,
    fontVariant: ['tabular-nums'],
    letterSpacing: 1,
  },
  recordingWith: { ...text.small, color: colors.sage },
  waveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: 46,
    marginVertical: spacing.sm,
  },
  waveBar: { width: 3, borderRadius: 2, backgroundColor: colors.sage },
  processingHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  timerChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.pill,
    paddingVertical: 6,
    paddingHorizontal: spacing.md,
    alignSelf: 'flex-start',
  },
  timerChipText: { ...text.tiny, color: colors.muted, fontFamily: fonts.sansSemi },
});

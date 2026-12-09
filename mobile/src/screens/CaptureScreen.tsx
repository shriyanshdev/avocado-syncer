import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';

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
import { extractCommitments, LLM_PROVIDERS, summarizeConversation } from '../lib/llm';
import { formatDateShort } from '../lib/dates';
import { newId, nowIso } from '../lib/id';
import { parsePastedConversation, parseWhatsAppText, parseWhatsAppZipBase64 } from '../lib/whatsapp';
import { parseEmail } from '../lib/email';
import { TranscriptMessage } from '../types';
import { colors, radii, spacing, fonts, text } from '../theme';

type Mode = 'audio' | 'whatsapp' | 'email' | 'paste';

interface AudioAsset {
  uri: string;
  name: string;
  mimeType: string;
  size: number;
}

interface ChatPreview {
  messages: TranscriptMessage[];
  fileName: string;
  skipped: number;
}

interface EmailPreview {
  messages: TranscriptMessage[];
  fileName: string;
  subject: string | null;
  participants: string[];
  receivedAt: string;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong. Try again.';
}

function baseName(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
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

function defaultTitle(mode: Mode, fileName?: string): string {
  if (mode === 'paste') return `Pasted conversation · ${formatDateShort(nowIso())}`;
  if (mode === 'email') return 'Email conversation';
  if (!fileName) return mode === 'audio' ? 'Audio conversation' : 'WhatsApp conversation';
  const name = baseName(fileName);
  const cleaned = name.replace(/^WhatsApp Chat with /i, '').replace(/^chat$/i, '');
  return cleaned || (mode === 'audio' ? 'Audio conversation' : 'WhatsApp conversation');
}

export function CaptureScreen({ initialMode }: { initialMode?: Mode }) {
  const navigation = useNavigation();
  const toast = useToast();
  const profile = useStore((state) => state.profile);
  const settings = useStore((state) => state.settings);
  const addConversation = useStore((state) => state.addConversation);
  const updateConversation = useStore((state) => state.updateConversation);
  const addSuggestions = useStore((state) => state.addSuggestions);

  const [mode, setMode] = useState<Mode>(initialMode ?? 'audio');
  const [title, setTitle] = useState('');
  const [titleTouched, setTitleTouched] = useState(false);
  const [participants, setParticipants] = useState('');
  const [audio, setAudio] = useState<AudioAsset | null>(null);
  const [chat, setChat] = useState<ChatPreview | null>(null);
  const [email, setEmail] = useState<EmailPreview | null>(null);
  const [pasted, setPasted] = useState('');
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const steps = mode === 'audio'
    ? ['Transcribing audio', 'Saving the conversation', 'Writing a summary', 'Finding commitments']
    : ['Saving the conversation', 'Writing a summary', 'Finding commitments'];

  const effectiveTitle = titleTouched && title.trim()
    ? title.trim()
    : defaultTitle(mode, audio?.name ?? chat?.fileName ?? email?.fileName);

  const canProcess = useMemo(() => {
    if (busy) return false;
    if (mode === 'audio') return Boolean(audio);
    if (mode === 'whatsapp') return Boolean(chat && chat.messages.length > 0);
    if (mode === 'email') return Boolean(email && email.messages.length > 0);
    return pasted.trim().length > 20;
  }, [busy, mode, audio, chat, email, pasted]);

  function switchMode(next: Mode) {
    setMode(next);
    setError(null);
    setTitle('');
    setTitleTouched(false);
  }

  async function pickAudio() {
    setError(null);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: 'audio/*',
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled || !result.assets[0]) return;
      const asset = result.assets[0];
      setAudio({
        uri: asset.uri,
        name: asset.name || `audio-${Date.now()}.m4a`,
        mimeType: asset.mimeType || 'audio/m4a',
        size: asset.size ?? 0,
      });
      setTitleTouched(false);
      setTitle('');
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  async function pickChat() {
    setError(null);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['application/zip', 'text/plain', 'application/octet-stream', '*/*'],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled || !result.assets[0]) return;
      const asset = result.assets[0];
      const name = asset.name || 'whatsapp-chat.txt';
      if (!/\.(zip|txt)$/i.test(name)) {
        setError('Choose a WhatsApp .zip export or the .txt chat file inside it.');
        return;
      }
      let parsed;
      if (/\.zip$/i.test(name)) {
        const base64 = await FileSystem.readAsStringAsync(asset.uri, {
          encoding: FileSystem.EncodingType.Base64,
        });
        parsed = parseWhatsAppZipBase64(base64);
      } else {
        const text = await FileSystem.readAsStringAsync(asset.uri, {
          encoding: FileSystem.EncodingType.UTF8,
        });
        parsed = parseWhatsAppText(text, baseName(name));
      }
      if (parsed.messages.length === 0) {
        setError('No messages were found. Export the chat with media omitted, then try again.');
        return;
      }
      setChat({ messages: parsed.messages, fileName: name, skipped: parsed.skipped });
      setTitle(defaultTitle('whatsapp', name));
      setTitleTouched(true);
      if (asset.uri.startsWith('file://')) {
        void FileSystem.deleteAsync(asset.uri, { idempotent: true }).catch(() => undefined);
      }
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  async function pickEmail() {
    setError(null);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['message/rfc822', 'text/plain', 'application/octet-stream', '*/*'],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled || !result.assets[0]) return;
      const asset = result.assets[0];
      const name = asset.name || 'message.eml';
      if (!/\.(eml|txt)$/i.test(name)) {
        setError('Choose a saved email (.eml) or plain-text message.');
        return;
      }
      const text = await FileSystem.readAsStringAsync(asset.uri, {
        encoding: FileSystem.EncodingType.UTF8,
      });
      const parsed = parseEmail(text);
      setEmail({
        messages: parsed.messages,
        fileName: name,
        subject: parsed.subject,
        participants: parsed.participants,
        receivedAt: parsed.receivedAt,
      });
      setTitle(parsed.subject || defaultTitle('email', name));
      setTitleTouched(true);
      if (asset.uri.startsWith('file://')) {
        void FileSystem.deleteAsync(asset.uri, { idempotent: true }).catch(() => undefined);
      }
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  async function saveAndExtract(messages: TranscriptMessage[], startedAt: string, duration: number, participantsList: string[], source: 'audio_upload' | 'whatsapp' | 'email' | 'paste') {
    setBusy(true);
    setError(null);
    setStep(0);
    let conversationId: string | null = null;
    try {
      if (source !== 'audio_upload') setStep(0);
      const conversation = addConversation({
        title: effectiveTitle,
        source,
        started_at: startedAt,
        duration_sec: duration,
        participants: participantsList,
        summary: '',
        transcript: messages,
      });
      conversationId = conversation.id;

      const llmKey = await getLlmKey(settings.llm_provider);
      if (LLM_PROVIDERS[settings.llm_provider].requiresKey && !llmKey) {
        toast.show('Saved. Add an LLM key in Settings to summarize and extract commitments.', 'warning');
        navigation.replaceAll({ name: 'conversation', id: conversation.id });
        return;
      }

      setStep(source === 'audio_upload' ? 2 : 1);
      let note: string | null = null;
      try {
        const summary = await summarizeConversation(conversation, {
          provider: settings.llm_provider,
          apiKey: llmKey ?? '',
          model: settings.llm_model,
        });
        updateConversation(conversation.id, { summary });
      } catch (caught) {
        note = `Summary skipped: ${errorMessage(caught)}`;
      }

      setStep(source === 'audio_upload' ? 3 : 2);
      try {
        const outcome = await extractCommitments(
          conversation,
          { provider: settings.llm_provider, apiKey: llmKey ?? '', model: settings.llm_model },
          { timezone: profile.timezone },
        );
        if (outcome.result.suggestions.length > 0) {
          addSuggestions(conversation.id, outcome.result.suggestions);
        } else {
          note = outcome.result.errors[0] ?? 'No commitments were found. The transcript is saved.';
        }
      } catch (caught) {
        note = `Extraction skipped: ${errorMessage(caught)}`;
      }

      if (note) toast.show(note, 'warning');
      navigation.replaceAll({ name: 'review', conversationId: conversation.id });
    } catch (caught) {
      setError(errorMessage(caught));
      if (conversationId) {
        // The transcript is safe; let the user open it instead of losing the work.
        setBusy(false);
      }
    } finally {
      setBusy(false);
    }
  }

  async function processAudio() {
    if (!audio) return;
    setBusy(true);
    setError(null);
    setStep(0);
    try {
      const key = await getSttKey(settings.stt_provider);
      if (!key) {
        throw new Error(`Add your ${STT_LABEL[settings.stt_provider]} API key in Settings first.`);
      }
      const transcription = await transcribeAudioDetailed(
        { uri: audio.uri, name: audio.name, type: audio.mimeType },
        {
          provider: settings.stt_provider,
          apiKey: key,
          diarize: settings.diarize_recordings,
        },
      );
      if (audio.uri.startsWith('file://')) {
        await FileSystem.deleteAsync(audio.uri, { idempotent: true }).catch(() => undefined);
      }
      const startedAt = nowIso();
      const messages: TranscriptMessage[] = transcription.segments.length > 0
        ? messagesFromSegments(transcription.segments, startedAt)
        : [
            {
              id: newId('msg'),
              speaker: 'Speaker',
              text: transcription.text,
              at: startedAt,
            },
          ];
      await saveAndExtract(messages, startedAt, 0, [profile.name.trim() || 'Me', 'Speaker'], 'audio_upload');
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  }

  async function processChat() {
    if (!chat) return;
    const speakerList = Array.from(new Set(chat.messages.map((message) => message.speaker))).filter(
      (speaker) => speaker && speaker !== 'Unknown',
    );
    await saveAndExtract(
      chat.messages,
      chat.messages[0]?.at ?? nowIso(),
      0,
      speakerList.length > 0 ? speakerList : ['Chat'],
      'whatsapp',
    );
  }

  async function processEmail() {
    if (!email) return;
    await saveAndExtract(
      email.messages,
      email.receivedAt,
      0,
      email.participants.length > 0 ? email.participants : ['Sender', 'Me'],
      'email',
    );
  }

  async function processPaste() {
    const typedParticipants = participants
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean);
    const messages = parsePastedConversation(pasted, typedParticipants);
    if (messages.length === 0) {
      setError('Paste at least a few lines of conversation.');
      return;
    }
    const speakers = Array.from(new Set(messages.map((message) => message.speaker)));
    await saveAndExtract(
      messages,
      messages[0]?.at ?? nowIso(),
      0,
      typedParticipants.length > 0 ? typedParticipants : speakers,
      'paste',
    );
  }

  function handleBack() {
    if (busy) {
      toast.show('Let the current import finish first.', 'info');
      return;
    }
    navigation.pop();
  }

  return (
    <Screen
      title="Bring in a conversation"
      subtitle="Import audio, a chat, email, or pasted conversation. AI processing uses your selected providers."
      onBack={handleBack}
    >
      <View style={styles.modeRow}>
        <ModeButton
          icon="cloud-upload-outline"
          label="Audio"
          selected={mode === 'audio'}
          onPress={() => switchMode('audio')}
        />
        <ModeButton
          icon="logo-whatsapp"
          label="WhatsApp"
          selected={mode === 'whatsapp'}
          onPress={() => switchMode('whatsapp')}
        />
        <ModeButton
          icon="mail-outline"
          label="Email"
          selected={mode === 'email'}
          onPress={() => switchMode('email')}
        />
        <ModeButton
          icon="clipboard-outline"
          label="Paste"
          selected={mode === 'paste'}
          onPress={() => switchMode('paste')}
        />
      </View>

      {error ? <Banner tone="error" title="Could not import" message={error} onDismiss={() => setError(null)} /> : null}

      {mode === 'audio' ? (
        <Card style={styles.card}>
          <View style={styles.cardHeading}>
            <View style={styles.iconCircle}>
              <Ionicons name="headset-outline" size={19} color={colors.deep} />
            </View>
            <View style={styles.flex}>
              <Text style={styles.cardTitle}>An audio recording</Text>
              <Text style={styles.cardCaption}>Voice note, call recorder file, or meeting audio.</Text>
            </View>
          </View>

          <Pressable
            onPress={() => void pickAudio()}
            disabled={busy}
            style={({ pressed }) => [styles.dropZone, pressed && styles.dropPressed, busy && styles.disabled]}
          >
            <Ionicons name="musical-notes-outline" size={26} color={colors.sage} />
            <Text style={styles.dropTitle}>{audio ? audio.name : 'Choose an audio file'}</Text>
            <Text style={styles.dropHint}>
              {audio
                ? `${audio.mimeType}${audio.size ? ` · ${(audio.size / 1024 / 1024).toFixed(1)} MB` : ''}`
                : 'm4a, mp3, wav, ogg, webm, flac'}
            </Text>
            {audio ? <Chip label="Replace file" icon="swap-horizontal-outline" onPress={() => void pickAudio()} /> : null}
          </Pressable>

          {settings.stt_key_set === false ? (
            <Banner
              tone="info"
              message={`Uses ${STT_LABEL[settings.stt_provider]}. Add a key in Settings first. Audio is deleted after transcription.`}
              actionLabel="Settings"
              onAction={() => navigation.setTab('settings')}
            />
          ) : (
            <Text style={styles.note}>
              Transcribed with {STT_LABEL[settings.stt_provider]}, then analyzed by {LLM_PROVIDERS[settings.llm_provider].label}.
            </Text>
          )}
        </Card>
      ) : null}

      {mode === 'whatsapp' ? (
        <Card style={styles.card}>
          <View style={styles.cardHeading}>
            <View style={[styles.iconCircle, styles.iconCircleSage]}>
              <Ionicons name="logo-whatsapp" size={19} color={colors.deep} />
            </View>
            <View style={styles.flex}>
              <Text style={styles.cardTitle}>A WhatsApp export</Text>
              <Text style={styles.cardCaption}>Parse the .zip or the _chat.txt on-device.</Text>
            </View>
          </View>

          <View style={styles.stepsList}>
            <Instruction index={1} text="In WhatsApp, open the chat → ⋮ → More → Export chat." />
            <Instruction index={2} text="Choose “Without media”. Save or share the .zip to this phone." />
            <Instruction index={3} text="Pick the .zip below. Nothing is uploaded anywhere." />
          </View>

          <Pressable
            onPress={() => void pickChat()}
            disabled={busy}
            style={({ pressed }) => [styles.dropZone, pressed && styles.dropPressed, busy && styles.disabled]}
          >
            <Ionicons name="document-attach-outline" size={26} color={colors.sage} />
            <Text style={styles.dropTitle}>{chat ? chat.fileName : 'Choose the chat export'}</Text>
            <Text style={styles.dropHint}>
              {chat
                ? `${chat.messages.length} messages · ${chat.skipped} system lines skipped`
                : 'WhatsApp .zip or .txt'}
            </Text>
          </Pressable>

          {chat ? (
            <View style={styles.preview}>
              {chat.messages.slice(0, 3).map((message) => (
                <View key={message.id} style={styles.previewLine}>
                  <Text style={styles.previewSpeaker}>{message.speaker}</Text>
                  <Text style={styles.previewText} numberOfLines={2}>
                    {message.text}
                  </Text>
                </View>
              ))}
              <Text style={styles.note}>Preview of the first {Math.min(3, chat.messages.length)} messages.</Text>
            </View>
          ) : null}
        </Card>
      ) : null}

      {mode === 'email' ? (
        <Card style={styles.card}>
          <View style={styles.cardHeading}>
            <View style={[styles.iconCircle, styles.iconCircleSage]}>
              <Ionicons name="mail-outline" size={19} color={colors.deep} />
            </View>
            <View style={styles.flex}>
              <Text style={styles.cardTitle}>A saved email</Text>
              <Text style={styles.cardCaption}>Import an .eml or exported message. Attachments stay untouched.</Text>
            </View>
          </View>

          <Pressable
            onPress={() => void pickEmail()}
            disabled={busy}
            style={({ pressed }) => [styles.dropZone, pressed && styles.dropPressed, busy && styles.disabled]}
          >
            <Ionicons name="document-text-outline" size={26} color={colors.sage} />
            <Text style={styles.dropTitle}>{email ? email.fileName : 'Choose an email file'}</Text>
            <Text style={styles.dropHint}>
              {email
                ? `${email.subject || 'No subject'} · ${email.participants.length} people`
                : 'Outlook .eml or plain text'}
            </Text>
          </Pressable>

          {email ? (
            <View style={styles.preview}>
              <Text style={styles.previewSpeaker}>{email.messages[0]?.speaker}</Text>
              <Text style={styles.previewText} numberOfLines={4}>
                {email.messages[0]?.text}
              </Text>
              <Text style={styles.note}>The message is parsed on-device. AI analysis uses your selected provider. Open attachments in your mail app.</Text>
            </View>
          ) : null}
        </Card>
      ) : null}

      {mode === 'paste' ? (
        <Card style={styles.card}>
          <View style={styles.cardHeading}>
            <View style={[styles.iconCircle, styles.iconCircleClay]}>
              <Ionicons name="clipboard-outline" size={19} color={colors.clay} />
            </View>
            <View style={styles.flex}>
              <Text style={styles.cardTitle}>Paste a conversation</Text>
              <Text style={styles.cardCaption}>Name-prefixed lines become speakers automatically.</Text>
            </View>
          </View>
          <Field
            label="Conversation"
            value={pasted}
            onChangeText={setPasted}
            placeholder={'Ana: Can you send the deck by Friday?\nMe: Yes, I will send it Thursday morning.'}
            multiline
            numberOfLines={10}
            inputStyle={styles.pasteInput}
          />
          <Field
            label="Participants (optional)"
            value={participants}
            onChangeText={setParticipants}
            placeholder="Ana, Me"
            hint="Comma-separated. Used when lines have no speaker prefix."
          />
        </Card>
      ) : null}

      <Field
        label="Conversation title"
        value={titleTouched ? title : effectiveTitle}
        onChangeText={(value) => {
          setTitle(value);
          setTitleTouched(true);
        }}
        placeholder="e.g. Call with Ana about the launch"
      />

      {busy ? (
        <Card style={styles.processing}>
          <Text style={styles.cardTitle}>Working…</Text>
          <ProgressSteps steps={steps} current={step} />
        </Card>
      ) : (
        <Button
          label={
            mode === 'audio'
              ? 'Transcribe and find commitments'
              : mode === 'whatsapp' || mode === 'email'
                ? 'Import and find commitments'
                : 'Analyze pasted conversation'
          }
          icon="sparkles"
          size="lg"
          fullWidth
          disabled={!canProcess}
          onPress={() => {
            if (mode === 'audio') void processAudio();
            else if (mode === 'whatsapp') void processChat();
            else if (mode === 'email') void processEmail();
            else void processPaste();
          }}
        />
      )}

      <Text style={styles.footerNote}>
        {'Audio is transcribed by your chosen STT provider, then deleted from this phone. Summaries and commitments are generated by your chosen LLM.'}
      </Text>
    </Screen>
  );
}

function ModeButton({
  icon,
  label,
  selected,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.mode, selected && styles.modeSelected, pressed && styles.disabled]}
      accessibilityRole="button"
      accessibilityState={{ selected }}
    >
      <Ionicons name={icon} size={18} color={selected ? colors.cream : colors.muted} />
      <Text style={[styles.modeLabel, selected && styles.modeLabelSelected]}>{label}</Text>
    </Pressable>
  );
}

function Instruction({ index, text: body }: { index: number; text: string }) {
  return (
    <View style={styles.instruction}>
      <View style={styles.instructionDot}>
        <Text style={styles.instructionNumber}>{index}</Text>
      </View>
      <Text style={styles.instructionText}>{body}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  modeRow: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: spacing.md,
  },
  mode: {
    flex: 1,
    height: 54,
    borderRadius: radii.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  modeSelected: {
    backgroundColor: colors.deep,
    borderColor: colors.deep,
  },
  modeLabel: {
    ...text.micro,
    fontSize: 11,
    fontFamily: fonts.sansBold,
    color: colors.muted,
  },
  modeLabelSelected: {
    color: colors.cream,
  },
  card: { gap: spacing.md },
  cardHeading: { flexDirection: 'row', gap: spacing.md, alignItems: 'center' },
  iconCircle: {
    width: 38,
    height: 38,
    borderRadius: radii.md,
    backgroundColor: colors.goldSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconCircleSage: { backgroundColor: colors.sageSoft },
  iconCircleClay: { backgroundColor: colors.claySoft },
  cardTitle: { ...text.small, fontFamily: fonts.sansBold, color: colors.ink },
  cardCaption: { ...text.tiny, color: colors.muted, lineHeight: 16 },
  dropZone: {
    borderRadius: radii.md,
    borderWidth: 1.5,
    borderColor: colors.sageLine,
    borderStyle: 'dashed',
    backgroundColor: colors.surfaceAlt,
    paddingVertical: spacing.xl,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
    gap: 5,
  },
  dropPressed: { opacity: 0.85, backgroundColor: colors.sageSoft },
  disabled: { opacity: 0.6 },
  dropTitle: { ...text.small, fontFamily: fonts.sansBold, color: colors.ink, textAlign: 'center' },
  dropHint: { ...text.micro, fontSize: 11, color: colors.faint, textAlign: 'center' },
  note: { ...text.micro, fontSize: 11, color: colors.faint, lineHeight: 14 },
  stepsList: { gap: spacing.sm },
  instruction: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  instructionDot: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: colors.sageSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  instructionNumber: { ...text.micro, fontSize: 11, fontFamily: fonts.sansBold, color: colors.deep },
  instructionText: { ...text.tiny, flex: 1, color: colors.muted, lineHeight: 17 },
  preview: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.md,
    padding: spacing.md,
    gap: spacing.sm,
  },
  previewLine: { gap: 2 },
  previewSpeaker: { ...text.micro, fontSize: 11, fontFamily: fonts.sansBold, color: colors.deep },
  previewText: { ...text.tiny, color: colors.muted, lineHeight: 16 },
  pasteInput: { minHeight: 190 },
  processing: { gap: spacing.lg },
  footerNote: {
    ...text.micro,
    fontSize: 11,
    color: colors.faint,
    lineHeight: 15,
    textAlign: 'center',
    marginTop: spacing.md,
    paddingHorizontal: spacing.md,
  },
});

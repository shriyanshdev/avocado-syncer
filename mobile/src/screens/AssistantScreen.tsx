import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { Screen } from '../components/Screen';
import { Button } from '../components/Button';
import { Banner } from '../components/Banner';
import { Chip } from '../components/Chip';
import { useToast } from '../components/Toast';
import { useNavigation } from '../nav-context';
import { useStore } from '../store/useStore';
import { AssistantMessage } from '../types';
import { getLlmKey } from '../lib/secure';
import { assistantReply, ChatMessage, LLM_PROVIDERS } from '../lib/llm';
import { snapshotCounts } from '../lib/snapshot';
import { formatDate, formatTime, relativeDayLabel } from '../lib/dates';
import { colors, radii, spacing, text } from '../theme';

const QUICK_PROMPTS = [
  'What needs me today?',
  'Who should I follow up with?',
  'What is overdue?',
  'Summarize my week',
];

function contextFor(): string {
  const state = useStore.getState();
  const now = new Date();
  const openTasks = state.tasks
    .filter((task) => !task.done)
    .sort((a, b) => (a.due_at ?? '9999').localeCompare(b.due_at ?? '9999'))
    .slice(0, 12)
    .map((task) => `- Task: ${task.title}${task.due_at ? ` (due ${task.due_at})` : ' (no date)'}`);
  const meetings = state.meetings
    .filter((meeting) => meeting.status === 'scheduled')
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at))
    .slice(0, 8)
    .map((meeting) => `- Meeting: ${meeting.title} at ${meeting.starts_at} with ${meeting.participants.join(', ') || 'no listed participants'}`);
  const reminders = state.reminders
    .filter((reminder) => !reminder.done)
    .sort((a, b) => a.due_at.localeCompare(b.due_at))
    .slice(0, 8)
    .map((reminder) => `- Reminder: ${reminder.title} due ${reminder.due_at}`);
  const followUps = state.followUps
    .filter((followUp) => !followUp.done)
    .sort((a, b) => a.due_at.localeCompare(b.due_at))
    .slice(0, 8)
    .map((followUp) => {
      const contact = state.contacts.find((item) => item.id === followUp.contact_id)?.name;
      return `- Follow-up: ${followUp.title} due ${followUp.due_at}${contact ? ` with ${contact}` : ''}`;
    });
  const contacts = state.contacts
    .slice(0, 10)
    .map((contact) => {
      const last = contact.last_contact_at ? `last contact ${contact.last_contact_at}` : 'no contact logged';
      return `- ${contact.name}${contact.company ? ` (${contact.company})` : ''}, ${last}`;
    });
  const conversations = state.conversations
    .slice(0, 8)
    .map((conversation) => `- ${conversation.title} on ${conversation.started_at}${conversation.summary ? `: ${conversation.summary}` : ''}`);

  return [
    `Current time: ${now.toISOString()}`,
    `User timezone: ${state.profile.timezone}`,
    `User name: ${state.profile.name || 'Unknown'}`,
    `Counts: ${JSON.stringify(snapshotCounts(state))}`,
    '',
    'Open tasks:',
    ...(openTasks.length ? openTasks : ['- none']),
    '',
    'Upcoming meetings:',
    ...(meetings.length ? meetings : ['- none']),
    '',
    'Open reminders:',
    ...(reminders.length ? reminders : ['- none']),
    '',
    'Open follow-ups:',
    ...(followUps.length ? followUps : ['- none']),
    '',
    'People:',
    ...(contacts.length ? contacts : ['- none']),
    '',
    'Recent conversations:',
    ...(conversations.length ? conversations : ['- none']),
  ].join('\n');
}

export function AssistantScreen() {
  const navigation = useNavigation();
  const toast = useToast();
  const messages = useStore((state) => state.assistantMessages);
  const profile = useStore((state) => state.profile);
  const settings = useStore((state) => state.settings);
  const addAssistantMessage = useStore((state) => state.addAssistantMessage);
  const clearAssistantMessages = useStore((state) => state.clearAssistantMessages);

  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<ScrollViewInstance>(null);

  useEffect(() => {
    const timeout = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
    return () => clearTimeout(timeout);
  }, [messages.length, sending]);

  async function send(textOverride?: string) {
    const body = (textOverride ?? input).trim();
    if (!body || sending) return;
    setError(null);
    const key = await getLlmKey(settings.llm_provider);
    if (LLM_PROVIDERS[settings.llm_provider].requiresKey && !key) {
      setError(`Add your ${LLM_PROVIDERS[settings.llm_provider].label} API key in Settings to chat.`);
      return;
    }
    setInput('');
    addAssistantMessage('user', body);
    setSending(true);
    try {
      const history: ChatMessage[] = [
        ...useStore
          .getState()
          .assistantMessages.filter((message) => message.role === 'user' || message.role === 'assistant')
          .slice(-12)
          .map((message) => ({ role: message.role, content: message.text })),
      ];
      const reply = await assistantReply(
        history,
        contextFor(),
        { provider: settings.llm_provider, apiKey: key ?? '', model: settings.llm_model },
      );
      addAssistantMessage('assistant', reply);
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : 'The assistant could not reply. Try again.';
      setError(message);
    } finally {
      setSending(false);
    }
  }

  const firstName = profile.name.trim().split(' ')[0];

  return (
    <Screen
      title="Assistant"
      subtitle={`A thinking partner for your promises, using ${LLM_PROVIDERS[settings.llm_provider].label}.`}
      scroll={false}
      right={
        <Button
          iconOnly
          icon="trash-outline"
          size="sm"
          variant="secondary"
          accessibilityLabel="Clear conversation"
          onPress={() =>
            Alert.alert('Clear this conversation?', 'Your tasks, people and conversations are untouched.', [
              { text: 'Keep', style: 'cancel' },
              { text: 'Clear', style: 'destructive', onPress: () => clearAssistantMessages() },
            ])
          }
        />
      }
    >
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={8}
      >
        {settings.llm_key_set === false ? (
          <View style={styles.bannerWrap}>
            <Banner
              tone="info"
              message={`No ${LLM_PROVIDERS[settings.llm_provider].label} key saved yet. Add one to chat.`}
              actionLabel="Settings"
              onAction={() => navigation.setTab('settings')}
            />
          </View>
        ) : null}
        {error ? (
          <View style={styles.bannerWrap}>
            <Banner tone="error" message={error} onDismiss={() => setError(null)} />
          </View>
        ) : null}

        <ScrollView
          ref={scrollRef}
          style={styles.flex}
          contentContainerStyle={styles.chat}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}
        >
          {messages.map((message) => (
            <Bubble key={message.id} message={message} userLabel={firstName || 'You'} />
          ))}
          {sending ? (
            <View style={styles.assistantRow}>
              <View style={styles.leafAvatar}>
                <Ionicons name="leaf" size={14} color={colors.deep} />
              </View>
              <View style={[styles.bubble, styles.assistantBubble]} accessibilityLiveRegion="polite">
                <Text style={styles.thinking}>Thinking through your local context…</Text>
              </View>
            </View>
          ) : null}

          {messages.length <= 2 ? (
            <View style={styles.prompts}>
              <Text style={styles.promptLabel}>Try asking</Text>
              <View style={styles.promptRow}>
                {QUICK_PROMPTS.map((prompt) => (
                  <Chip key={prompt} label={prompt} icon="sparkles-outline" onPress={() => void send(prompt)} />
                ))}
              </View>
            </View>
          ) : null}
        </ScrollView>

        <View style={styles.composerWrap}>
          <View style={styles.composer}>
            <TextInput
              value={input}
              onChangeText={setInput}
              placeholder="Ask about a promise, a person, your week…"
              placeholderTextColor={colors.faint}
              style={styles.input}
              multiline
              maxLength={1600}
              editable={!sending}
              accessibilityLabel="Message the assistant"
            />
            <Pressable
              onPress={() => void send()}
              disabled={!input.trim() || sending}
              style={({ pressed }) => [
                styles.sendButton,
                (!input.trim() || sending) && styles.sendDisabled,
                pressed && styles.sendPressed,
              ]}
              accessibilityLabel="Send message"
              accessibilityRole="button"
              accessibilityState={{ disabled: !input.trim() || sending }}
            >
              <Ionicons name="arrow-up" size={18} color={colors.cream} />
            </Pressable>
          </View>
          <Text style={styles.disclaimer}>Your question and relevant information from your phone are sent to your selected AI provider.</Text>
        </View>
      </KeyboardAvoidingView>
    </Screen>
  );
}

function Bubble({ message, userLabel }: { message: AssistantMessage; userLabel: string }) {
  const isUser = message.role === 'user';
  return (
    <View style={[styles.messageRow, isUser ? styles.userRow : styles.assistantRow]}>
      {!isUser ? (
        <View style={styles.leafAvatar}>
          <Ionicons name="leaf" size={14} color={colors.deep} />
        </View>
      ) : null}
      <View style={styles.bubbleColumn}>
        <View style={[styles.bubble, isUser ? styles.userBubble : styles.assistantBubble]}>
          <Text style={[styles.bubbleText, isUser && styles.userText]}>{message.text}</Text>
        </View>
        <Text style={[styles.bubbleMeta, isUser && styles.userMeta]}>
          {isUser ? userLabel : 'Avocado'} · {formatTime(message.created_at)}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  bannerWrap: { paddingHorizontal: spacing.xl, paddingBottom: spacing.sm },
  chat: { paddingHorizontal: spacing.xl, paddingTop: spacing.sm, paddingBottom: spacing.lg, gap: spacing.md },
  messageRow: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start' },
  userRow: { justifyContent: 'flex-end' },
  assistantRow: { justifyContent: 'flex-start' },
  leafAvatar: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.sageSoft,
    borderWidth: 1,
    borderColor: colors.sageLine,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  bubbleColumn: { maxWidth: '84%', gap: 3 },
  bubble: {
    borderRadius: radii.lg,
    paddingVertical: spacing.sm + 2,
    paddingHorizontal: spacing.md + 1,
  },
  assistantBubble: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderTopLeftRadius: 6,
  },
  userBubble: {
    backgroundColor: colors.deep,
    borderTopRightRadius: 6,
  },
  bubbleText: { ...text.small, fontSize: 14, lineHeight: 20, color: colors.ink },
  userText: { color: colors.cream },
  bubbleMeta: { ...text.micro, fontSize: 8.5, color: colors.faint, marginLeft: 4 },
  userMeta: { textAlign: 'right', marginRight: 4, marginLeft: 0 },
  thinking: { ...text.tiny, color: colors.muted, fontStyle: 'italic' },
  prompts: { marginTop: spacing.sm, gap: spacing.sm },
  promptLabel: { ...text.label, color: colors.faint },
  promptRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  composerWrap: {
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.sm,
    paddingBottom: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.cream,
    gap: 5,
  },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    paddingLeft: spacing.md,
    paddingRight: 6,
    paddingVertical: 6,
  },
  input: {
    flex: 1,
    maxHeight: 110,
    minHeight: 34,
    paddingVertical: 6,
    fontSize: 14.5,
    lineHeight: 20,
    color: colors.ink,
  },
  sendButton: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.deep,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendDisabled: { backgroundColor: colors.borderStrong },
  sendPressed: { opacity: 0.8 },
  disclaimer: { ...text.micro, fontSize: 11, color: colors.muted, textAlign: 'center' },
});

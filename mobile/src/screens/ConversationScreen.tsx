import { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { Screen } from '../components/Screen';
import { Card } from '../components/Card';
import { Chip } from '../components/Chip';
import { Button } from '../components/Button';
import { Banner } from '../components/Banner';
import { EmptyState } from '../components/EmptyState';
import { Field } from '../components/Field';
import { ModalSheet } from '../components/ModalSheet';
import { SuggestionCard } from '../components/SuggestionCard';
import { useToast } from '../components/Toast';
import { useNavigation } from '../nav-context';
import { useStore } from '../store/useStore';
import { getLlmKey } from '../lib/secure';
import { extractCommitments, LLM_PROVIDERS, summarizeConversation } from '../lib/llm';
import { buildCallerContext, callerFromConversation } from '../lib/callRecordings';
import { formatDate, formatDurationLabel, formatTime } from '../lib/dates';
import { CONVERSATION_SOURCE_LABEL } from '../types';
import { colors, radii, spacing, fonts, text } from '../theme';

type Tab = 'summary' | 'transcript' | 'suggestions';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong. Try again.';
}

export function ConversationScreen({ conversationId }: { conversationId: string }) {
  const navigation = useNavigation();
  const toast = useToast();
  const conversations = useStore((state) => state.conversations);
  const allSuggestions = useStore((state) => state.suggestions);
  // Select stable store slices and derive arrays outside the selector. Returning
  // a fresh array from a Zustand selector makes useSyncExternalStore loop.
  const conversation = useMemo(
    () => conversations.find((item) => item.id === conversationId),
    [conversations, conversationId],
  );
  const suggestions = useMemo(
    () => allSuggestions.filter((item) => item.conversation_id === conversationId),
    [allSuggestions, conversationId],
  );
  const profile = useStore((state) => state.profile);
  const settings = useStore((state) => state.settings);
  const updateConversation = useStore((state) => state.updateConversation);
  const deleteConversation = useStore((state) => state.deleteConversation);
  const addSuggestions = useStore((state) => state.addSuggestions);
  const resetSuggestions = useStore((state) => state.resetSuggestionsForConversation);

  const [tab, setTab] = useState<Tab>('summary');
  const [busy, setBusy] = useState<'summary' | 'extract' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [extractOpen, setExtractOpen] = useState(false);

  const pending = useMemo(() => suggestions.filter((item) => item.status === 'pending'), [suggestions]);
  const approved = useMemo(() => suggestions.filter((item) => item.status === 'approved'), [suggestions]);

  if (!conversation) {
    return (
      <Screen title="Gone" onBack={() => navigation.pop()}>
        <EmptyState
          icon="leaf-outline"
          title="This conversation is no longer here"
          body="It may have been deleted. Your other conversations are safe in the inbox."
          action={<Button label="Back to inbox" onPress={() => navigation.pop()} />}
        />
      </Screen>
    );
  }

  // Older persisted records may not have arrays yet. Keep rendering safe even
  // before the store merge has a chance to repair them.
  const transcript = Array.isArray(conversation.transcript) ? conversation.transcript : [];
  const participants = Array.isArray(conversation.participants) ? conversation.participants : [];

  async function runSummary() {
    if (!conversation) return;
    setError(null);
    const key = await getLlmKey(settings.llm_provider);
    if (LLM_PROVIDERS[settings.llm_provider].requiresKey && !key) {
      setError(`Add your ${LLM_PROVIDERS[settings.llm_provider].label} API key in Settings to write a summary.`);
      return;
    }
    setBusy('summary');
    try {
      const summary = await summarizeConversation(
        conversation,
        {
          provider: settings.llm_provider,
          apiKey: key ?? '',
          model: settings.llm_model,
        },
        earlierContextFor(conversation),
      );
      updateConversation(conversation.id, { summary });
      toast.show('Summary saved.', 'success');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(null);
    }
  }

  async function runExtraction() {
    if (!conversation) return;
    setError(null);
    const key = await getLlmKey(settings.llm_provider);
    if (LLM_PROVIDERS[settings.llm_provider].requiresKey && !key) {
      setError(`Add your ${LLM_PROVIDERS[settings.llm_provider].label} API key in Settings to extract commitments.`);
      return;
    }
    setBusy('extract');
    setExtractOpen(false);
    try {
      const outcome = await extractCommitments(
        conversation,
        { provider: settings.llm_provider, apiKey: key ?? '', model: settings.llm_model },
        { timezone: profile.timezone, earlierContext: earlierContextFor(conversation) },
      );
      if (outcome.result.suggestions.length === 0) {
        setError(outcome.result.errors[0] ?? 'No commitments were found in this conversation.');
        return;
      }
      resetSuggestions(conversation.id);
      addSuggestions(conversation.id, outcome.result.suggestions);
      if (outcome.result.errors.length > 0) setError(outcome.result.errors.join(' '));
      toast.show(
        `${outcome.result.suggestions.length} ${outcome.result.suggestions.length === 1 ? 'commitment' : 'commitments'} ready to review.`,
        'success',
      );
      setTab('suggestions');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(null);
    }
  }

  function earlierContextFor(item: typeof conversation): string {
    if (!item) return '';
    return buildCallerContext(
      useStore.getState().conversations,
      callerFromConversation(item),
      item.id,
    );
  }

  function openEdit() {
    if (!conversation) return;
    setDraftTitle(conversation.title);
    setEditOpen(true);
  }

  return (
    <Screen
      title={conversation.title}
      subtitle={`${formatDate(conversation.started_at)} · ${transcript.length} messages${conversation.duration_sec ? ` · ${formatDurationLabel(conversation.duration_sec)}` : ''}`}
      onBack={() => navigation.pop()}
      headerLayout="stacked"
      titleNumberOfLines={3}
      right={
        <>
          <Button iconOnly icon="pencil-outline" variant="secondary" size="sm" onPress={openEdit} accessibilityLabel="Edit title" />
          <Button
            iconOnly
            icon="trash-outline"
            variant="secondary"
            size="sm"
            onPress={() => setDeleteOpen(true)}
            accessibilityLabel="Delete conversation"
          />
        </>
      }
    >
      {error ? <Banner tone="error" title="Could not finish that" message={error} onDismiss={() => setError(null)} /> : null}
      {busy ? (
        <Banner
          tone="info"
          title={busy === 'summary' ? 'Writing a summary' : 'Finding commitments'}
          message={`Using ${LLM_PROVIDERS[settings.llm_provider].label}. This usually takes a few seconds.`}
        />
      ) : null}

      <View style={styles.metaRow}>
        {participants.slice(0, 4).map((participant) => (
          <Chip key={participant} label={participant} icon="person-outline" />
        ))}
        {pending.length > 0 ? <Chip label={`${pending.length} pending`} tone="gold" icon="hourglass-outline" /> : null}
        {approved.length > 0 ? <Chip label={`${approved.length} approved`} tone="sage" icon="checkmark" /> : null}
      </View>

      <View style={styles.tabs}>
        <TabButton label="Summary" active={tab === 'summary'} onPress={() => setTab('summary')} />
        <TabButton label={`Transcript (${transcript.length})`} active={tab === 'transcript'} onPress={() => setTab('transcript')} />
        <TabButton label={`Promises (${suggestions.length})`} active={tab === 'suggestions'} onPress={() => setTab('suggestions')} />
      </View>

      {tab === 'summary' ? (
        <>
          {conversation.summary ? (
            <Card style={styles.summaryCard}>
              <View style={styles.summaryHeader}>
                <View style={styles.iconCircle}>
                  <Ionicons name="sparkles-outline" size={17} color={colors.deep} />
                </View>
                <Text style={styles.summaryLabel}>Saved summary</Text>
                {busy === 'summary' ? <ActivityIndicator size="small" color={colors.sage} /> : null}
              </View>
              <Text style={styles.summaryText}>{conversation.summary}</Text>
              <View style={styles.buttonRow}>
                <Button label="Re-summarize" icon="refresh" size="sm" variant="secondary" loading={busy === 'summary'} onPress={() => void runSummary()} />
                <Button
                  label="Delete summary"
                  icon="trash-outline"
                  size="sm"
                  variant="ghost"
                  onPress={() => {
                    updateConversation(conversation.id, { summary: '' });
                    toast.show('Summary deleted. The transcript is untouched.', 'info');
                  }}
                />
              </View>
            </Card>
          ) : (
            <Card style={styles.emptyCard}>
              <View style={styles.emptyIcon}>
                <Ionicons name="sparkles-outline" size={25} color={colors.deep} />
              </View>
              <Text style={styles.emptyTitle}>No summary yet</Text>
              <Text style={styles.emptyBody}>
                A {LLM_PROVIDERS[settings.llm_provider].label} summary keeps the shape of the conversation. You can delete it any time.
              </Text>
              <Button label="Write a summary" icon="sparkles" loading={busy === 'summary'} onPress={() => void runSummary()} />
            </Card>
          )}

          <Card style={styles.extractCard}>
            <View style={styles.extractHeader}>
              <View style={[styles.iconCircle, styles.iconGold]}>
                <Ionicons name="leaf-outline" size={17} color="#7A5A12" />
              </View>
              <View style={styles.flex}>
                <Text style={styles.extractTitle}>Commitments</Text>
                <Text style={styles.extractBody}>
                  Find the promises in this conversation and turn them into things you can actually keep.
                </Text>
              </View>
            </View>
            <Button
              label={suggestions.length > 0 ? 'Find commitments again' : 'Find commitments'}
              icon="search"
              variant="secondary"
              loading={busy === 'extract'}
              onPress={() => (pending.length > 0 ? setExtractOpen(true) : void runExtraction())}
            />
          </Card>
        </>
      ) : null}

      {tab === 'transcript' ? (
        <View style={styles.transcript}>
          {transcript.map((message, index) => {
            const previous = transcript[index - 1];
            const sameSpeaker = previous?.speaker === message.speaker;
            return (
              <View key={message.id} style={styles.messageRow}>
                <View style={styles.messageRail}>
                  {!sameSpeaker ? (
                    <View style={styles.avatar}>
                      <Text style={styles.avatarText}>{message.speaker.trim()[0]?.toUpperCase() ?? '?'}</Text>
                    </View>
                  ) : (
                    <View style={styles.avatarSpacer} />
                  )}
                </View>
                <View style={styles.messageBody}>
                  {!sameSpeaker ? (
                    <View style={styles.speakerRow}>
                      <Text style={styles.speaker}>{message.speaker}</Text>
                      <Text style={styles.messageTime}>{formatTime(message.at)}</Text>
                    </View>
                  ) : null}
                  <Text style={styles.messageText}>{message.text}</Text>
                </View>
              </View>
            );
          })}
          {transcript.length === 0 ? (
            <EmptyState
              icon="document-text-outline"
              title="No transcript"
              body="Audio was not transcribed or the import was empty."
            />
          ) : null}
        </View>
      ) : null}

      {tab === 'suggestions' ? (
        <View style={styles.suggestions}>
          <View style={styles.suggestionsHeader}>
            <Text style={styles.suggestionsTitle}>
              {pending.length > 0 ? `${pending.length} waiting for you` : 'Everything reviewed'}
            </Text>
            <Button
              label="Re-extract"
              icon="refresh"
              size="sm"
              variant="secondary"
              loading={busy === 'extract'}
              onPress={() => (pending.length > 0 ? setExtractOpen(true) : void runExtraction())}
            />
          </View>

          {pending.length > 0 ? (
            <Button
              label={`Review ${pending.length} ${pending.length === 1 ? 'suggestion' : 'suggestions'}`}
              icon="checkmark-done"
              fullWidth
              onPress={() => navigation.push({ name: 'review', conversationId: conversation.id })}
            />
          ) : null}

          {suggestions.length === 0 ? (
            <EmptyState
              icon="search-outline"
              title="No promises pulled out yet"
              body="Run extraction to look for tasks, meetings, reminders, follow-ups and contact details in this conversation."
              action={<Button label="Find commitments" icon="sparkles" onPress={() => void runExtraction()} />}
            />
          ) : (
            suggestions
              .slice()
              .sort((a, b) => {
                const order = { pending: 0, approved: 1, rejected: 2 };
                return order[a.status] - order[b.status] || b.confidence - a.confidence;
              })
              .map((suggestion) => (
                <SuggestionCard
                  key={suggestion.id}
                  suggestion={suggestion}
                  onPress={
                    suggestion.status === 'pending'
                      ? () => navigation.push({ name: 'review', conversationId: conversation.id })
                      : undefined
                  }
                />
              ))
          )}
          {suggestions.length > 0 ? (
            <Text style={styles.manageNote}>
              Approved items live in Plan. Re-extracting replaces pending suggestions and keeps decisions you already made.
            </Text>
          ) : null}
        </View>
      ) : null}

      <ModalSheet
        visible={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title="Delete this conversation?"
        subtitle="Its transcript, summary and pending suggestions leave this phone. Approved tasks, meetings and reminders stay in your plan."
        footer={
          <>
            <Button
              label="Delete conversation"
              variant="danger"
              icon="trash-outline"
              fullWidth
              onPress={() => {
                deleteConversation(conversation.id);
                setDeleteOpen(false);
                navigation.pop();
              }}
            />
            <Button label="Keep it" variant="ghost" fullWidth onPress={() => setDeleteOpen(false)} />
          </>
        }
      >
        <Text style={styles.sheetBody}>
          This cannot be undone. Any snapshot already on the sync server is unchanged until you sync again.
        </Text>
      </ModalSheet>

      <ModalSheet
        visible={editOpen}
        onClose={() => setEditOpen(false)}
        title="Edit title"
        footer={
          <Button
            label="Save title"
            fullWidth
            onPress={() => {
              const next = draftTitle.trim();
              if (next) updateConversation(conversation.id, { title: next });
              setEditOpen(false);
            }}
          />
        }
      >
        <Field label="Conversation title" value={draftTitle} onChangeText={setDraftTitle} autoFocus />
      </ModalSheet>

      <ModalSheet
        visible={extractOpen}
        onClose={() => setExtractOpen(false)}
        title="Replace pending suggestions?"
        subtitle={`${pending.length} pending ${pending.length === 1 ? 'suggestion' : 'suggestions'} will be replaced. Approved and rejected history stays.`}
        footer={
          <>
            <Button label="Re-extract now" icon="refresh" fullWidth loading={busy === 'extract'} onPress={() => void runExtraction()} />
            <Button label="Cancel" variant="ghost" fullWidth onPress={() => setExtractOpen(false)} />
          </>
        }
      >
        <Text style={styles.sheetBody}>
          Extraction uses {LLM_PROVIDERS[settings.llm_provider].label} and your key from the device keystore. This may find a different set of commitments.
        </Text>
      </ModalSheet>
    </Screen>
  );
}

function TabButton({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.tab, active && styles.tabActive, pressed && styles.tabPressed]}
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
    >
      <Text style={[styles.tabLabel, active && styles.tabLabelActive]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  metaRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: spacing.md },
  tabs: {
    flexDirection: 'row',
    backgroundColor: colors.creamDeep,
    borderRadius: radii.md,
    padding: 3,
    marginBottom: spacing.md,
  },
  tab: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: radii.sm,
    alignItems: 'center',
  },
  tabActive: { backgroundColor: colors.surface },
  tabPressed: { opacity: 0.7 },
  tabLabel: { ...text.micro, fontSize: 11, fontFamily: fonts.sansBold, color: colors.muted },
  tabLabelActive: { color: colors.deep },
  summaryCard: { gap: spacing.md },
  summaryHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  summaryLabel: { ...text.label, flex: 1, color: colors.muted },
  summaryText: { ...text.body, lineHeight: 23, color: colors.ink },
  iconCircle: {
    width: 34,
    height: 34,
    borderRadius: radii.sm,
    backgroundColor: colors.sageSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconGold: { backgroundColor: colors.goldSoft },
  buttonRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  emptyCard: { alignItems: 'center', paddingVertical: spacing.xxl, gap: spacing.sm },
  emptyIcon: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: colors.sageSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.xs,
  },
  emptyTitle: { ...text.heading, fontSize: 17 },
  emptyBody: { ...text.small, textAlign: 'center', color: colors.muted, maxWidth: 300 },
  extractCard: { marginTop: spacing.md, gap: spacing.md },
  extractHeader: { flexDirection: 'row', gap: spacing.md, alignItems: 'center' },
  extractTitle: { ...text.small, fontFamily: fonts.sansBold },
  extractBody: { ...text.tiny, color: colors.muted, lineHeight: 16 },
  transcript: { gap: spacing.md, paddingBottom: spacing.md },
  messageRow: { flexDirection: 'row', gap: spacing.sm },
  messageRail: { width: 34, alignItems: 'center' },
  avatar: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: colors.sageSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarSpacer: { width: 30, height: 30 },
  avatarText: { ...text.tiny, fontFamily: fonts.sansBold, color: colors.deep },
  messageBody: { flex: 1, paddingBottom: 4 },
  speakerRow: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm, marginBottom: 2 },
  speaker: { ...text.micro, fontSize: 11, fontFamily: fonts.sansBold, color: colors.deep },
  messageTime: { ...text.micro, fontSize: 11, color: colors.faint },
  messageText: { ...text.small, color: colors.ink, lineHeight: 20 },
  suggestions: { gap: spacing.md },
  suggestionsHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  suggestionsTitle: { ...text.small, fontFamily: fonts.sansBold, flex: 1 },
  manageNote: { ...text.micro, fontSize: 11, color: colors.faint, lineHeight: 15, textAlign: 'center' },
  sheetBody: { ...text.small, color: colors.muted, lineHeight: 20 },
});

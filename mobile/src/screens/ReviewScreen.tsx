import { useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { Screen } from '../components/Screen';
import { Card } from '../components/Card';
import { Chip } from '../components/Chip';
import { Button } from '../components/Button';
import { Banner } from '../components/Banner';
import { EmptyState } from '../components/EmptyState';
import { Field } from '../components/Field';
import { SuggestionCard } from '../components/SuggestionCard';
import { useToast } from '../components/Toast';
import { useNavigation } from '../nav-context';
import { useStore } from '../store/useStore';
import {
  CommitmentSuggestion,
  Conversation,
  SuggestionType,
  TranscriptMessage,
} from '../types';
import { SUGGESTION_LABEL, requiresDate } from '../lib/validation';
import {
  formatDate,
  formatDateTimeInput,
  formatTime,
  resolveDateTime,
} from '../lib/dates';
import { colors, radii, spacing, fonts, text, toneStyles } from '../theme';

const typeIcon: Record<SuggestionType, keyof typeof Ionicons.glyphMap> = {
  task: 'checkbox-outline',
  meeting: 'calendar-outline',
  reminder: 'alarm-outline',
  follow_up: 'arrow-undo-outline',
  contact_update: 'person-outline',
};

function confidenceLabel(value: number): string {
  if (value >= 0.8) return 'High confidence';
  if (value >= 0.5) return 'Worth a look';
  return 'Low confidence';
}

function localDateText(suggestion: CommitmentSuggestion): string {
  const iso = suggestion.type === 'meeting' ? suggestion.starts_at : suggestion.due_at;
  return formatDateTimeInput(iso);
}

export function ReviewScreen({ conversationId }: { conversationId?: string }) {
  const navigation = useNavigation();
  const toast = useToast();
  const suggestions = useStore((state) => state.suggestions);
  const conversations = useStore((state) => state.conversations);
  const profile = useStore((state) => state.profile);
  const approveSuggestion = useStore((state) => state.approveSuggestion);

  const conversation = conversationId ? conversations.find((item) => item.id === conversationId) : undefined;
  const conversationById = useMemo(() => new Map(conversations.map((item) => [item.id, item])), [conversations]);
  const transcriptByConversationId = useMemo(() => new Map(conversations.map((item) => [
    item.id,
    new Map((Array.isArray(item.transcript) ? item.transcript : []).map((message) => [message.id, message])),
  ])), [conversations]);

  const pending = useMemo(
    () =>
      suggestions
        .filter((suggestion) => suggestion.status === 'pending' && (!conversationId || suggestion.conversation_id === conversationId))
        .slice()
        .sort((a, b) => {
          const order = { meeting: 0, reminder: 1, follow_up: 2, task: 3, contact_update: 4 };
          return order[a.type] - order[b.type] || b.confidence - a.confidence;
        }),
    [suggestions, conversationId],
  );

  const decided = useMemo(
    () =>
      suggestions
        .filter((suggestion) => suggestion.status !== 'pending' && (!conversationId || suggestion.conversation_id === conversationId))
        .slice(0, 12),
    [suggestions, conversationId],
  );

  function approveAllReady() {
    const ready = pending.filter(
      (suggestion) => !requiresDate(suggestion.type) || (suggestion.type === 'meeting' ? suggestion.starts_at : suggestion.due_at),
    );
    if (ready.length === 0) {
      toast.show('No suggestions have dates yet. Open one to add a date.', 'warning');
      return;
    }
    let approved = 0;
    let conflicts = 0;
    ready.forEach((suggestion) => {
      const result = approveSuggestion(suggestion.id);
      if (result.ok) {
        approved += 1;
        if (result.conflicts && result.conflicts.length > 0) conflicts += 1;
      }
    });
    toast.show(
      `${approved} ${approved === 1 ? 'promise' : 'promises'} approved${conflicts ? ` · ${conflicts} overlapping meeting${conflicts === 1 ? '' : 's'}` : ''}.`,
      conflicts > 0 ? 'warning' : 'success',
    );
  }

  return (
    <Screen
      title={pending.length > 0 ? `${pending.length} to decide` : 'Review'}
      subtitle={
        pending.length > 0
          ? 'Edit anything that is fuzzy, then approve what becomes real. Missing dates block approval.'
          : 'Nothing waits on you here. Approved items live in Plan.'
      }
      onBack={() => navigation.pop()}
    >
      {conversation ? (
        <Pressable
          onPress={() => navigation.push({ name: 'conversation', id: conversation.id })}
          style={styles.sourceChip}
        >
          <Ionicons name="chatbubble-ellipses-outline" size={14} color={colors.deep} />
          <Text style={styles.sourceText} numberOfLines={1}>
            {conversation.title}
          </Text>
          <Ionicons name="chevron-forward" size={13} color={colors.deep} />
        </Pressable>
      ) : null}

      {pending.length > 1 ? (
        <Button
          label={`Approve ${pending.length} ready items`}
          icon="checkmark-done"
          variant="secondary"
          size="sm"
          onPress={() => {
            Alert.alert(
              'Approve ready items?',
              'Items with dates will be approved as they are. Items without required dates are skipped.',
              [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Approve', onPress: approveAllReady },
              ],
            );
          }}
          style={styles.approveAll}
        />
      ) : null}

      {pending.length === 0 ? (
        <View style={styles.emptyWrap}>
          <EmptyState
            icon="checkmark-circle-outline"
            title={conversation ? 'This conversation is reviewed' : 'All caught up'}
            body={
              conversation
                ? 'Approved promises are in your plan. You can re-extract later if the conversation had more in it.'
                : 'Every suggestion has a decision. Capture another conversation when you are ready.'
            }
            action={
              <View style={styles.emptyActions}>
                <Button label="Open plan" icon="checkbox-outline" onPress={() => { navigation.resetToTab('plan'); }} />
                {conversation ? (
                  <Button
                    label="Back to conversation"
                    variant="secondary"
                    onPress={() => navigation.push({ name: 'conversation', id: conversation.id })}
                  />
                ) : null}
              </View>
            }
          />
        </View>
      ) : (
        <View style={styles.list}>
          {pending.map((suggestion) => (
            <PendingReviewCard
              key={suggestion.id}
              suggestion={suggestion}
              timezone={profile.timezone}
              conversationTitle={conversationById.get(suggestion.conversation_id)?.title}
              sourceMessages={
                suggestion.source_message_ids
                  .map((id) => transcriptByConversationId.get(suggestion.conversation_id)?.get(id))
                  .filter((message): message is Conversation['transcript'][number] => Boolean(message))
              }
              onApproved={(message, tone) => toast.show(message, tone)}
            />
          ))}
        </View>
      )}

      {decided.length > 0 ? (
        <View style={styles.decided}>
          <View style={styles.decidedHeader}>
            <Text style={styles.decidedTitle}>Recent decisions</Text>
            <Text style={styles.decidedCount}>{decided.length}</Text>
          </View>
          {decided.map((suggestion) => (
            <SuggestionCard
              key={suggestion.id}
              suggestion={suggestion}
              compact
              conversationLabel={conversations.find((item) => item.id === suggestion.conversation_id)?.title}
            />
          ))}
        </View>
      ) : null}
    </Screen>
  );
}

interface PendingReviewCardProps {
  suggestion: CommitmentSuggestion;
  timezone: string;
  conversationTitle?: string;
  sourceMessages: TranscriptMessage[];
  onApproved: (message: string, tone: 'success' | 'warning' | 'error') => void;
}

function PendingReviewCard({ suggestion, timezone, conversationTitle, sourceMessages, onApproved }: PendingReviewCardProps) {
  const updateSuggestion = useStore((state) => state.updateSuggestion);
  const approveSuggestion = useStore((state) => state.approveSuggestion);
  const rejectSuggestion = useStore((state) => state.rejectSuggestion);
  const { width } = useWindowDimensions();
  const compactActions = width < 380;

  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(suggestion.title);
  const [detail, setDetail] = useState(suggestion.detail);
  const [dateText, setDateText] = useState(localDateText(suggestion));
  const [dateTouched, setDateTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showSources, setShowSources] = useState(false);

  const resolution = dateText.trim()
    ? resolveDateTime(dateText, { timezone })
    : null;
  const required = requiresDate(suggestion.type);
  const dateValue = suggestion.type === 'meeting' ? suggestion.starts_at : suggestion.due_at;
  const needsDate = required && !dateValue;

  function buildPatch(): Partial<CommitmentSuggestion> | null {
    if (!title.trim()) {
      setError('Add a title before approving.');
      return null;
    }
    if (dateText.trim() && (!resolution || !resolution.ok)) {
      setError(resolution?.reason ?? 'That date could not be read. Try “tomorrow 3pm” or “2026-03-12 15:00”.');
      return null;
    }
    if (required && !resolution?.ok) {
      setError(`Add a date before approving this ${SUGGESTION_LABEL[suggestion.type].toLowerCase()}.`);
      return null;
    }
    const patch: Partial<CommitmentSuggestion> = {
      title: title.trim(),
      detail: detail.trim(),
    };
    if (suggestion.type === 'meeting') {
      if (resolution?.ok) {
        patch.starts_at = resolution.iso;
        const previousStart = suggestion.starts_at ? new Date(suggestion.starts_at).getTime() : null;
        const previousEnd = suggestion.ends_at ? new Date(suggestion.ends_at).getTime() : null;
        const duration = previousStart && previousEnd && previousEnd > previousStart
          ? previousEnd - previousStart
          : 3600000;
        patch.ends_at = new Date(new Date(resolution.iso ?? Date.now()).getTime() + Math.max(duration, 1800000)).toISOString();
      } else {
        patch.starts_at = null;
        patch.ends_at = null;
      }
    } else if (suggestion.type === 'task' || suggestion.type === 'reminder' || suggestion.type === 'follow_up') {
      patch.due_at = resolution?.ok ? resolution.iso : null;
    }
    return patch;
  }

  function handleApprove() {
    setError(null);
    const patch = buildPatch();
    if (!patch) return;
    updateSuggestion(suggestion.id, patch);
    const result = approveSuggestion(suggestion.id);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    onApproved(result.message, result.conflicts && result.conflicts.length > 0 ? 'warning' : 'success');
  }

  function handleReject() {
    Alert.alert('Reject this suggestion?', 'Nothing is created. You can still find it in the conversation history.', [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Reject',
        style: 'destructive',
        onPress: () => {
          rejectSuggestion(suggestion.id);
          onApproved('Suggestion rejected.', 'success');
        },
      },
    ]);
  }

  function applyQuickDate(label: string) {
    const resolved = resolveDateTime(label, { timezone });
    if (resolved.ok && resolved.iso) {
      setDateText(formatDateTimeInput(resolved.iso));
      setDateTouched(true);
      setError(null);
      setEditing(true);
    }
  }

  const preview = resolution?.ok
    ? `${formatDate(resolution.iso, timezone)} · ${formatTime(resolution.iso, timezone)}${resolution.ambiguous ? ' · assumed' : ''}`
    : null;

  return (
    <Card style={styles.reviewCard}>
      <View style={styles.topRow}>
        <Chip
          label={SUGGESTION_LABEL[suggestion.type]}
          tone={suggestion.type === 'meeting' ? 'gold' : suggestion.type === 'reminder' ? 'clay' : 'sage'}
          icon={typeIcon[suggestion.type]}
        />
        <View style={styles.confidenceBadge}>
          <View
            style={[
              styles.confidenceDot,
              { backgroundColor: suggestion.confidence >= 0.75 ? colors.sage : suggestion.confidence >= 0.45 ? colors.gold : colors.clay },
            ]}
          />
          <Text style={styles.confidenceText}>{confidenceLabel(suggestion.confidence)}</Text>
        </View>
      </View>

      <Text style={styles.title}>{title || 'Untitled commitment'}</Text>
      {detail ? <Text style={styles.detail}>{detail}</Text> : null}

      <View style={styles.metaRow}>
        <View style={styles.meta}>
          <Ionicons name="calendar-clear-outline" size={14} color={needsDate ? colors.clay : colors.muted} />
          <Text style={[styles.metaText, needsDate && styles.metaMissing]}>
            {dateValue ? `${formatDate(dateValue, timezone)} · ${formatTime(dateValue, timezone)}` : required ? 'Date required' : 'No date'}
          </Text>
        </View>
        {suggestion.contact_name ? (
          <View style={styles.meta}>
            <Ionicons name="person-outline" size={14} color={colors.muted} />
            <Text style={styles.metaText}>{suggestion.contact_name}</Text>
          </View>
        ) : null}
        {suggestion.participants.length > 0 ? (
          <View style={styles.meta}>
            <Ionicons name="people-outline" size={14} color={colors.muted} />
            <Text style={styles.metaText} numberOfLines={1}>{suggestion.participants.join(', ')}</Text>
          </View>
        ) : null}
      </View>

      {suggestion.ambiguities.length > 0 ? (
        <View style={styles.warnings}>
          <Ionicons name="help-circle-outline" size={15} color={toneStyles.gold.fg} />
          <View style={styles.flex}>
            <Text style={styles.warningTitle}>Worth checking</Text>
            {suggestion.ambiguities.map((item) => (
              <Text key={item} style={styles.warningText}>• {item}</Text>
            ))}
          </View>
        </View>
      ) : null}

      {needsDate && !editing ? (
        <Banner
          tone="warning"
          message={`This ${SUGGESTION_LABEL[suggestion.type].toLowerCase()} cannot be approved until it has a date. Edit it to add one.`}
        />
      ) : null}

      {editing ? (
        <View style={styles.editor}>
          <Field label="Title" value={title} onChangeText={setTitle} />
          <Field label="Detail" value={detail} onChangeText={setDetail} multiline numberOfLines={3} />
          {suggestion.type !== 'contact_update' ? (
            <>
              <Field
                label={suggestion.type === 'meeting' ? 'Starts' : 'Due'}
                value={dateText}
                onChangeText={(value) => {
                  setDateText(value);
                  setDateTouched(true);
                  setError(null);
                }}
                placeholder="tomorrow 3pm or 2026-03-12 15:00"
                hint={preview ?? 'Natural language works: “next Monday 10am”, “in 2 days”."'}
                error={dateTouched && dateText.trim() && resolution && !resolution.ok ? resolution.reason : null}
              />
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.quickDates}>
                <Chip label="Tomorrow 9am" onPress={() => applyQuickDate('tomorrow 9am')} icon="sunny-outline" />
                <Chip label="Next Monday 10am" onPress={() => applyQuickDate('next monday 10am')} icon="calendar-outline" />
                <Chip label="In 1 week" onPress={() => applyQuickDate('in 1 week')} icon="time-outline" />
                {(!required || dateText) ? (
                  <Chip label="Clear date" onPress={() => { setDateText(''); setDateTouched(true); }} icon="close-circle-outline" />
                ) : null}
              </ScrollView>
            </>
          ) : null}
          <View style={styles.buttonRow}>
            <Button
              label="Save changes"
              size="sm"
              variant="secondary"
              icon="checkmark"
              onPress={() => {
                const patch = buildPatch();
                if (!patch) return;
                updateSuggestion(suggestion.id, patch);
                setEditing(false);
                setError(null);
                onApproved('Changes saved.', 'success');
              }}
            />
            <Button
              label="Cancel"
              size="sm"
              variant="ghost"
              onPress={() => {
                setTitle(suggestion.title);
                setDetail(suggestion.detail);
                setDateText(localDateText(suggestion));
                setDateTouched(false);
                setEditing(false);
                setError(null);
              }}
            />
          </View>
        </View>
      ) : null}

      {error ? <Banner tone="error" message={error} onDismiss={() => setError(null)} /> : null}

      <View style={styles.actionRow}>
        <Button
          label="Approve"
          icon="checkmark"
          onPress={handleApprove}
          style={compactActions ? styles.approveWide : styles.flex}
        />
        <View style={styles.secondaryActions}>
          <Button
            label={editing ? 'Editing' : 'Edit'}
            icon="pencil-outline"
            variant="secondary"
            onPress={() => setEditing((value) => !value)}
            style={compactActions ? styles.flex : undefined}
          />
          <Button iconOnly icon="close" variant="danger" onPress={handleReject} accessibilityLabel="Reject suggestion" />
        </View>
      </View>

      {sourceMessages.length > 0 ? (
        <View>
          <Pressable
            onPress={() => setShowSources((value) => !value)}
            style={styles.sourceToggle}
            accessibilityRole="button"
            accessibilityLabel={`${showSources ? 'Hide' : 'Show'} ${sourceMessages.length} source ${sourceMessages.length === 1 ? 'message' : 'messages'}`}
            accessibilityState={{ expanded: showSources }}
          >
            <Ionicons name="chatbubbles-outline" size={13} color={colors.muted} />
            <Text style={styles.sourceToggleText}>
              {showSources ? 'Hide' : 'Show'} {sourceMessages.length} source {sourceMessages.length === 1 ? 'message' : 'messages'}
            </Text>
            <Ionicons name={showSources ? 'chevron-up' : 'chevron-down'} size={12} color={colors.muted} />
          </Pressable>
          {showSources ? (
            <View style={styles.sources}>
              {sourceMessages.slice(0, 4).map((message) => (
                <View key={message.id} style={styles.sourceMessage}>
                  <Text style={styles.sourceSpeaker}>{message.speaker}</Text>
                  <Text style={styles.sourceTextMessage}>“{message.text}”</Text>
                </View>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}

      <Text style={styles.origin} numberOfLines={1}>
        {conversationTitle ? `From ${conversationTitle}` : 'Source conversation'}
      </Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  sourceChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.sageSoft,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.sageLine,
    paddingVertical: 6,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.md,
    alignSelf: 'flex-start',
    maxWidth: '100%',
  },
  sourceText: { ...text.tiny, fontFamily: fonts.sansBold, color: colors.deep, flexShrink: 1 },
  approveAll: { marginBottom: spacing.md },
  emptyWrap: { paddingTop: spacing.lg },
  emptyActions: { gap: spacing.sm, alignItems: 'center' },
  list: { gap: spacing.md },
  reviewCard: { gap: spacing.md },
  topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm },
  confidenceBadge: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  confidenceDot: { width: 6, height: 6, borderRadius: 3 },
  confidenceText: { ...text.micro, fontSize: 11, color: colors.muted, fontFamily: fonts.sansBold },
  title: { ...text.heading, fontSize: 18, lineHeight: 24 },
  detail: { ...text.small, color: colors.muted, lineHeight: 20 },
  metaRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 5, maxWidth: '100%' },
  metaText: { ...text.tiny, color: colors.muted, fontFamily: fonts.sansSemi },
  metaMissing: { color: colors.clay },
  warnings: {
    flexDirection: 'row',
    gap: spacing.sm,
    backgroundColor: colors.goldSoft,
    borderRadius: radii.md,
    padding: spacing.md,
    alignItems: 'flex-start',
  },
  warningTitle: { ...text.micro, fontSize: 11, fontFamily: fonts.sansBold, color: '#6E5214', textTransform: 'uppercase', letterSpacing: 0.5 },
  warningText: { ...text.tiny, color: '#6E5214', lineHeight: 17 },
  editor: { gap: spacing.md, backgroundColor: colors.surfaceAlt, borderRadius: radii.md, padding: spacing.md },
  quickDates: { gap: spacing.sm, paddingRight: spacing.md },
  buttonRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, alignItems: 'center' },
  secondaryActions: { flexDirection: 'row', gap: spacing.sm, alignItems: 'center' },
  approveWide: { flexBasis: '100%' },
  sourceToggle: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  sourceToggleText: { ...text.micro, fontSize: 11, color: colors.muted, fontFamily: fonts.sansBold },
  sources: { gap: spacing.sm, marginTop: spacing.sm },
  sourceMessage: { borderLeftWidth: 2, borderLeftColor: colors.sageLine, paddingLeft: spacing.sm },
  sourceSpeaker: { ...text.micro, fontSize: 11, fontFamily: fonts.sansBold, color: colors.deep },
  sourceTextMessage: { ...text.tiny, color: colors.muted, fontStyle: 'italic', lineHeight: 16 },
  origin: { ...text.micro, fontSize: 11, color: colors.faint },
  decided: { marginTop: spacing.xxl, gap: spacing.md },
  decidedHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  decidedTitle: { ...text.small, fontFamily: fonts.sansBold },
  decidedCount: {
    ...text.micro,
    fontSize: 11,
    fontFamily: fonts.sansBold,
    color: colors.muted,
    backgroundColor: colors.creamDeep,
    borderRadius: radii.pill,
    paddingHorizontal: 7,
    paddingVertical: 2,
    overflow: 'hidden',
  },
});

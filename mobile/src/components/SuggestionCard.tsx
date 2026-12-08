import { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { CommitmentSuggestion, SuggestionType } from '../types';
import { SUGGESTION_LABEL } from '../lib/validation';
import { formatDateTime } from '../lib/dates';
import { colors, radii, spacing, fonts, text, toneStyles } from '../theme';
import { Card } from './Card';
import { Chip } from './Chip';

const typeIcon: Record<SuggestionType, keyof typeof Ionicons.glyphMap> = {
  task: 'checkbox-outline',
  meeting: 'calendar-outline',
  reminder: 'alarm-outline',
  follow_up: 'arrow-undo-outline',
  contact_update: 'person-outline',
};

const typeTone: Record<SuggestionType, 'sage' | 'gold' | 'clay' | 'neutral'> = {
  task: 'sage',
  meeting: 'gold',
  reminder: 'clay',
  follow_up: 'neutral',
  contact_update: 'neutral',
};

interface SuggestionCardProps {
  suggestion: CommitmentSuggestion;
  conversationLabel?: string;
  onPress?: () => void;
  footer?: ReactNode;
  compact?: boolean;
}

export function SuggestionCard({ suggestion, conversationLabel, onPress, footer, compact = false }: SuggestionCardProps) {
  const when = suggestion.type === 'meeting' ? suggestion.starts_at : suggestion.due_at;
  const confidence = Math.round(suggestion.confidence * 100);
  const statusLabel =
    suggestion.status === 'approved' ? 'Approved' : suggestion.status === 'rejected' ? 'Rejected' : 'Awaiting review';
  const statusTone =
    suggestion.status === 'approved' ? colors.success : suggestion.status === 'rejected' ? colors.danger : colors.muted;

  return (
    <Card onPress={onPress} style={styles.card}>
      <View style={styles.topRow}>
        <View style={styles.chips}>
          <Chip label={SUGGESTION_LABEL[suggestion.type]} tone={typeTone[suggestion.type]} icon={typeIcon[suggestion.type]} />
          {suggestion.status !== 'pending' ? (
            <Chip
              label={statusLabel}
              tone={suggestion.status === 'approved' ? 'sage' : 'danger'}
              icon={suggestion.status === 'approved' ? 'checkmark' : 'close'}
            />
          ) : null}
        </View>
        <View style={styles.confidence}>
          <Text style={styles.confidenceText}>{confidence}%</Text>
          <View style={styles.confidenceTrack}>
            <View
              style={[
                styles.confidenceFill,
                {
                  width: `${Math.max(6, confidence)}%`,
                  backgroundColor: confidence >= 75 ? colors.sage : confidence >= 45 ? colors.gold : colors.clay,
                },
              ]}
            />
          </View>
        </View>
      </View>

      <Text style={[styles.title, compact && styles.titleCompact]} numberOfLines={compact ? 2 : undefined}>
        {suggestion.title}
      </Text>
      {suggestion.detail && !compact ? (
        <Text style={styles.detail} numberOfLines={3}>
          {suggestion.detail}
        </Text>
      ) : null}

      <View style={styles.metaRow}>
        {when ? (
          <View style={styles.meta}>
            <Ionicons name="calendar-clear-outline" size={13} color={colors.muted} />
            <Text style={styles.metaText}>{formatDateTime(when)}</Text>
          </View>
        ) : suggestion.type === 'task' || suggestion.type === 'contact_update' ? (
          <View style={styles.meta}>
            <Ionicons name="leaf-outline" size={13} color={colors.muted} />
            <Text style={styles.metaText}>No date needed</Text>
          </View>
        ) : (
          <View style={styles.meta}>
            <Ionicons name="alert-circle-outline" size={13} color={colors.clay} />
            <Text style={[styles.metaText, styles.missing]}>Date needed</Text>
          </View>
        )}
        {suggestion.contact_name ? (
          <View style={styles.meta}>
            <Ionicons name="person-outline" size={13} color={colors.muted} />
            <Text style={styles.metaText} numberOfLines={1}>
              {suggestion.contact_name}
            </Text>
          </View>
        ) : null}
      </View>

      {suggestion.ambiguities.length > 0 ? (
        <View style={styles.ambiguities}>
          <Ionicons name="help-circle-outline" size={14} color={toneStyles.gold.fg} />
          <Text style={styles.ambiguityText} numberOfLines={2}>
            {suggestion.ambiguities.join(' · ')}
          </Text>
        </View>
      ) : null}

      {conversationLabel || suggestion.source_message_ids.length > 0 ? (
        <Text style={styles.source} numberOfLines={1}>
          {conversationLabel ? `From ${conversationLabel}` : 'Source conversation'}
          {suggestion.source_message_ids.length > 0
            ? ` · ${suggestion.source_message_ids.length} source ${suggestion.source_message_ids.length === 1 ? 'message' : 'messages'}`
            : ''}
        </Text>
      ) : null}

      {footer ? <View style={styles.footer}>{footer}</View> : null}
      <Text style={[styles.status, { color: statusTone }]}>{statusLabel}</Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: spacing.sm,
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: spacing.sm,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    flex: 1,
  },
  confidence: {
    alignItems: 'flex-end',
    gap: 3,
    width: 54,
  },
  confidenceText: {
    ...text.tiny,
    fontFamily: fonts.sansBold,
    color: colors.muted,
  },
  confidenceTrack: {
    width: 54,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.creamDeep,
    overflow: 'hidden',
  },
  confidenceFill: {
    height: 4,
    borderRadius: 2,
  },
  title: {
    ...text.heading,
    fontSize: 17,
    lineHeight: 23,
  },
  titleCompact: {
    fontSize: 15,
    lineHeight: 21,
  },
  detail: {
    ...text.small,
    color: colors.muted,
  },
  metaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.md,
    alignItems: 'center',
  },
  meta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    maxWidth: '85%',
  },
  metaText: {
    ...text.tiny,
    color: colors.muted,
    fontFamily: fonts.sansSemi,
  },
  missing: {
    color: colors.clay,
  },
  ambiguities: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    backgroundColor: colors.goldSoft,
    borderRadius: radii.sm,
    paddingVertical: 7,
    paddingHorizontal: spacing.sm,
  },
  ambiguityText: {
    ...text.tiny,
    color: '#6E5214',
    flex: 1,
    lineHeight: 16,
  },
  source: {
    ...text.micro,
    fontSize: 11,
    color: colors.faint,
    letterSpacing: 0.2,
  },
  footer: {
    marginTop: spacing.xs,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.sm,
  },
  status: {
    ...text.micro,
    fontSize: 11,
    fontFamily: fonts.sansBold,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
});

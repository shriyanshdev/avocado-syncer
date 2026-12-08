import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { CONVERSATION_SOURCE_LABEL, Conversation, ConversationSource } from '../types';
import { formatDateShort, formatDurationLabel, formatTime } from '../lib/dates';
import { colors, radii, spacing, fonts, text } from '../theme';
import { Card } from './Card';
import { Chip } from './Chip';

const sourceIcon: Record<ConversationSource, keyof typeof Ionicons.glyphMap> = {
  recording: 'mic-outline',
  audio_upload: 'cloud-upload-outline',
  whatsapp: 'logo-whatsapp',
  email: 'mail-outline',
  paste: 'clipboard-outline',
};

interface ConversationCardProps {
  conversation: Conversation;
  pendingCount?: number;
  onPress?: () => void;
}

export function ConversationCard({ conversation, pendingCount = 0, onPress }: ConversationCardProps) {
  const snippet = conversation.summary || 'No summary yet. Open to summarize and find the promises inside.';
  const transcriptCount = Array.isArray(conversation.transcript) ? conversation.transcript.length : 0;
  return (
    <Card onPress={onPress} style={styles.card}>
      <View style={styles.dateRow}>
        <Text style={styles.date}>
          {formatDateShort(conversation.started_at)} · {formatTime(conversation.started_at)}
        </Text>
        <View style={styles.rightMeta}>
          {conversation.duration_sec > 0 ? (
            <Text style={styles.duration}>{formatDurationLabel(conversation.duration_sec)}</Text>
          ) : null}
          <Ionicons name="chevron-forward" size={16} color={colors.faint} />
        </View>
      </View>

      <Text style={styles.title} numberOfLines={2}>
        {conversation.title}
      </Text>
      <Text style={styles.snippet} numberOfLines={2}>
        {snippet}
      </Text>

      <View style={styles.bottom}>
        <View style={styles.left}>
          <Chip label={CONVERSATION_SOURCE_LABEL[conversation.source]} icon={sourceIcon[conversation.source]} />
          {transcriptCount > 0 ? (
            <Text style={styles.messageCount} numberOfLines={1}>
              {transcriptCount} messages
            </Text>
          ) : null}
        </View>
        {pendingCount > 0 ? (
          <View style={styles.badge}>
            <View style={styles.badgeDot} />
            <Text style={styles.badgeText}>
              {pendingCount} to review
            </Text>
          </View>
        ) : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: 7,
  },
  dateRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  date: {
    ...text.label,
    color: colors.faint,
  },
  rightMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  duration: {
    ...text.tiny,
    color: colors.faint,
  },
  title: {
    ...text.serifTitle,
    fontSize: 19,
    lineHeight: 25,
    marginTop: 2,
  },
  snippet: {
    ...text.small,
    color: colors.muted,
    lineHeight: 19,
  },
  bottom: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: spacing.xs,
    gap: spacing.sm,
  },
  left: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flexShrink: 1,
    minWidth: 0,
  },
  messageCount: {
    ...text.micro,
    fontSize: 11,
    color: colors.faint,
    flexShrink: 1,
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.goldSoft,
    borderRadius: radii.pill,
    paddingVertical: 4,
    paddingHorizontal: spacing.sm,
    flexShrink: 0,
  },
  badgeDot: {
    width: 5,
    height: 5,
    borderRadius: 3,
    backgroundColor: colors.gold,
  },
  badgeText: {
    ...text.micro,
    fontSize: 11,
    fontFamily: fonts.sansBold,
    color: '#7A5A12',
  },
});

import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';

import { Screen } from '../components/Screen';
import { Chip } from '../components/Chip';
import { Button } from '../components/Button';
import { Banner } from '../components/Banner';
import { ConversationCard } from '../components/ConversationCard';
import { EmptyState } from '../components/EmptyState';
import { useNavigation } from '../nav-context';
import { useStore } from '../store/useStore';
import { CONVERSATION_SOURCE_LABEL, ConversationSource } from '../types';
import { colors, radii, spacing, fonts, text, groveGradient } from '../theme';

type Filter = 'all' | ConversationSource;

const filters: Array<{ key: Filter; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'recording', label: 'Calls' },
  { key: 'audio_upload', label: 'Audio' },
  { key: 'whatsapp', label: 'WhatsApp' },
  { key: 'email', label: 'Email' },
  { key: 'paste', label: 'Pasted' },
];

const quickActions: Array<{
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  caption: string;
  mode: 'audio' | 'whatsapp' | 'email' | 'paste';
}> = [
  { icon: 'cloud-upload-outline', label: 'Audio file', caption: 'A voice note', mode: 'audio' },
  { icon: 'logo-whatsapp', label: 'WhatsApp', caption: 'A chat export', mode: 'whatsapp' },
  { icon: 'mail-outline', label: 'Email', caption: 'An .eml file', mode: 'email' },
  { icon: 'clipboard-outline', label: 'Paste', caption: 'A conversation', mode: 'paste' },
];

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

export function InboxScreen() {
  const navigation = useNavigation();
  const { width } = useWindowDimensions();
  const narrow = width < 350;
  const conversations = useStore((state) => state.conversations);
  const suggestions = useStore((state) => state.suggestions);
  const profile = useStore((state) => state.profile);
  const [filter, setFilter] = useState<Filter>('all');

  const pendingByConversation = useMemo(() => {
    const map = new Map<string, number>();
    suggestions.forEach((suggestion) => {
      if (suggestion.status !== 'pending') return;
      map.set(suggestion.conversation_id, (map.get(suggestion.conversation_id) ?? 0) + 1);
    });
    return map;
  }, [suggestions]);

  const pendingTotal = suggestions.filter((suggestion) => suggestion.status === 'pending').length;
  const filtered = useMemo(
    () => (filter === 'all' ? conversations : conversations.filter((item) => item.source === filter)),
    [conversations, filter],
  );

  const firstName = profile.name.trim().split(' ')[0];

  return (
    <Screen
      title="Inbox"
      subtitle={`${greeting()}${firstName ? `, ${firstName}` : ''}. What did you promise?`}
      right={
        <Pressable
          onPress={() => navigation.setTab('settings')}
          style={styles.avatar}
          accessibilityLabel="Open settings"
          accessibilityRole="button"
        >
          <Text style={styles.avatarText}>{firstName ? firstName[0]?.toUpperCase() : 'A'}</Text>
        </Pressable>
      }
    >
      <LinearGradient
        colors={groveGradient}
        start={{ x: 0.1, y: 0 }}
        end={{ x: 0.9, y: 1 }}
        style={styles.hero}
      >
        <Ionicons name="leaf" size={218} color="rgba(215, 160, 58, 0.10)" style={styles.heroLeaf} />
        <View style={styles.heroSeal}>
          <Ionicons name="leaf" size={17} color={colors.gold} />
        </View>
        <Text style={[styles.heroTitle, narrow && styles.heroTitleNarrow]}>
          Record the call.{'\n'}Keep the word.
        </Text>
        <Text style={styles.heroBody}>
          Put the call on speakerphone, record with everyone's consent, and Avocado will find the commitments hiding inside.
        </Text>
        <View style={styles.heroRule}>
          <View style={styles.heroRuleLine} />
          <Text style={styles.heroRuleText}>Your conversation · Consent first</Text>
          <View style={styles.heroRuleLine} />
        </View>
        <View style={[styles.heroActions, narrow && styles.heroActionsNarrow]}>
          <Button
            label="Record call"
            icon="mic"
            variant="gold"
            style={narrow ? styles.heroButtonNarrow : undefined}
            onPress={() => navigation.push({ name: 'record' })}
          />
          <Button
            label="Import"
            icon="arrow-down-circle-outline"
            variant="dark"
            style={narrow ? styles.heroButtonNarrow : undefined}
            onPress={() => navigation.push({ name: 'capture' })}
          />
        </View>
      </LinearGradient>

      <View style={styles.quickGrid}>
        {quickActions.map((action) => (
          <Pressable
            key={action.mode}
            onPress={() => navigation.push({ name: 'capture', mode: action.mode })}
            accessibilityRole="button"
            style={({ pressed }) => [styles.quick, narrow && styles.quickNarrow, pressed && styles.quickPressed]}
          >
            <View style={styles.quickIcon}>
              <Ionicons name={action.icon} size={18} color={colors.deep} />
            </View>
            <View style={styles.quickText}>
              <Text style={styles.quickLabel}>{action.label}</Text>
              <Text style={styles.quickCaption} numberOfLines={2}>
                {action.caption}
              </Text>
            </View>
          </Pressable>
        ))}
      </View>

      {pendingTotal > 0 ? (
        <Banner
          tone="warning"
          title={`${pendingTotal} ${pendingTotal === 1 ? 'promise needs' : 'promises need'} a decision`}
          message="Approve what becomes a task, meeting, reminder or follow-up. Nothing is created until you say so."
          actionLabel="Review now"
          onAction={() => navigation.push({ name: 'review' })}
        />
      ) : null}

      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>Conversations</Text>
        <View style={styles.sectionCount}>
          <Text style={styles.sectionCountText}>{conversations.length}</Text>
        </View>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.filterRow}
      >
        {filters.map((item) => (
          <Chip
            key={item.key}
            label={item.label}
            selected={filter === item.key}
            onPress={() => setFilter(item.key)}
            muted={filter !== item.key}
          />
        ))}
      </ScrollView>

      {filtered.length === 0 ? (
        <EmptyState
          icon="sparkles-outline"
          title={conversations.length === 0 ? 'A clean little grove' : 'Nothing in this filter'}
          body={
            conversations.length === 0
              ? 'Record a call, upload audio, import a WhatsApp export, or paste a conversation. Avocado will pull out the promises for you to review.'
              : `No ${filter === 'all' ? '' : CONVERSATION_SOURCE_LABEL[filter].toLowerCase()} conversations yet. Try another filter or capture something new.`
          }
          action={
            <Button
              label="Capture a conversation"
              icon="add"
              size="sm"
              onPress={() => navigation.push({ name: 'capture' })}
            />
          }
        />
      ) : (
        <View style={styles.list}>
          {filtered.map((conversation) => (
            <ConversationCard
              key={conversation.id}
              conversation={conversation}
              pendingCount={pendingByConversation.get(conversation.id) ?? 0}
              onPress={() => navigation.push({ name: 'conversation', id: conversation.id })}
            />
          ))}
        </View>
      )}

      <View style={styles.footer}>
        <Ionicons name="lock-closed-outline" size={11} color={colors.faint} />
        <Text style={styles.footerNote}>
          Your plan stays on this phone. Transcription and AI requests use your selected providers; sync is optional.
        </Text>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  avatar: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: colors.sageSoft,
    borderWidth: 1,
    borderColor: colors.sageLine,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    ...text.heading,
    color: colors.deep,
    fontSize: 17,
  },
  hero: {
    borderRadius: radii.xl,
    padding: spacing.xl,
    marginBottom: spacing.md,
    overflow: 'hidden',
  },
  heroLeaf: {
    position: 'absolute',
    right: -58,
    bottom: -70,
    transform: [{ rotate: '-14deg' }],
  },
  heroTitle: {
    ...text.title,
    color: colors.cream,
    fontSize: 27,
    lineHeight: 32,
    paddingRight: 40,
  },
  heroTitleNarrow: {
    fontSize: 23.5,
    lineHeight: 28,
  },
  heroSeal: {
    position: 'absolute',
    top: spacing.xl,
    right: spacing.xl,
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: 'rgba(215, 160, 58, 0.42)',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(215, 160, 58, 0.08)',
  },
  heroBody: {
    ...text.small,
    color: 'rgba(231, 237, 221, 0.82)',
    lineHeight: 19.5,
    marginTop: spacing.sm,
    maxWidth: 300,
  },
  heroRule: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.lg,
  },
  heroRuleLine: {
    flex: 1,
    height: StyleSheet.hairlineWidth,
    backgroundColor: 'rgba(215, 160, 58, 0.28)',
  },
  heroRuleText: {
    ...text.micro,
    color: colors.sage,
    fontSize: 11,
    letterSpacing: 1.15,
    textTransform: 'uppercase',
  },
  heroActions: {
    flexDirection: 'row',
    gap: spacing.sm,
    flexWrap: 'wrap',
    marginTop: spacing.lg,
  },
  heroActionsNarrow: {
    flexDirection: 'column',
  },
  heroButtonNarrow: {
    width: '100%',
  },
  quickGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    marginBottom: spacing.xl,
  },
  quick: {
    flexBasis: '46%',
    flexGrow: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    minHeight: 76,
  },
  quickNarrow: {
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: spacing.sm,
    minHeight: 108,
    paddingVertical: spacing.lg,
  },
  quickPressed: {
    opacity: 0.8,
    transform: [{ scale: 0.985 }],
  },
  quickIcon: {
    width: 38,
    height: 38,
    borderRadius: 13,
    backgroundColor: colors.sageSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickText: {
    flex: 1,
    gap: 1,
  },
  quickLabel: {
    ...text.small,
    fontFamily: fonts.sansBold,
    color: colors.ink,
    fontSize: 13,
  },
  quickCaption: {
    ...text.micro,
    fontSize: 11,
    color: colors.muted,
    lineHeight: 14,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.xs,
    marginBottom: spacing.md,
  },
  sectionTitle: {
    ...text.serifTitle,
    fontSize: 20,
  },
  sectionCount: {
    minWidth: 24,
    height: 22,
    paddingHorizontal: 7,
    borderRadius: radii.pill,
    backgroundColor: colors.sageSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionCountText: {
    ...text.micro,
    fontFamily: fonts.sansBold,
    color: colors.deep,
    fontSize: 11,
  },
  filterRow: {
    gap: spacing.sm,
    paddingBottom: spacing.lg,
    paddingRight: spacing.xl,
  },
  list: {
    gap: spacing.md,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    marginTop: spacing.xl,
    paddingHorizontal: spacing.lg,
  },
  footerNote: {
    ...text.micro,
    fontSize: 12,
    color: colors.faint,
    lineHeight: 16,
    flexShrink: 1,
  },
});

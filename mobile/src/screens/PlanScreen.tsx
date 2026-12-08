import { useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { Screen } from '../components/Screen';
import { Card } from '../components/Card';
import { Chip } from '../components/Chip';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { useToast } from '../components/Toast';
import { useNavigation } from '../nav-context';
import { useStore } from '../store/useStore';
import { FollowUp, Meeting, Reminder, Task } from '../types';
import { shareMeetingIcs, shareMeetingsIcs } from '../lib/calendar';
import { activeScheduleLink } from '../lib/scheduleSync';
import {
  formatDateShort,
  formatTime,
  isOverdue,
  relativeDayLabel,
} from '../lib/dates';
import { colors, radii, spacing, fonts, text, shadowSoft } from '../theme';

type Segment = 'tasks' | 'meetings' | 'reminders' | 'followups';

const segmentMeta: Array<{ key: Segment; label: string; icon: keyof typeof Ionicons.glyphMap }> = [
  { key: 'tasks', label: 'Tasks', icon: 'checkbox-outline' },
  { key: 'meetings', label: 'Meetings', icon: 'calendar-outline' },
  { key: 'reminders', label: 'Reminders', icon: 'alarm-outline' },
  { key: 'followups', label: 'Follow-ups', icon: 'arrow-undo-outline' },
];

function sortByDate<T>(items: T[], getIso: (item: T) => string | null, isDone: (item: T) => boolean): T[] {
  return items.slice().sort((a, b) => {
    const doneDiff = Number(isDone(a)) - Number(isDone(b));
    if (doneDiff !== 0) return doneDiff;
    const aTime = getIso(a) ? new Date(getIso(a) as string).getTime() : Number.MAX_SAFE_INTEGER;
    const bTime = getIso(b) ? new Date(getIso(b) as string).getTime() : Number.MAX_SAFE_INTEGER;
    return aTime - bTime;
  });
}

export function PlanScreen() {
  const navigation = useNavigation();
  const toast = useToast();
  const tasks = useStore((state) => state.tasks);
  const meetings = useStore((state) => state.meetings);
  const reminders = useStore((state) => state.reminders);
  const followUps = useStore((state) => state.followUps);
  const contacts = useStore((state) => state.contacts);
  const conversations = useStore((state) => state.conversations);
  const suggestions = useStore((state) => state.suggestions);
  const toggleTask = useStore((state) => state.toggleTask);
  const deleteTask = useStore((state) => state.deleteTask);
  const setMeetingStatus = useStore((state) => state.setMeetingStatus);
  const deleteMeeting = useStore((state) => state.deleteMeeting);
  const toggleReminder = useStore((state) => state.toggleReminder);
  const deleteReminder = useStore((state) => state.deleteReminder);
  const toggleFollowUp = useStore((state) => state.toggleFollowUp);
  const deleteFollowUp = useStore((state) => state.deleteFollowUp);
  const scheduleLink = useStore(activeScheduleLink);
  const callSchedule = useStore((state) => state.callSchedule);

  const [segment, setSegment] = useState<Segment>('tasks');

  const pendingReview = suggestions.filter((suggestion) => suggestion.status === 'pending').length;
  const openTasks = tasks.filter((task) => !task.done).length;
  const upcomingMeetings = meetings.filter(
    (meeting) => meeting.status === 'scheduled' && new Date(meeting.ends_at).getTime() >= Date.now(),
  ).length;
  const overdue = [...tasks, ...reminders, ...followUps].filter((item) => !item.done && isOverdue(item.due_at)).length;

  const sortedTasks = useMemo(() => sortByDate(tasks, (task) => task.due_at, (task) => task.done), [tasks]);
  const sortedMeetings = useMemo(
    () =>
      meetings.slice().sort((a, b) => {
        const doneDiff = Number(a.status === 'done') - Number(b.status === 'done');
        return doneDiff || new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime();
      }),
    [meetings],
  );
  const sortedReminders = useMemo(
    () => sortByDate(reminders, (reminder) => reminder.due_at, (reminder) => reminder.done),
    [reminders],
  );
  const sortedFollowUps = useMemo(
    () => sortByDate(followUps, (followUp) => followUp.due_at, (followUp) => followUp.done),
    [followUps],
  );

  const contactName = (id: string | null): string | null =>
    id ? contacts.find((contact) => contact.id === id)?.name ?? null : null;
  const sourceTitle = (id: string | null): string | null =>
    id ? conversations.find((conversation) => conversation.id === id)?.title ?? null : null;

  function confirmDelete(label: string, onConfirm: () => void) {
    Alert.alert(`Delete ${label}?`, 'This removes it from your plan. The source conversation is untouched.', [
      { text: 'Keep', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: onConfirm },
    ]);
  }

  function reportCalendarResult(mode: 'shared' | 'saved' | 'clipboard', singular: boolean) {
    const item = singular ? 'event' : 'calendar';
    toast.show(
      mode === 'clipboard'
        ? `Calendar ${item} copied. Paste it into your calendar app.`
        : mode === 'saved'
          ? `Calendar file saved. Open it to add the ${singular ? 'meeting' : 'meetings'}.`
          : `Choose your calendar app to add the ${singular ? 'meeting' : 'meetings'}.`,
      mode === 'shared' ? 'info' : 'success',
    );
  }

  async function addToCalendar(meeting: Meeting) {
    try {
      const result = await shareMeetingIcs(meeting);
      reportCalendarResult(result.mode, true);
    } catch (caught) {
      toast.show(caught instanceof Error ? caught.message : 'Could not create the calendar event.', 'error');
    }
  }

  async function addAllToCalendar() {
    const upcoming = sortedMeetings.filter(
      (meeting) => meeting.status === 'scheduled' && new Date(meeting.ends_at).getTime() >= Date.now(),
    );
    if (upcoming.length === 0) {
      toast.show('There are no upcoming meetings to add.', 'info');
      return;
    }
    try {
      const result = await shareMeetingsIcs(upcoming, 'avocado-upcoming-meetings');
      reportCalendarResult(result.mode, false);
    } catch (caught) {
      toast.show(caught instanceof Error ? caught.message : 'Could not create the calendar file.', 'error');
    }
  }

  const counts: Record<Segment, number> = {
    tasks: tasks.filter((task) => !task.done).length,
    meetings: upcomingMeetings,
    reminders: reminders.filter((reminder) => !reminder.done).length,
    followups: followUps.filter((followUp) => !followUp.done).length,
  };

  return (
    <Screen
      title="Plan"
      subtitle="Everything you approved, in one calm place."
      right={
        pendingReview > 0 ? (
          <Button
            label={`${pendingReview} review`}
            icon="hourglass-outline"
            size="sm"
            variant="gold"
            onPress={() => navigation.push({ name: 'review' })}
          />
        ) : undefined
      }
    >
      {scheduleLink && scheduleLink === callSchedule?.link && callSchedule.items.length > 0 ? (
        <Card style={styles.callSchedule}>
          <Text style={styles.callHeading}>Added by phone calls</Text>
          {callSchedule.items.map((item) => (
            <View key={item.id} style={styles.callEntry}>
              <Text style={styles.callTitle}>{item.title}</Text>
              <Text style={styles.callDetail}>
                {[
                  item.kind.replace('_', ' '),
                  item.start && formatDateShort(item.start) + ' at ' + formatTime(item.start),
                  item.end && 'to ' + formatDateShort(item.end) + ' at ' + formatTime(item.end),
                ].filter(Boolean).join(' · ')}
              </Text>
              {item.detail ? <Text style={styles.callDetail}>{item.detail}</Text> : null}
            </View>
          ))}
        </Card>
      ) : null}
      <View style={styles.statsRow}>
        <Stat label="Open tasks" value={openTasks} tone="sage" />
        <View style={styles.statDivider} />
        <Stat label="Meetings" value={upcomingMeetings} tone="gold" />
        <View style={styles.statDivider} />
        <Stat label="Overdue" value={overdue} tone={overdue > 0 ? 'clay' : 'neutral'} />
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.segments}>
        {segmentMeta.map((item) => (
          <Chip
            key={item.key}
            label={`${item.label}${counts[item.key] > 0 ? ` · ${counts[item.key]}` : ''}`}
            icon={item.icon}
            selected={segment === item.key}
            onPress={() => setSegment(item.key)}
            size="md"
            muted={segment !== item.key}
          />
        ))}
      </ScrollView>

      {segment === 'tasks' ? (
        sortedTasks.length === 0 ? (
          <EmptyState
            icon="checkbox-outline"
            title="No tasks yet"
            body="Approve a promise from a conversation and it lands here, with a date if one was agreed."
            action={<Button label="Capture a conversation" icon="add" size="sm" onPress={() => navigation.push({ name: 'capture' })} />}
          />
        ) : (
          <View style={styles.list}>
            {sortedTasks.map((task) => (
              <TaskRow
                key={task.id}
                task={task}
                contact={contactName(task.contact_id)}
                source={sourceTitle(task.conversation_id)}
                onToggle={() => toggleTask(task.id)}
                onDelete={() => confirmDelete('task', () => deleteTask(task.id))}
                onOpenSource={
                  task.conversation_id
                    ? () => navigation.push({ name: 'conversation', id: task.conversation_id as string })
                    : undefined
                }
              />
            ))}
          </View>
        )
      ) : null}

      {segment === 'meetings' ? (
        sortedMeetings.length === 0 ? (
          <EmptyState
            icon="calendar-outline"
            title="No meetings yet"
            body="When a call settles a time to talk again, approve the meeting and it appears here. Overlaps are flagged at approval."
          />
        ) : (
          <View style={styles.list}>
            <Button
              label="Add upcoming to calendar"
              icon="calendar-outline"
              variant="secondary"
              size="sm"
              fullWidth
              onPress={() => void addAllToCalendar()}
            />
            {sortedMeetings.map((meeting) => (
              <MeetingRow
                key={meeting.id}
                meeting={meeting}
                source={sourceTitle(meeting.conversation_id)}
                onToggle={() => setMeetingStatus(meeting.id, meeting.status === 'done' ? 'scheduled' : 'done')}
                onDelete={() => confirmDelete('meeting', () => deleteMeeting(meeting.id))}
                onAddCalendar={() => void addToCalendar(meeting)}
                onOpenSource={
                  meeting.conversation_id
                    ? () => navigation.push({ name: 'conversation', id: meeting.conversation_id as string })
                    : undefined
                }
              />
            ))}
          </View>
        )
      ) : null}

      {segment === 'reminders' ? (
        sortedReminders.length === 0 ? (
          <EmptyState
            icon="alarm-outline"
            title="No reminders yet"
            body="Approve a reminder and Avocado schedules a local notification at the due time. Nothing leaves the phone."
          />
        ) : (
          <View style={styles.list}>
            {sortedReminders.map((reminder) => (
              <ReminderRow
                key={reminder.id}
                reminder={reminder}
                source={sourceTitle(reminder.conversation_id)}
                onToggle={() => toggleReminder(reminder.id)}
                onDelete={() => confirmDelete('reminder', () => deleteReminder(reminder.id))}
              />
            ))}
          </View>
        )
      ) : null}

      {segment === 'followups' ? (
        sortedFollowUps.length === 0 ? (
          <EmptyState
            icon="arrow-undo-outline"
            title="No follow-ups yet"
            body="Promises owed to a person show up here, linked to their contact card and last conversation."
          />
        ) : (
          <View style={styles.list}>
            {sortedFollowUps.map((followUp) => (
              <FollowUpRow
                key={followUp.id}
                followUp={followUp}
                contact={contactName(followUp.contact_id)}
                source={sourceTitle(followUp.conversation_id)}
                onToggle={() => toggleFollowUp(followUp.id)}
                onDelete={() => confirmDelete('follow-up', () => deleteFollowUp(followUp.id))}
              />
            ))}
          </View>
        )
      ) : null}

      <Text style={styles.footerNote}>
        Completed items stay here as a quiet record. Deleting is always explicit.
      </Text>
    </Screen>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: 'sage' | 'gold' | 'clay' | 'neutral';
}) {
  const dot = {
    sage: colors.deep,
    gold: colors.gold,
    clay: colors.clay,
    neutral: colors.faint,
  }[tone];
  return (
    <View style={styles.stat}>
      <Text style={styles.statValue}>{value}</Text>
      <View style={styles.statLabelRow}>
        <View style={[styles.statDot, { backgroundColor: dot }]} />
        <Text style={styles.statLabel} numberOfLines={1}>{label}</Text>
      </View>
    </View>
  );
}

function CheckCircle({ done, onPress }: { done: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} hitSlop={8} accessibilityRole="checkbox" accessibilityState={{ checked: done }}>
      <View style={[styles.check, done && styles.checkDone]}>
        {done ? <Ionicons name="checkmark" size={14} color={colors.cream} /> : null}
      </View>
    </Pressable>
  );
}

function MetaLine({
  icon,
  label,
  overdue,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  overdue?: boolean;
  onPress?: () => void;
}) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={styles.meta} hitSlop={4}>
      <Ionicons name={icon} size={12} color={overdue ? colors.clay : colors.faint} />
      <Text style={[styles.metaText, overdue && styles.metaOverdue]} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

function RowActions({ onDelete, done, toggleLabel }: { onDelete: () => void; done: boolean; toggleLabel: string }) {
  return (
    <View style={styles.rowActions}>
      <Text style={[styles.rowStatus, done && styles.rowStatusDone]}>{done ? 'Done' : toggleLabel}</Text>
      <Pressable onPress={onDelete} hitSlop={8} accessibilityLabel="Delete item" style={styles.trash}>
        <Ionicons name="trash-outline" size={15} color={colors.faint} />
      </Pressable>
    </View>
  );
}

function TaskRow({
  task,
  contact,
  source,
  onToggle,
  onDelete,
  onOpenSource,
}: {
  task: Task;
  contact: string | null;
  source: string | null;
  onToggle: () => void;
  onDelete: () => void;
  onOpenSource?: () => void;
}) {
  const overdue = !task.done && isOverdue(task.due_at);
  return (
    <Card style={styles.rowCard}>
      <View style={styles.rowTop}>
        <CheckCircle done={task.done} onPress={onToggle} />
        <View style={styles.rowBody}>
          <Text style={[styles.rowTitle, task.done && styles.doneText]}>{task.title}</Text>
          {task.detail ? <Text style={styles.rowDetail} numberOfLines={2}>{task.detail}</Text> : null}
        </View>
        <RowActions onDelete={onDelete} done={task.done} toggleLabel="Open" />
      </View>
      <View style={styles.metaRow}>
        {task.due_at ? (
          <MetaLine icon="calendar-clear-outline" label={relativeDayLabel(task.due_at)} overdue={overdue} />
        ) : (
          <MetaLine icon="leaf-outline" label="No date" />
        )}
        {contact ? <MetaLine icon="person-outline" label={contact} /> : null}
        {source ? (
          <MetaLine icon="chatbubble-outline" label={source} onPress={onOpenSource} />
        ) : null}
      </View>
    </Card>
  );
}

function MeetingRow({
  meeting,
  source,
  onToggle,
  onDelete,
  onAddCalendar,
  onOpenSource,
}: {
  meeting: Meeting;
  source: string | null;
  onToggle: () => void;
  onDelete: () => void;
  onAddCalendar: () => void;
  onOpenSource?: () => void;
}) {
  const done = meeting.status === 'done';
  const date = new Date(meeting.starts_at);
  return (
    <Card style={styles.rowCard}>
      <View style={styles.rowTop}>
        <View style={[styles.dateBlock, done && styles.dateBlockDone]}>
          <Text style={styles.dateDay}>{date.getDate()}</Text>
          <Text style={styles.dateMonth}>{date.toLocaleDateString('en-US', { month: 'short' })}</Text>
        </View>
        <View style={styles.rowBody}>
          <Text style={[styles.rowTitle, done && styles.doneText]}>{meeting.title}</Text>
          <Text style={styles.rowMeta}>
            {relativeDayLabel(meeting.starts_at)} · {formatTime(meeting.starts_at)}–{formatTime(meeting.ends_at)}
          </Text>
          {meeting.participants.length > 0 ? (
            <Text style={styles.rowDetail} numberOfLines={1}>{meeting.participants.join(', ')}</Text>
          ) : null}
        </View>
        <RowActions onDelete={onDelete} done={done} toggleLabel="Upcoming" />
      </View>
      <View style={styles.metaRow}>
        <Pressable onPress={onToggle} style={styles.toggleLine} hitSlop={6}>
          <Ionicons name={done ? 'refresh-outline' : 'checkmark-circle-outline'} size={13} color={colors.deep} />
          <Text style={styles.toggleText}>{done ? 'Reopen meeting' : 'Mark as held'}</Text>
        </Pressable>
        <MetaLine icon="calendar-outline" label="Add to calendar" onPress={onAddCalendar} />
        {source ? <MetaLine icon="chatbubble-outline" label={source} onPress={onOpenSource} /> : null}
      </View>
    </Card>
  );
}

function ReminderRow({
  reminder,
  source,
  onToggle,
  onDelete,
}: {
  reminder: Reminder;
  source: string | null;
  onToggle: () => void;
  onDelete: () => void;
}) {
  const overdue = !reminder.done && isOverdue(reminder.due_at);
  return (
    <Card style={styles.rowCard}>
      <View style={styles.rowTop}>
        <CheckCircle done={reminder.done} onPress={onToggle} />
        <View style={styles.rowBody}>
          <Text style={[styles.rowTitle, reminder.done && styles.doneText]}>{reminder.title}</Text>
          {reminder.detail ? <Text style={styles.rowDetail} numberOfLines={2}>{reminder.detail}</Text> : null}
        </View>
        <RowActions onDelete={onDelete} done={reminder.done} toggleLabel="Pending" />
      </View>
      <View style={styles.metaRow}>
        <MetaLine icon="alarm-outline" label={`${relativeDayLabel(reminder.due_at)} · ${formatTime(reminder.due_at)}`} overdue={overdue} />
        <MetaLine
          icon={reminder.notification_id ? 'notifications-outline' : 'notifications-off-outline'}
          label={reminder.notification_id ? 'Notification set' : 'No notification scheduled'}
        />
        {source ? <MetaLine icon="chatbubble-outline" label={source} /> : null}
      </View>
    </Card>
  );
}

function FollowUpRow({
  followUp,
  contact,
  source,
  onToggle,
  onDelete,
}: {
  followUp: FollowUp;
  contact: string | null;
  source: string | null;
  onToggle: () => void;
  onDelete: () => void;
}) {
  const overdue = !followUp.done && isOverdue(followUp.due_at);
  return (
    <Card style={styles.rowCard}>
      <View style={styles.rowTop}>
        <CheckCircle done={followUp.done} onPress={onToggle} />
        <View style={styles.rowBody}>
          <Text style={[styles.rowTitle, followUp.done && styles.doneText]}>{followUp.title}</Text>
          {followUp.detail ? <Text style={styles.rowDetail} numberOfLines={2}>{followUp.detail}</Text> : null}
        </View>
        <RowActions onDelete={onDelete} done={followUp.done} toggleLabel="Pending" />
      </View>
      <View style={styles.metaRow}>
        <MetaLine icon="calendar-clear-outline" label={`${relativeDayLabel(followUp.due_at)} · ${formatTime(followUp.due_at)}`} overdue={overdue} />
        {contact ? <MetaLine icon="person-outline" label={contact} /> : null}
        {source ? <MetaLine icon="chatbubble-outline" label={source} /> : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  callSchedule: { marginBottom: spacing.md, gap: spacing.sm },
  callHeading: { ...text.body, fontFamily: fonts.sansBold, color: colors.deep },
  callEntry: { gap: spacing.xs },
  callTitle: { ...text.small, fontFamily: fonts.sansBold, color: colors.ink },
  callDetail: { ...text.tiny, color: colors.muted },
  statsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: spacing.md,
    marginBottom: spacing.md,
    ...shadowSoft,
  },
  stat: { flex: 1, alignItems: 'center', paddingHorizontal: spacing.xs },
  statDivider: {
    width: StyleSheet.hairlineWidth,
    height: 34,
    backgroundColor: colors.borderStrong,
    opacity: 0.6,
  },
  statValue: { fontFamily: fonts.serifLight, fontSize: 25, lineHeight: 31, color: colors.deep },
  statLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 1 },
  statDot: { width: 5, height: 5, borderRadius: 3 },
  statLabel: { ...text.micro, fontSize: 11, fontFamily: fonts.sansSemi, color: colors.muted, letterSpacing: 0.2 },
  segments: { gap: spacing.sm, paddingBottom: spacing.md, paddingRight: spacing.xl },
  list: { gap: spacing.md },
  rowCard: { gap: spacing.sm, padding: spacing.md + 2 },
  rowTop: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  rowBody: { flex: 1, gap: 2 },
  rowTitle: { ...text.small, fontSize: 14.5, fontFamily: fonts.sansBold, color: colors.ink, lineHeight: 20 },
  doneText: { color: colors.faint, textDecorationLine: 'line-through' },
  rowDetail: { ...text.tiny, color: colors.muted, lineHeight: 16 },
  rowMeta: { ...text.micro, fontSize: 11, color: colors.muted, marginTop: 1 },
  check: {
    width: 23,
    height: 23,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  checkDone: { backgroundColor: colors.sage, borderColor: colors.sage },
  rowActions: { alignItems: 'flex-end', gap: 6 },
  rowStatus: { ...text.micro, fontSize: 8.5, fontFamily: fonts.sansBold, color: colors.faint, textTransform: 'uppercase', letterSpacing: 0.5 },
  rowStatusDone: { color: colors.success },
  trash: { padding: 2 },
  metaRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, marginLeft: 31, alignItems: 'center' },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: '90%' },
  metaText: { ...text.micro, fontSize: 11, color: colors.faint, fontFamily: fonts.sansSemi },
  metaOverdue: { color: colors.clay },
  dateBlock: {
    width: 44,
    height: 48,
    borderRadius: radii.sm,
    backgroundColor: colors.goldSoft,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#E9D3A2',
  },
  dateBlockDone: { opacity: 0.5 },
  dateDay: { ...text.heading, fontSize: 18, lineHeight: 20, color: '#6E5214' },
  dateMonth: { ...text.micro, fontSize: 11, fontFamily: fonts.sansBold, color: '#6E5214', textTransform: 'uppercase' },
  toggleLine: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  toggleText: { ...text.micro, fontSize: 11, fontFamily: fonts.sansBold, color: colors.deep },
  footerNote: { ...text.micro, fontSize: 11, color: colors.faint, textAlign: 'center', marginTop: spacing.xl },
});

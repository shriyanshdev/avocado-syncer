import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import { Reminder } from '../types';

export const REMINDER_CHANNEL = 'reminders';

let handlerConfigured = false;

export function configureNotificationHandler(): void {
  if (handlerConfigured) return;
  handlerConfigured = true;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
}

async function ensureChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    await Notifications.setNotificationChannelAsync(REMINDER_CHANNEL, {
      name: 'Reminders',
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 220, 120, 220],
      lightColor: '#D9A441',
      sound: 'default',
    });
  } catch {
    // Channel may already exist.
  }
}

export async function notificationPermission(grantedOnly = true): Promise<boolean> {
  try {
    await ensureChannel();
    const current = await Notifications.getPermissionsAsync();
    if (current.granted) return true;
    if (grantedOnly || current.status === 'denied') return false;
    const next = await Notifications.requestPermissionsAsync();
    return next.granted;
  } catch {
    return false;
  }
}

export async function requestNotificationPermission(): Promise<boolean> {
  try {
    await ensureChannel();
    const current = await Notifications.getPermissionsAsync();
    if (current.granted) return true;
    const next = await Notifications.requestPermissionsAsync();
    return next.granted;
  } catch {
    return false;
  }
}

function triggerFor(date: Date): Notifications.DateTriggerInput {
  return {
    type: Notifications.SchedulableTriggerInputTypes.DATE,
    date,
    channelId: REMINDER_CHANNEL,
  };
}

/** Schedules a local notification; returns null when the due date is past or permission is absent. */
export async function scheduleReminderNotification(reminder: Reminder): Promise<string | null> {
  if (!reminder.due_at) return null;
  const date = new Date(reminder.due_at);
  if (Number.isNaN(date.getTime()) || date.getTime() <= Date.now() + 2000) return null;
  const allowed = await notificationPermission();
  if (!allowed) return null;
  try {
    return await Notifications.scheduleNotificationAsync({
      content: {
        title: reminder.title,
        body: reminder.detail || 'A promise you asked Avocado to remind you about.',
        data: { reminderId: reminder.id },
        sound: 'default',
      },
      trigger: triggerFor(date),
    });
  } catch {
    return null;
  }
}

export async function cancelReminderNotification(notificationId: string | null | undefined): Promise<void> {
  if (!notificationId) return;
  try {
    await Notifications.cancelScheduledNotificationAsync(notificationId);
  } catch {
    // Already delivered or cancelled.
  }
}

export async function cancelAllReminderNotifications(): Promise<void> {
  try {
    await Notifications.cancelAllScheduledNotificationsAsync();
  } catch {
    // Nothing scheduled.
  }
}

export async function pendingReminderCount(): Promise<number> {
  try {
    return (await Notifications.getAllScheduledNotificationsAsync()).length;
  } catch {
    return 0;
  }
}

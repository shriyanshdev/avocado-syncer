import * as Clipboard from 'expo-clipboard';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';

import { Meeting } from '../types';
import { icsDate, meetingIcs, meetingsIcs, safeFileName } from './ics';

export interface CalendarShareResult {
  mode: 'shared' | 'saved' | 'clipboard';
  fileName: string;
  uri?: string;
}

async function shareIcs(ics: string, fileName: string, dialogTitle: string): Promise<CalendarShareResult> {
  const directory = FileSystem.documentDirectory;
  if (!directory) {
    await Clipboard.setStringAsync(ics);
    return { mode: 'clipboard', fileName };
  }
  const uri = `${directory}${fileName}`;
  await FileSystem.writeAsStringAsync(uri, ics, { encoding: FileSystem.EncodingType.UTF8 });
  try {
    const available = await Sharing.isAvailableAsync();
    if (available) {
      await Sharing.shareAsync(uri, {
        mimeType: 'text/calendar',
        dialogTitle,
        UTI: 'public.calendar-event',
      });
      return { mode: 'shared', fileName, uri };
    }
  } catch {
    return { mode: 'saved', fileName, uri };
  }
  await Clipboard.setStringAsync(ics);
  return { mode: 'clipboard', fileName, uri };
}

/** Shares a single event. The OS calendar app is the write-back target. */
export async function shareMeetingIcs(meeting: Meeting): Promise<CalendarShareResult> {
  const fileName = `${safeFileName(meeting.title)}-${icsDate(meeting.starts_at).slice(0, 15)}.ics`;
  return shareIcs(meetingIcs(meeting), fileName, 'Add meeting to calendar');
}

/** Shares all future meetings in one calendar file. */
export async function shareMeetingsIcs(meetings: Meeting[], name = 'avocado-meetings'): Promise<CalendarShareResult> {
  const file = meetingsIcs(meetings, name);
  return shareIcs(file.content, file.fileName, 'Add meetings to calendar');
}

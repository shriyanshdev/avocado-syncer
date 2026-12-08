import * as Clipboard from 'expo-clipboard';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';

import { SnapshotPayload } from './snapshot';

export interface ExportResult {
  mode: 'shared' | 'saved' | 'clipboard';
  uri?: string;
  fileName: string;
}

export function snapshotFileName(date: Date = new Date()): string {
  const stamp = date.toISOString().replace(/[:.]/g, '-').slice(0, 19);
  return `avocado-snapshot-${stamp}.json`;
}

/**
 * Writes the JSON snapshot to the app's document directory and opens the
 * system share sheet. Falls back to the clipboard on platforms without sharing.
 * The payload comes from buildSnapshotPayload, which already strips secrets.
 */
export async function exportSnapshot(payload: SnapshotPayload): Promise<ExportResult> {
  const json = JSON.stringify(payload, null, 2);
  const fileName = snapshotFileName(new Date(payload.exported_at));
  const directory = FileSystem.documentDirectory;
  if (!directory) {
    await Clipboard.setStringAsync(json);
    return { mode: 'clipboard', fileName };
  }
  const uri = `${directory}${fileName}`;
  await FileSystem.writeAsStringAsync(uri, json, { encoding: FileSystem.EncodingType.UTF8 });
  try {
    const available = await Sharing.isAvailableAsync();
    if (available) {
      await Sharing.shareAsync(uri, {
        mimeType: 'application/json',
        dialogTitle: 'Share Avocado snapshot',
        UTI: 'public.json',
      });
      return { mode: 'shared', uri, fileName };
    }
  } catch {
    // Sharing can be cancelled; the file still exists.
    return { mode: 'saved', uri, fileName };
  }
  await Clipboard.setStringAsync(json);
  return { mode: 'clipboard', uri, fileName };
}

export async function copySnapshot(payload: SnapshotPayload): Promise<void> {
  await Clipboard.setStringAsync(JSON.stringify(payload, null, 2));
}

export async function fileSize(uri: string): Promise<number> {
  try {
    const info = await FileSystem.getInfoAsync(uri);
    const size = (info as { size?: number }).size;
    return info.exists && typeof size === 'number' ? size : 0;
  } catch {
    return 0;
  }
}

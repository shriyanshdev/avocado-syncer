import * as FileSystem from 'expo-file-system/legacy';

import { isAudioFileName } from './callRecordings';

export interface CallFolder {
  uri: string;
  name: string;
}

export interface CallRecordingFile {
  uri: string;
  name: string;
  importKey: string;
}

function decodePart(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function fileNameFromUri(uri: string): string {
  const part = uri.split('/').pop() ?? uri;
  const decoded = decodePart(part);
  return decoded.split('/').pop() ?? decoded;
}

function folderNameFromUri(uri: string): string {
  const decoded = decodePart(uri.split('/').pop() ?? uri);
  const pieces = decoded.split('/');
  const last = pieces[pieces.length - 1] ?? decoded;
  return last.split(':').pop() || 'Selected folder';
}

/** Asks Android for a persistable folder grant via the system picker. */
export async function pickCallFolder(): Promise<CallFolder | null> {
  const permission = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
  if (!permission.granted) return null;
  return {
    uri: permission.directoryUri,
    name: folderNameFromUri(permission.directoryUri),
  };
}

/**
 * Lists audio files in a SAF folder. SAF is required on modern Android: a
 * normal path cannot be read by another app, even with storage permission.
 */
async function readChildren(folderUri: string): Promise<string[]> {
  return FileSystem.StorageAccessFramework.readDirectoryAsync(folderUri);
}

/** Folders usually have no extension; audio files are filtered later. */
function mightBeFolder(name: string): boolean {
  return !name.includes('.') || /(^|\/)\.+$/.test(name);
}

/**
 * Lists audio files in a SAF folder. SAF is required on modern Android: a
 * normal path cannot be read by another app, even with storage permission.
 * With `recursive`, child folders are tried on a best-effort basis because
 * Android does not expose a portable "is directory" flag for SAF children.
 */
export async function listCallRecordings(
  folderUri: string,
  options: { recursive?: boolean } = {},
): Promise<CallRecordingFile[]> {
  if (!folderUri) return [];
  let children: string[];
  try {
    children = await readChildren(folderUri);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Android could not open that folder. Choose it again in Settings.${detail ? ` (${detail})` : ''}`,
    );
  }

  const seenUris = new Set<string>();
  let foldersTried = 1;
  const maxFolders = 60;
  const maxDepth = 3;

  async function collect(uris: string[], depth: number): Promise<CallRecordingFile[]> {
    const files: CallRecordingFile[] = [];
    for (const uri of uris) {
      if (seenUris.has(uri)) continue;
      seenUris.add(uri);
      const name = fileNameFromUri(uri);
      if (isAudioFileName(name) && !/^\./.test(name)) {
        files.push({ uri, name, importKey: uri });
        continue;
      }
      if (!options.recursive || depth >= maxDepth || foldersTried >= maxFolders) continue;
      if (!mightBeFolder(name)) continue;
      foldersTried += 1;
      try {
        files.push(...(await collect(await readChildren(uri), depth + 1)));
      } catch {
        // Many SAF children are files disguised as document URIs; skip them.
      }
    }
    return files;
  }

  return (await collect(children, 0)).sort((a, b) => a.name.localeCompare(b.name));
}

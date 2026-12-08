export type DiffKind = 'added' | 'removed' | 'changed';

export interface SnapshotChange {
  kind: DiffKind;
  path: string;
  before: unknown;
  after: unknown;
}

const MAX_CHANGES = 400;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function display(value: unknown): unknown {
  if (value === undefined) return null;
  if (typeof value === 'string' && value.length > 500) return `${value.slice(0, 500)}…`;
  return value;
}

function walk(before: unknown, after: unknown, path: string, changes: SnapshotChange[], depth: number): void {
  if (changes.length >= MAX_CHANGES || depth > 20) return;
  if (before === after) return;

  if (isPlainObject(before) && isPlainObject(after)) {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    for (const key of keys) {
      const nextPath = path ? `${path}.${key}` : key;
      if (!(key in before)) {
        changes.push({ kind: 'added', path: nextPath, before: null, after: display(after[key]) });
      } else if (!(key in after)) {
        changes.push({ kind: 'removed', path: nextPath, before: display(before[key]), after: null });
      } else {
        walk(before[key], after[key], nextPath, changes, depth + 1);
      }
    }
    return;
  }

  if (Array.isArray(before) && Array.isArray(after)) {
    const length = Math.max(before.length, after.length);
    for (let index = 0; index < length; index += 1) {
      const nextPath = `${path}[${index}]`;
      if (index >= before.length) {
        changes.push({ kind: 'added', path: nextPath, before: null, after: display(after[index]) });
      } else if (index >= after.length) {
        changes.push({
          kind: 'removed',
          path: nextPath,
          before: display(before[index]),
          after: null
        });
      } else {
        walk(before[index], after[index], nextPath, changes, depth + 1);
      }
    }
    return;
  }

  if (before !== undefined && after === undefined) {
    changes.push({ kind: 'removed', path, before: display(before), after: null });
    return;
  }
  if (before === undefined && after !== undefined) {
    changes.push({ kind: 'added', path, before: null, after: display(after) });
    return;
  }
  changes.push({ kind: 'changed', path, before: display(before), after: display(after) });
}

/** Structural snapshot diff across nested objects and arrays. */
export function diffSnapshots(before: unknown, after: unknown): SnapshotChange[] {
  const changes: SnapshotChange[] = [];
  walk(before, after, '', changes, 0);
  return changes;
}

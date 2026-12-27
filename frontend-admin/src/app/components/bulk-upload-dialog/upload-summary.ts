function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/** Describe what happened to each file of an upload, for example in a snack bar. */
export function uploadSummary(result: {
  added: number;
  /** Names of files that are already in the library */
  duplicates: string[];
  failed: { filename: string; error: string }[];
}): string {
  const { added, duplicates, failed } = result;
  const parts: string[] = [];
  if (added > 0) parts.push(`${plural(added, 'photo')} added.`);
  if (duplicates.length > 0) {
    parts.push(
      `${plural(duplicates.length, 'duplicate')} skipped, already in the library: ${duplicates.join(', ')}.`
    );
  }
  if (failed.length > 0) {
    const details = failed.map((f) => `${f.filename} (${f.error})`).join(', ');
    parts.push(`${plural(failed.length, 'photo')} failed: ${details}`);
  }
  return parts.join(' ');
}

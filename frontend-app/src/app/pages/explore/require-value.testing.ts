export function requireValue<T>(value: T | null | undefined, description: string): T {
  if (value == null) throw new Error('Missing ' + description);
  return value;
}

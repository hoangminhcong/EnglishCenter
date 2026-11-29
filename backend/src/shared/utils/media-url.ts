export function isPermanentMediaUrl(value: string) {
  if (!value || /[\\\s\p{Cc}]/u.test(value)) return false;
  if (value.startsWith('/')) return value.length > 1 && !value.startsWith('//');
  if (!/^https?:\/\/[^/]/i.test(value) || !URL.canParse(value)) return false;
  const parsed = new URL(value);
  return Boolean(parsed.hostname) && !parsed.username && !parsed.password;
}

export function weekdays(label: string): number[] {
  const tokens = label.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
    .replace(/chu\s*nhat|\bcn\b/g, '8').replace(/(?:thu|t)\s*(?=[2-7])/g, '')
    .trim().split(/[\s,/;&–—-]+/);
  if (!tokens.every(day => /^[2-8]$/.test(day))) return [];
  return [...new Set(tokens.map(day => (Number(day) - 1) % 7))].sort();
}

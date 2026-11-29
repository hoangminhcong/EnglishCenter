import { weekdays } from '../../shared/utils/weekdays.ts';
import type { Schedule } from './class-schedules.repository.ts';
export { schedules } from './class-schedules.repository.ts';

function occursOn(s: Schedule, day: string) {
  return day >= s.start && (!s.end || day <= s.end) && weekdays(s.days).includes(new Date(day + 'T00:00:00Z').getUTCDay());
}
export function overlaps(a: Schedule, b: Schedule): boolean {
  const intersects = (as: string, ae: string, bs: string, be: string) => as < be && bs < ae;
  if (a.sessions.length) {
    return a.sessions.some(x => x.status !== 'CANCELLED' && (b.sessions.length
      ? b.sessions.some(y => y.status !== 'CANCELLED' && x.day === y.day && intersects(x.start, x.end, y.start, y.end))
      : occursOn(b, x.day) && intersects(x.start, x.end, b.start_time, b.end_time)));
  }
  if (b.sessions.length) return overlaps(b, a);
  if (!intersects(a.start_time, a.end_time, b.start_time, b.end_time)) return false;
  const start = a.start > b.start ? a.start : b.start;
  const end = [a.end, b.end].filter((d): d is string => !!d).sort()[0];
  const first = Date.parse(start + 'T00:00:00Z');
  const days = weekdays(b.days);
  const dow = new Date(first).getUTCDay();
  return weekdays(a.days).some(d => days.includes(d) && (!end || first + ((d - dow + 7) % 7) * 86400000 <= Date.parse(end + 'T00:00:00Z')));
}

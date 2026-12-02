import { formatTimeHHMM12h } from '../format';
import type { AvailabilityRule, AvailabilitySchedule } from '../types';

interface DailyHours {
  day: number;
  opens: string;
  closes: string;
}

export interface WeeklyHours {
  days: number[];
  startTimes: string[];
  firstStart: string;
  lastStart: string;
  dailyHours: DailyHours[];
}

const DAY_SHORT: readonly string[] = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const DAY_LONG: readonly string[] = [
  'domingo',
  'lunes',
  'martes',
  'miércoles',
  'jueves',
  'viernes',
  'sábado',
];
const WEEK_ORDER: readonly number[] = [1, 2, 3, 4, 5, 6, 0];

function toMinutes(hhmm: string): number {
  const match = /^(\d{1,2}):(\d{2})/.exec(hhmm.trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : Number.NaN;
}

function normalizeHHMM(hhmm: string): string {
  const minutes = toMinutes(hhmm);
  if (!Number.isFinite(minutes)) return hhmm.trim();
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

function byClock(a: string, b: string): number {
  return toMinutes(a) - toMinutes(b);
}

function byWeekOrder(a: number, b: number): number {
  return WEEK_ORDER.indexOf(a) - WEEK_ORDER.indexOf(b);
}

function widenDay(
  bounds: Map<number, DailyHours>,
  day: number,
  opens: string,
  closes: string,
): void {
  const current = bounds.get(day);
  bounds.set(day, {
    day,
    opens: current && byClock(current.opens, opens) <= 0 ? current.opens : opens,
    closes: current && byClock(current.closes, closes) >= 0 ? current.closes : closes,
  });
}

function sortedDailyHours(bounds: Map<number, DailyHours>): DailyHours[] {
  return [...bounds.values()].toSorted((a, b) => byWeekOrder(a.day, b.day));
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function summarizeWeeklyRules(rules: readonly AvailabilityRule[]): WeeklyHours | null {
  const valid = rules.filter(
    (rule) => Number.isFinite(toMinutes(rule.startTime)) && Number.isFinite(toMinutes(rule.endTime)),
  );
  if (valid.length === 0) return null;

  const hasFixedStarts = valid.some(
    (rule) => rule.fixedStartTimes !== undefined && rule.fixedStartTimes.length > 0,
  );
  const starts = [
    ...new Set(
      valid.flatMap((rule) =>
        rule.fixedStartTimes && rule.fixedStartTimes.length > 0
          ? rule.fixedStartTimes.map(normalizeHHMM)
          : [normalizeHHMM(rule.startTime)],
      ),
    ),
  ].toSorted(byClock);
  const ends = valid.map((rule) => normalizeHHMM(rule.endTime)).toSorted(byClock);
  const firstStart = starts[0];
  const lastStart = hasFixedStarts ? starts.at(-1) : ends.at(-1);
  if (firstStart === undefined || lastStart === undefined) return null;

  const bounds = new Map<number, DailyHours>();
  for (const rule of valid) {
    widenDay(bounds, rule.dayOfWeek, normalizeHHMM(rule.startTime), normalizeHHMM(rule.endTime));
  }

  return {
    days: [...new Set(valid.map((rule) => rule.dayOfWeek))].toSorted(byWeekOrder),
    startTimes: hasFixedStarts ? starts : [],
    firstStart,
    lastStart,
    dailyHours: sortedDailyHours(bounds),
  };
}

export function weeklyHoursForStaff(
  staffId: string,
  schedules: readonly AvailabilitySchedule[],
): WeeklyHours | null {
  const owned = schedules.filter((schedule) => schedule.staffId === staffId);
  const schedule = owned.find((candidate) => candidate.isDefault) ?? owned[0];
  return schedule ? summarizeWeeklyRules(schedule.rules) : null;
}

export function mergeWeeklyHours(entries: readonly (WeeklyHours | null)[]): WeeklyHours | null {
  const present = entries.filter((entry): entry is WeeklyHours => entry !== null);
  const firstStart = present.map((entry) => entry.firstStart).toSorted(byClock)[0];
  const lastStart = present.map((entry) => entry.lastStart).toSorted(byClock).at(-1);
  if (firstStart === undefined || lastStart === undefined) return null;
  const bounds = new Map<number, DailyHours>();
  for (const daily of present.flatMap((entry) => entry.dailyHours)) {
    widenDay(bounds, daily.day, daily.opens, daily.closes);
  }
  return {
    days: [...new Set(present.flatMap((entry) => entry.days))].toSorted(byWeekOrder),
    startTimes: [],
    firstStart,
    lastStart,
    dailyHours: sortedDailyHours(bounds),
  };
}

export function salonWeeklyHours(
  staffIds: readonly string[],
  schedules: readonly AvailabilitySchedule[],
): WeeklyHours | null {
  return mergeWeeklyHours(staffIds.map((staffId) => weeklyHoursForStaff(staffId, schedules)));
}

function isConsecutive(days: readonly number[]): boolean {
  const positions = days.map((day) => WEEK_ORDER.indexOf(day));
  return positions.every((pos, index) => index === 0 || pos === (positions[index - 1] ?? -2) + 1);
}

export function formatWeekdays(days: readonly number[], style: 'short' | 'long'): string {
  const names = style === 'short' ? DAY_SHORT : DAY_LONG;
  const labels = days.map((day) => names[day] ?? '');
  const first = labels[0];
  const last = labels.at(-1);
  if (first === undefined || last === undefined) return '';
  if (labels.length === 7) return 'Todos los días';
  if (labels.length >= 3 && isConsecutive(days)) {
    return style === 'short' ? `${first}–${last}` : capitalize(`${first} a ${last}`);
  }
  const joined =
    labels.length === 1 ? first : `${labels.slice(0, -1).join(', ')} y ${last}`;
  return style === 'long' ? capitalize(joined) : joined;
}

function formatClock(hhmm: string, timeFormat: '12h' | '24h'): string {
  return timeFormat === '24h' ? hhmm : formatTimeHHMM12h(hhmm);
}

export function formatStaffWeeklyHours(
  hours: WeeklyHours,
  timeFormat: '12h' | '24h' = '12h',
): string {
  const days = formatWeekdays(hours.days, 'short');
  const times =
    hours.startTimes.length > 0
      ? hours.startTimes.map((time) => formatClock(time, timeFormat)).join(' · ')
      : `${formatClock(hours.firstStart, timeFormat)}–${formatClock(hours.lastStart, timeFormat)}`;
  return `${days} · ${times}`;
}

export function formatSalonWeeklyHours(
  hours: WeeklyHours,
  timeFormat: '12h' | '24h' = '12h',
): { days: string; text: string } {
  return {
    days: formatWeekdays(hours.days, 'long'),
    text: `Citas de ${formatClock(hours.firstStart, timeFormat)} a ${formatClock(hours.lastStart, timeFormat)}`,
  };
}

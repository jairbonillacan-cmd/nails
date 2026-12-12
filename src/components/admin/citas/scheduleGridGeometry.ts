import type {
  AvailabilitySchedule,
  BookingWithRelations,
  DateOverride,
  RecurringBlock,
  StaffMember,
} from '@/lib/types';
import {
  formatDateShortInTimezone,
  formatDuration,
  formatMinutes12h,
  getDateKeyInTimezone,
} from '@/lib/format';
import type { ScheduleDragProposal } from '@/lib/hooks/useScheduleDrag';

const CALENDAR_START_HOUR = 9;
const CALENDAR_END_HOUR = 20;
export const CALENDAR_START_MIN = CALENDAR_START_HOUR * 60;
export const CALENDAR_END_MIN = CALENDAR_END_HOUR * 60;
const CALENDAR_TOTAL_MIN = CALENDAR_END_MIN - CALENDAR_START_MIN;
export const CALENDAR_HOURS = [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19] as const;

export interface WeekScheduleDay {
  dateKey: string;
  label: string;
  shortDay: string;
  dayNum: string;
  isToday: boolean;
  items: BookingWithRelations[];
}

export interface CalendarOpenSlot {
  timeHHMM: string;
  startMinutes: number;
  durationMinutes: number;
  topPct: number;
  heightPct: number;
  isFixedTurn: boolean;
}

export interface CalendarNowIndicator {
  visible: boolean;
  topPct: number;
  label: string;
}

export interface ScheduleOverlapLane {
  readonly laneIndex: number;
  readonly laneCount: number;
}

export function computeDayOverlapLanes(
  bookings: readonly Pick<BookingWithRelations, 'id' | 'startAt' | 'totalDurationMinutes'>[],
  timezone: string,
): Map<string, ScheduleOverlapLane> {
  const result = new Map<string, ScheduleOverlapLane>();
  if (bookings.length === 0) return result;

  const intervals = bookings
    .map((booking) => {
      const start = getLocalMinutesInTimezone(booking.startAt, timezone);
      const duration = Math.max(30, booking.totalDurationMinutes);
      return {
        id: booking.id,
        start,
        end: start + duration,
      };
    })
    .toSorted((a, b) => {
      if (a.start !== b.start) return a.start - b.start;
      if (a.end !== b.end) return b.end - a.end;
      return a.id.localeCompare(b.id);
    });

  let cluster: Array<{ id: string; start: number; end: number; laneIndex: number }> = [];
  let clusterMaxEnd = -1;
  let laneEnds: number[] = [];

  const flushCluster = () => {
    if (cluster.length === 0) return;
    const laneCount = Math.max(1, laneEnds.length);
    for (const item of cluster) {
      result.set(item.id, { laneIndex: item.laneIndex, laneCount });
    }
    cluster = [];
    laneEnds = [];
    clusterMaxEnd = -1;
  };

  for (const item of intervals) {
    if (cluster.length > 0 && item.start >= clusterMaxEnd) {
      flushCluster();
    }
    let assignedLane = laneEnds.findIndex((endMin) => endMin <= item.start);
    if (assignedLane === -1) {
      assignedLane = laneEnds.length;
      laneEnds.push(item.end);
    } else {
      laneEnds[assignedLane] = item.end;
    }
    cluster.push({ ...item, laneIndex: assignedLane });
    clusterMaxEnd = Math.max(clusterMaxEnd, item.end);
  }

  flushCluster();
  return result;
}

export function shiftDateKey(dateKey: string, deltaDays: number): string {
  const [y = 2026, m = 1, d = 1] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays, 12, 0, 0));
  return dt.toISOString().slice(0, 10);
}

export function formatCompactWeekRange(startDateKey: string, timezone: string): string {
  if (!startDateKey) return 'Semana';
  const endDateKey = shiftDateKey(startDateKey, 6);
  const formatter = new Intl.DateTimeFormat('es-MX', {
    day: 'numeric',
    month: 'short',
    timeZone: timezone,
  });
  const formatPart = (key: string): string =>
    formatter
      .format(new Date(`${key}T18:00:00Z`))
      .replace(/\./g, '')
      .trim();
  return `${formatPart(startDateKey)} – ${formatPart(endDateKey)}`;
}

export function getDayOfWeekFromDateKey(dateKey: string): 0 | 1 | 2 | 3 | 4 | 5 | 6 {
  const [y = 2026, m = 1, d = 1] = dateKey.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12, 0, 0)).getUTCDay() as
    | 0
    | 1
    | 2
    | 3
    | 4
    | 5
    | 6;
}

export function getLocalMinutesInTimezone(iso: string, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(iso));
  const rawHour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  return hour * 60 + minute;
}

export function formatMinutesHHMM(totalMinutes: number): string {
  const safe = Math.max(0, Math.min(24 * 60 - 1, Math.round(totalMinutes)));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function parseTimeMinutes(hhmm: string): number {
  const [h = 0, m = 0] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

function getTimezoneOffsetMinutesAtUtc(utcMs: number, timeZone: string): number {
  const dt = new Date(utcMs);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(dt);
  const year = Number(parts.find((p) => p.type === 'year')?.value ?? '2026');
  const month = Number(parts.find((p) => p.type === 'month')?.value ?? '1');
  const day = Number(parts.find((p) => p.type === 'day')?.value ?? '1');
  const rawHour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  const second = Number(parts.find((p) => p.type === 'second')?.value ?? '0');
  const asUtcMs = Date.UTC(year, month - 1, day, hour, minute, second);
  return Math.round((asUtcMs - utcMs) / 60_000);
}

export function buildZonedIsoForDateAndMinutes(
  dateKey: string,
  totalMinutes: number,
  timeZone: string,
): string {
  const [y = 2026, m = 1, d = 1] = dateKey.split('-').map(Number);
  const h = Math.floor(totalMinutes / 60);
  const min = totalMinutes % 60;
  const wallAsUtcMs = Date.UTC(y, m - 1, d, h, min, 0);
  const firstOffset = getTimezoneOffsetMinutesAtUtc(wallAsUtcMs, timeZone);
  const firstGuessMs = wallAsUtcMs - firstOffset * 60_000;
  const refinedOffset = getTimezoneOffsetMinutesAtUtc(firstGuessMs, timeZone);
  return new Date(wallAsUtcMs - refinedOffset * 60_000).toISOString();
}

export function computeBlockGeometryPercent(
  startMinutes: number,
  durationMinutes: number,
): { topPct: number; heightPct: number } {
  const clampedStart = Math.max(CALENDAR_START_MIN, Math.min(CALENDAR_END_MIN - 15, startMinutes));
  const clampedEnd = Math.max(
    clampedStart + 15,
    Math.min(CALENDAR_END_MIN, startMinutes + Math.max(15, durationMinutes)),
  );
  const topPct = ((clampedStart - CALENDAR_START_MIN) / CALENDAR_TOTAL_MIN) * 100;
  const heightPct = ((clampedEnd - clampedStart) / CALENDAR_TOTAL_MIN) * 100;
  return {
    topPct: Number(topPct.toFixed(3)),
    heightPct: Number(heightPct.toFixed(3)),
  };
}

export function computeNowIndicator(
  nowMs: number,
  dateKey: string,
  todayKey: string,
  timeZone: string,
): CalendarNowIndicator {
  if (!nowMs || dateKey !== todayKey) {
    return { visible: false, topPct: 0, label: '' };
  }
  const nowMinutes = getLocalMinutesInTimezone(new Date(nowMs).toISOString(), timeZone);
  if (nowMinutes < CALENDAR_START_MIN || nowMinutes > CALENDAR_END_MIN) {
    return { visible: false, topPct: 0, label: '' };
  }
  const topPct = ((nowMinutes - CALENDAR_START_MIN) / CALENDAR_TOTAL_MIN) * 100;
  return {
    visible: true,
    topPct: Number(topPct.toFixed(3)),
    label: formatMinutesHHMM(nowMinutes),
  };
}

export function computeElapsedMinutesForDate(
  nowMs: number,
  dateKey: string,
  todayKey: string,
  timeZone: string,
): number {
  if (!nowMs || dateKey > todayKey) return CALENDAR_START_MIN;
  if (dateKey < todayKey) return CALENDAR_END_MIN;
  const nowMinutes = getLocalMinutesInTimezone(new Date(nowMs).toISOString(), timeZone);
  return Math.max(CALENDAR_START_MIN, Math.min(CALENDAR_END_MIN, nowMinutes));
}

export function computeElapsedPercent(elapsedMinutes: number): number {
  const clamped = Math.max(CALENDAR_START_MIN, Math.min(CALENDAR_END_MIN, elapsedMinutes));
  return Number((((clamped - CALENDAR_START_MIN) / CALENDAR_TOTAL_MIN) * 100).toFixed(3));
}

function doesRecurringBlockApplyOnDate(
  block: RecurringBlock,
  dateKey: string,
  dow: number,
): boolean {
  if (!block.isActive) return false;
  if (block.untilDate && dateKey > block.untilDate) return false;
  if (block.frequency === 'weekly') {
    return block.weekdays.includes(dow);
  }
  const dayOfMonth = Number(dateKey.slice(8, 10));
  return block.dayOfMonth === dayOfMonth;
}

export function buildStaffOpenSlots(params: {
  fixedTimes: readonly string[];
  staffBookings: readonly BookingWithRelations[];
  staffBlocks: readonly RecurringBlock[];
  timezone: string;
  notBeforeMinutes?: number;
}): CalendarOpenSlot[] {
  const { fixedTimes, staffBookings, staffBlocks, timezone, notBeforeMinutes = 0 } = params;
  const busyIntervals: Array<{ start: number; end: number }> = [];

  for (const booking of staffBookings) {
    if (booking.status === 'canceled' || booking.status === 'no_show') continue;
    const start = getLocalMinutesInTimezone(booking.startAt, timezone);
    const end = start + Math.max(15, booking.totalDurationMinutes);
    busyIntervals.push({ start, end });
  }
  for (const blk of staffBlocks) {
    busyIntervals.push({
      start: parseTimeMinutes(blk.startTime),
      end: parseTimeMinutes(blk.endTime),
    });
  }

  const isFree = (startMin: number, durationMin: number) =>
    !busyIntervals.some(
      (interval) => interval.start < startMin + durationMin && interval.end > startMin,
    );

  const slots: CalendarOpenSlot[] = [];
  const usedStarts = new Set<number>();

  for (const hhmm of fixedTimes) {
    const startMin = parseTimeMinutes(hhmm);
    if (startMin < CALENDAR_START_MIN || startMin >= CALENDAR_END_MIN) continue;
    if (startMin < notBeforeMinutes) continue;
    const duration = 90;
    if (isFree(startMin, 45)) {
      const geo = computeBlockGeometryPercent(startMin, duration);
      slots.push({
        timeHHMM: hhmm,
        startMinutes: startMin,
        durationMinutes: duration,
        topPct: geo.topPct,
        heightPct: geo.heightPct,
        isFixedTurn: true,
      });
      usedStarts.add(startMin);
    }
  }

  if (slots.length === 0) {
    for (const hour of CALENDAR_HOURS) {
      const startMin = hour * 60;
      if (usedStarts.has(startMin) || startMin < notBeforeMinutes) continue;
      if (isFree(startMin, 60)) {
        const geo = computeBlockGeometryPercent(startMin, 60);
        slots.push({
          timeHHMM: formatMinutesHHMM(startMin),
          startMinutes: startMin,
          durationMinutes: 60,
          topPct: geo.topPct,
          heightPct: geo.heightPct,
          isFixedTurn: false,
        });
      }
    }
  }

  return slots;
}

export function buildWeekScheduleDays(
  bookings: readonly BookingWithRelations[],
  anchorDateKey: string,
  timezone: string,
  todayKey = anchorDateKey,
): WeekScheduleDay[] {
  const tomorrowKey = shiftDateKey(todayKey, 1);
  const shortWeekdayFmt = new Intl.DateTimeFormat('es-MX', {
    timeZone: timezone,
    weekday: 'short',
  });
  return Array.from({ length: 7 }, (_, idx) => {
    const key = shiftDateKey(anchorDateKey, idx);
    const dayItems = bookings
      .filter((b) => getDateKeyInTimezone(new Date(b.startAt), timezone) === key)
      .toSorted((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime());
    const prefix = key === todayKey ? 'Hoy · ' : key === tomorrowKey ? 'Mañana · ' : '';
    const sampleDate = new Date(`${key}T18:00:00Z`);
    const shortDay = shortWeekdayFmt.format(sampleDate).replace(/\.$/, '');
    const dayNum = String(Number(key.slice(8, 10)));
    return {
      dateKey: key,
      label: `${prefix}${formatDateShortInTimezone(`${key}T18:00:00Z`, timezone)}`,
      shortDay,
      dayNum,
      isToday: key === todayKey,
      items: dayItems,
    };
  });
}

export function buildActiveBlocksByStaff(
  activeStaff: readonly StaffMember[],
  recurringBlocks: readonly RecurringBlock[],
  dateKey: string,
  dow: number,
): Map<string, RecurringBlock[]> {
  const map = new Map<string, RecurringBlock[]>();
  for (const st of activeStaff) {
    map.set(
      st.id,
      recurringBlocks.filter(
        (b) => b.staffId === st.id && doesRecurringBlockApplyOnDate(b, dateKey, dow),
      ),
    );
  }
  return map;
}

export function buildFixedTimesByStaff(
  activeStaff: readonly StaffMember[],
  schedules: readonly AvailabilitySchedule[],
  dow: number,
): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const st of activeStaff) {
    const sched = schedules.find((sc) => sc.staffId === st.id && sc.isDefault);
    const times = (sched?.rules ?? [])
      .filter((r) => r.dayOfWeek === dow)
      .flatMap((r) => r.fixedStartTimes ?? [])
      .toSorted();
    map.set(st.id, Array.from(new Set(times)));
  }
  return map;
}

export interface SuggestedBlockWindow {
  readonly startMinutes: number;
  readonly endMinutes: number;
  readonly startTimeHHMM: string;
  readonly endTimeHHMM: string;
  readonly workStartMinutes: number;
  readonly workEndMinutes: number;
}

function snapToQuarterHour(minutes: number): number {
  return Math.round(minutes / 15) * 15;
}

function resolveDayWorkBounds(params: {
  dateKey: string;
  slotStartMinutes: number;
  schedules: readonly AvailabilitySchedule[];
  dateOverrides: readonly DateOverride[];
  staffId: string;
}): { startMinutes: number; endMinutes: number } {
  const { dateKey, slotStartMinutes, schedules, dateOverrides, staffId } = params;
  const specificOverride = staffId
    ? dateOverrides.find((ov) => ov.overrideDate === dateKey && ov.staffId === staffId)
    : undefined;
  const globalOverride = dateOverrides.find(
    (ov) => ov.overrideDate === dateKey && ov.staffId === 'all',
  );
  const effectiveOverride = specificOverride ?? globalOverride;
  if (
    effectiveOverride &&
    !effectiveOverride.isUnavailable &&
    effectiveOverride.startTime &&
    effectiveOverride.endTime
  ) {
    const ovStart = parseTimeMinutes(effectiveOverride.startTime);
    const ovEnd = parseTimeMinutes(effectiveOverride.endTime);
    if (ovEnd - ovStart >= 15) {
      return { startMinutes: ovStart, endMinutes: ovEnd };
    }
  }

  const dow = getDayOfWeekFromDateKey(dateKey);
  const staffSchedule = staffId
    ? (schedules.find((sc) => sc.staffId === staffId && sc.isDefault) ??
      schedules.find((sc) => sc.staffId === staffId))
    : undefined;
  const staffDayRules = (staffSchedule?.rules ?? [])
    .filter((r) => r.dayOfWeek === dow)
    .map((r) => ({
      startMinutes: parseTimeMinutes(r.startTime),
      endMinutes: parseTimeMinutes(r.endTime),
    }))
    .filter((r) => r.endMinutes - r.startMinutes >= 15);

  if (staffDayRules.length > 0) {
    const containing = staffDayRules.find(
      (r) => slotStartMinutes >= r.startMinutes && slotStartMinutes < r.endMinutes,
    );
    if (containing) return containing;
    return {
      startMinutes: Math.min(...staffDayRules.map((r) => r.startMinutes)),
      endMinutes: Math.max(...staffDayRules.map((r) => r.endMinutes)),
    };
  }

  const salonDayRules = schedules
    .flatMap((sc) => sc.rules)
    .filter((r) => r.dayOfWeek === dow)
    .map((r) => ({
      startMinutes: parseTimeMinutes(r.startTime),
      endMinutes: parseTimeMinutes(r.endTime),
    }))
    .filter((r) => r.endMinutes - r.startMinutes >= 15);

  if (salonDayRules.length > 0) {
    return {
      startMinutes: Math.min(...salonDayRules.map((r) => r.startMinutes)),
      endMinutes: Math.max(...salonDayRules.map((r) => r.endMinutes)),
    };
  }

  return { startMinutes: CALENDAR_START_MIN, endMinutes: CALENDAR_END_MIN };
}

export function resolveSuggestedBlockWindow(params: {
  slot: { dateKey: string; startMinutes: number };
  schedules: readonly AvailabilitySchedule[];
  dateOverrides: readonly DateOverride[];
  staffId: string;
  defaultDurationMinutes?: number;
}): SuggestedBlockWindow {
  const { slot, schedules, dateOverrides, staffId, defaultDurationMinutes = 60 } = params;
  const bounds = resolveDayWorkBounds({
    dateKey: slot.dateKey,
    slotStartMinutes: slot.startMinutes,
    schedules,
    dateOverrides,
    staffId,
  });
  const workStartMinutes = Math.max(0, Math.min(23 * 60 + 45, bounds.startMinutes));
  const workEndMinutes = Math.max(
    workStartMinutes + 15,
    Math.min(24 * 60 - 1, bounds.endMinutes),
  );
  const latestStartMinutes = Math.max(workStartMinutes, workEndMinutes - 15);
  const snappedSlot = snapToQuarterHour(slot.startMinutes);
  const startMinutes = Math.max(workStartMinutes, Math.min(latestStartMinutes, snappedSlot));
  const duration = Math.max(15, snapToQuarterHour(defaultDurationMinutes));
  const endMinutes = Math.min(workEndMinutes, startMinutes + duration);
  return {
    startMinutes,
    endMinutes,
    startTimeHHMM: formatMinutesHHMM(startMinutes),
    endTimeHHMM: formatMinutesHHMM(endMinutes),
    workStartMinutes,
    workEndMinutes,
  };
}

export function groupScheduleItemsByKey<T>(
  items: readonly T[],
  getKey: (item: T) => string | null,
): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const key = getKey(item);
    if (!key) continue;
    const list = map.get(key);
    if (list) list.push(item);
    else map.set(key, [item]);
  }
  return map;
}

export function computeObscuredCalendarHours(params: {
  bookings: readonly Pick<BookingWithRelations, 'startAt' | 'totalDurationMinutes'>[];
  blocks: readonly Pick<RecurringBlock, 'startTime' | 'endTime'>[];
  openSlots?: readonly Pick<CalendarOpenSlot, 'startMinutes' | 'durationMinutes' | 'isFixedTurn'>[];
  timezone: string;
  minExposedMinutes?: number;
}): Set<number> {
  const { bookings, blocks, openSlots = [], timezone, minExposedMinutes = 30 } = params;
  const intervals: Array<{ start: number; end: number }> = [];

  for (const booking of bookings) {
    const start = getLocalMinutesInTimezone(booking.startAt, timezone);
    const end = start + Math.max(30, booking.totalDurationMinutes);
    intervals.push({ start, end });
  }
  for (const blk of blocks) {
    const start = parseTimeMinutes(blk.startTime);
    const end = Math.max(start + 30, parseTimeMinutes(blk.endTime));
    intervals.push({ start, end });
  }
  for (const slot of openSlots) {
    if (!slot.isFixedTurn) continue;
    intervals.push({
      start: slot.startMinutes,
      end: slot.startMinutes + Math.max(30, slot.durationMinutes),
    });
  }

  const obscured = new Set<number>();
  if (intervals.length === 0) return obscured;

  const sorted = intervals.toSorted((a, b) => a.start - b.start);

  for (const hour of CALENDAR_HOURS) {
    const slotStart = hour * 60;
    const slotEnd = slotStart + 60;
    let cursor = slotStart;
    let maxExposed = 0;

    for (const iv of sorted) {
      if (iv.end <= slotStart) continue;
      if (iv.start >= slotEnd) break;
      const clippedStart = Math.max(slotStart, iv.start);
      const clippedEnd = Math.min(slotEnd, iv.end);
      if (clippedStart > cursor) {
        maxExposed = Math.max(maxExposed, clippedStart - cursor);
      }
      cursor = Math.max(cursor, clippedEnd);
      if (cursor >= slotEnd) break;
    }
    if (cursor < slotEnd) {
      maxExposed = Math.max(maxExposed, slotEnd - cursor);
    }
    if (maxExposed < minExposedMinutes) {
      obscured.add(hour);
    }
  }

  return obscured;
}

export function buildScheduleDragProposalCopy(
  proposal: ScheduleDragProposal,
  activeStaff: readonly StaffMember[],
  timezone: string,
): { title: string; description: string; confirmLabel: string } {
  const origTime = formatMinutes12h(proposal.originalStartMinutes);
  const nextTime = formatMinutes12h(proposal.targetStartMinutes);
  const origStaff =
    activeStaff.find((st) => st.id === proposal.originalStaffId)?.name ??
    proposal.booking.staff.name;
  const nextStaff =
    activeStaff.find((st) => st.id === proposal.targetStaffId)?.name ?? origStaff;
  const nextDateLabel = formatDateShortInTimezone(`${proposal.targetDateKey}T18:00:00Z`, timezone);
  if (proposal.mode === 'resize') {
    return {
      title: `¿Ajustar duración de ${proposal.booking.client.fullName}?`,
      description: `${proposal.booking.service.name} cambiará de ${formatDuration(proposal.originalDurationMinutes)} a ${formatDuration(proposal.targetDurationMinutes)} (${origTime} – ${formatMinutes12h(proposal.targetStartMinutes + proposal.targetDurationMinutes)}).`,
      confirmLabel: 'Guardar duración',
    };
  }
  return {
    title: `¿Mover cita de ${proposal.booking.client.fullName}?`,
    description: `De ${origTime} (${origStaff}) a ${nextDateLabel} ${nextTime} con ${nextStaff} (${formatDuration(proposal.targetDurationMinutes)}).`,
    confirmLabel: 'Confirmar movimiento',
  };
}

export function buildScheduleReschedulePayload(
  proposal: ScheduleDragProposal,
  activeStaff: readonly StaffMember[],
  timezone: string,
): {
  bookingId: string;
  startAt: string;
  staffId: string;
  durationMinutes: number;
  summaryLabel: string;
} {
  const startAt = buildZonedIsoForDateAndMinutes(
    proposal.targetDateKey,
    proposal.targetStartMinutes,
    timezone,
  );
  const targetStaffName =
    activeStaff.find((st) => st.id === proposal.targetStaffId)?.name ??
    proposal.booking.staff.name;
  const summaryLabel =
    proposal.mode === 'resize'
      ? `Duración ajustada a ${formatDuration(proposal.targetDurationMinutes)}`
      : `Cita movida a ${formatMinutes12h(proposal.targetStartMinutes)} con ${targetStaffName}`;
  return {
    bookingId: proposal.booking.id,
    startAt,
    staffId: proposal.targetStaffId,
    durationMinutes: proposal.targetDurationMinutes,
    summaryLabel,
  };
}

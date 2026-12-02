import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createInitialDemoDatabase } from '../demo-seed';
import type { AvailabilityRule } from '../types';
import {
  formatSalonWeeklyHours,
  formatStaffWeeklyHours,
  formatWeekdays,
  mergeWeeklyHours,
  summarizeWeeklyRules,
  weeklyHoursForStaff,
} from './weekly-hours';

function rule(
  dayOfWeek: AvailabilityRule['dayOfWeek'],
  startTime: string,
  endTime: string,
  fixedStartTimes?: string[],
): AvailabilityRule {
  return {
    id: `r-${dayOfWeek}-${startTime}`,
    dayOfWeek,
    startTime,
    endTime,
    ...(fixedStartTimes ? { fixedStartTimes } : {}),
  };
}

describe('weekly hours from Horarios', () => {
  it('describes each demo specialist and the salon from their default schedules', () => {
    const db = createInitialDemoDatabase();
    const label = (staffId: string) => {
      const hours = weeklyHoursForStaff(staffId, db.schedules);
      return hours ? formatStaffWeeklyHours(hours) : null;
    };
    expect(label('staff-karla')).toBe('Lun–Sáb · 10:00 a.m. · 1:30 p.m. · 4:30 p.m.');
    expect(label('staff-tere')).toBe('Lun–Sáb · 2:00 p.m. · 4:00 p.m. · 6:00 p.m.');

    const salon = mergeWeeklyHours(
      db.staff.map((member) => weeklyHoursForStaff(member.id, db.schedules)),
    );
    expect(salon && formatSalonWeeklyHours(salon)).toEqual({
      days: 'Lunes a sábado',
      text: 'De 10:00 a.m. a 6:00 p.m. · Solo con cita',
    });
  });

  it('follows a change in Horarios instead of a fixed text', () => {
    const hours = summarizeWeeklyRules([
      rule(2, '09:00', '15:00', ['09:00', '12:00']),
      rule(4, '09:00', '15:00', ['09:00', '12:00']),
      rule(6, '11:00', '17:00', ['11:00']),
    ]);
    expect(hours && formatStaffWeeklyHours(hours)).toBe(
      'Mar, Jue y Sáb · 9:00 a.m. · 11:00 a.m. · 12:00 p.m.',
    );
    expect(hours && formatSalonWeeklyHours(hours).days).toBe('Martes, jueves y sábado');
  });

  it('uses the open range when there are no fixed start times', () => {
    const hours = summarizeWeeklyRules([rule(1, '10:00', '19:00'), rule(0, '11:00', '15:00')]);
    expect(hours && formatStaffWeeklyHours(hours, '24h')).toBe('Lun y Dom · 10:00–19:00');
  });

  it('returns nothing for an empty or invalid schedule', () => {
    expect(summarizeWeeklyRules([])).toBeNull();
    expect(summarizeWeeklyRules([rule(1, 'x', 'y')])).toBeNull();
    expect(mergeWeeklyHours([null, null])).toBeNull();
    expect(weeklyHoursForStaff('nobody', [])).toBeNull();
  });

  it('always lists days Monday-first without repeats and never starts after it ends', () => {
    const time = fc
      .tuple(fc.integer({ min: 0, max: 22 }), fc.constantFrom(0, 30))
      .map(([h, m]) => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`);
    const ruleArb = fc
      .tuple(
        fc.constantFrom<AvailabilityRule['dayOfWeek']>(0, 1, 2, 3, 4, 5, 6),
        time,
        fc.array(time, { maxLength: 4 }),
      )
      .map(([day, start, fixed]) => rule(day, start, '23:30', fixed.length > 0 ? fixed : undefined));

    fc.assert(
      fc.property(fc.array(ruleArb, { minLength: 1, maxLength: 10 }), (rules) => {
        const hours = summarizeWeeklyRules(rules);
        expect(hours).not.toBeNull();
        if (!hours) return;
        const order = hours.days.map((day) => (day === 0 ? 7 : day));
        expect(order).toEqual([...new Set(order)].toSorted((a, b) => a - b));
        expect(hours.firstStart <= hours.lastStart).toBe(true);
        expect(formatWeekdays(hours.days, 'short').length).toBeGreaterThan(0);
      }),
    );
  });
});

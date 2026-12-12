import {
  agendaHref,
  clientasHref,
  inventarioHref,
  serviciosHref,
} from '@/lib/admin-links';
import {
  formatDateShortInTimezone,
  getDateKeyInTimezone,
  normalizeSearchText,
} from '@/lib/format';
import { roleCanAccess } from '@/lib/rbac';
import type {
  AdminRole,
  BookingWithRelations,
  ClientProfile,
  InventoryItem,
  Service,
  StaffMember,
} from '@/lib/types';
import type { AdminOverviewPayload } from './AdminProvider';
import {
  getQuickNavTargets,
  type QuickNavTarget,
  type QuickSearchActionId,
} from './adminQuickNavTargets';
import { getDayOfWeekFromDateKey, shiftDateKey } from './citas/scheduleGridGeometry';

export type { QuickSearchActionId };

export interface QuickDateJumpTarget {
  id: string;
  dateKey: string;
  label: string;
  description: string;
  href: string;
}

interface FlatSearchOption {
  optionId: string;
  href: string;
  action?: QuickSearchActionId;
}

export interface QuickSearchResults {
  dateJumps: QuickDateJumpTarget[];
  matchedBookings: BookingWithRelations[];
  matchedClients: ClientProfile[];
  matchedServices: Service[];
  matchedInventory: InventoryItem[];
  matchedStaff: StaffMember[];
  matchedNav: QuickNavTarget[];
  flatOptions: FlatSearchOption[];
}

const MONTH_ALIASES: Record<string, number> = {
  ene: 1,
  enero: 1,
  feb: 2,
  febrero: 2,
  mar: 3,
  marzo: 3,
  abr: 4,
  abril: 4,
  may: 5,
  mayo: 5,
  jun: 6,
  junio: 6,
  jul: 7,
  julio: 7,
  ago: 8,
  agosto: 8,
  sep: 9,
  sept: 9,
  septiembre: 9,
  oct: 10,
  octubre: 10,
  nov: 11,
  noviembre: 11,
  dic: 12,
  diciembre: 12,
};

const WEEKDAY_ALIASES: Record<string, number> = {
  domingo: 0,
  dom: 0,
  lunes: 1,
  lun: 1,
  martes: 2,
  mar: 2,
  miercoles: 3,
  mie: 3,
  jueves: 4,
  jue: 4,
  viernes: 5,
  vie: 5,
  sabado: 6,
  sab: 6,
};

const stripAccents = normalizeSearchText;

const SEARCH_STOPWORDS = new Set([
  'a', 'al', 'como', 'con', 'de', 'del', 'el', 'en', 'es', 'hago', 'la', 'las', 'lo', 'los',
  'me', 'mi', 'mis', 'para', 'por', 'que', 'se', 'su', 'sus', 'un', 'una', 'y',
]);

function toSearchTokens(normalizedQuery: string): string[] {
  return normalizedQuery
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 1 && !SEARCH_STOPWORDS.has(token));
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 2020 || year > 2099 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

function formatIsoDate(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function parseAdminDateJump(
  rawQuery: string,
  todayKey: string,
  timezone: string,
): QuickDateJumpTarget | null {
  const cleaned = stripAccents(rawQuery.trim()).replace(/\s+/g, ' ');
  if (!cleaned) return null;

  let resolvedKey: string | null = null;
  let titlePrefix = 'Ir a fecha';

  if (cleaned === 'hoy') {
    resolvedKey = todayKey;
    titlePrefix = 'Ir a hoy';
  } else if (cleaned === 'manana') {
    resolvedKey = shiftDateKey(todayKey, 1);
    titlePrefix = 'Ir a mañana';
  } else if (cleaned === 'pasado manana') {
    resolvedKey = shiftDateKey(todayKey, 2);
    titlePrefix = 'Ir a pasado mañana';
  } else if (cleaned === 'ayer') {
    resolvedKey = shiftDateKey(todayKey, -1);
    titlePrefix = 'Ir a ayer';
  } else if (WEEKDAY_ALIASES[cleaned] !== undefined) {
    const targetDow = WEEKDAY_ALIASES[cleaned];
    const currentDow = getDayOfWeekFromDateKey(todayKey);
    const delta = (targetDow - currentDow + 7) % 7 || 7;
    resolvedKey = shiftDateKey(todayKey, delta);
    titlePrefix = 'Ir a próximo día';
  } else {
    const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(cleaned);
    if (isoMatch) {
      const y = Number(isoMatch[1]);
      const m = Number(isoMatch[2]);
      const d = Number(isoMatch[3]);
      if (isValidCalendarDate(y, m, d)) {
        resolvedKey = formatIsoDate(y, m, d);
      }
    }

    if (!resolvedKey) {
      const slashMatch = /^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}))?$/.exec(cleaned);
      if (slashMatch) {
        const d = Number(slashMatch[1]);
        const m = Number(slashMatch[2]);
        const baseYear = Number(todayKey.slice(0, 4)) || 2026;
        const y = slashMatch[3] ? Number(slashMatch[3]) : baseYear;
        if (isValidCalendarDate(y, m, d)) {
          let candidate = formatIsoDate(y, m, d);
          if (!slashMatch[3] && candidate < shiftDateKey(todayKey, -30)) {
            if (isValidCalendarDate(y + 1, m, d)) {
              candidate = formatIsoDate(y + 1, m, d);
            }
          }
          resolvedKey = candidate;
        }
      }
    }

    if (!resolvedKey) {
      const textMatch = /^(\d{1,2})\s+(?:de\s+)?([a-z]+)(?:\s+(?:de\s+)?(\d{4}))?$/.exec(
        cleaned,
      );
      if (textMatch) {
        const d = Number(textMatch[1]);
        const monthNum = MONTH_ALIASES[textMatch[2] ?? ''];
        const baseYear = Number(todayKey.slice(0, 4)) || 2026;
        const y = textMatch[3] ? Number(textMatch[3]) : baseYear;
        if (monthNum && isValidCalendarDate(y, monthNum, d)) {
          let candidate = formatIsoDate(y, monthNum, d);
          if (!textMatch[3] && candidate < shiftDateKey(todayKey, -30)) {
            if (isValidCalendarDate(y + 1, monthNum, d)) {
              candidate = formatIsoDate(y + 1, monthNum, d);
            }
          }
          resolvedKey = candidate;
        }
      }
    }
  }

  if (!resolvedKey) return null;

  const formatted = formatDateShortInTimezone(`${resolvedKey}T18:00:00Z`, timezone);
  return {
    id: `date-${resolvedKey}`,
    dateKey: resolvedKey,
    label: `${titlePrefix} · ${formatted}`,
    description: `Abrir la agenda en ${resolvedKey}`,
    href: agendaHref({ date: resolvedKey }),
  };
}

export function buildQuickSearchBookingHref(
  booking: Pick<BookingWithRelations, 'id' | 'bookingCode' | 'startAt'>,
  timezone: string,
): string {
  return agendaHref({
    bookingId: booking.id,
    date: getDateKeyInTimezone(new Date(booking.startAt), timezone),
  });
}

export function buildQuickSearchClientHref(
  client: Pick<ClientProfile, 'id' | 'phoneE164'>,
): string {
  return clientasHref({
    clientId: client.id,
    q: client.phoneE164,
  });
}

export function buildQuickSearchServiceHref(
  serviceId: string,
  role: AdminRole,
): string {
  return roleCanAccess(role, 'services')
    ? serviciosHref({ id: serviceId })
    : agendaHref({ new: true, serviceId });
}

export function buildQuickSearchInventoryHref(item: Pick<InventoryItem, 'id' | 'name'>): string {
  return inventarioHref({ itemId: item.id, q: item.name });
}

export function buildQuickSearchStaffHref(member: Pick<StaffMember, 'id'>): string {
  return agendaHref({ staff: member.id });
}

interface IndexedBooking {
  booking: BookingWithRelations;
  haystack: string;
  normalizedCode: string;
  phoneDigits: string;
  startMs: number;
  endMs: number;
}

interface IndexedClient {
  client: ClientProfile;
  haystack: string;
  phoneDigits: string;
}

interface IndexedService {
  service: Service;
  haystack: string;
}

interface IndexedInventory {
  item: InventoryItem;
  haystack: string;
}

interface IndexedStaff {
  member: StaffMember;
  haystack: string;
}

interface IndexedNavTarget {
  target: QuickNavTarget;
  haystack: string;
  words: string[];
  wordSet: Set<string>;
}

export interface AdminSearchIndex {
  bookings: IndexedBooking[];
  clients: IndexedClient[];
  services: IndexedService[];
  inventory: IndexedInventory[];
  staff: IndexedStaff[];
  nav: IndexedNavTarget[];
}

export function buildAdminSearchIndex(data: AdminOverviewPayload): AdminSearchIndex {
  const role = data.session.user.role;
  const bookings: IndexedBooking[] = data.bookings.map((b) => ({
    booking: b,
    haystack: stripAccents(
      `${b.bookingCode} ${b.client.fullName} ${b.client.phoneE164} ${b.clientInstagram ?? b.client.instagramHandle ?? ''} ${b.service.name} ${b.staff.name}`,
    ),
    normalizedCode: stripAccents(b.bookingCode),
    phoneDigits: b.client.phoneE164.replace(/\D/g, ''),
    startMs: Date.parse(b.startAt) || 0,
    endMs: Date.parse(b.endAt) || 0,
  }));

  const clients: IndexedClient[] = roleCanAccess(role, 'clients')
    ? data.clients.map((c) => ({
        client: c,
        haystack: stripAccents(
          `${c.fullName} ${c.phoneE164} ${c.instagramHandle ?? ''} ${c.email ?? ''}`,
        ),
        phoneDigits: c.phoneE164.replace(/\D/g, ''),
      }))
    : [];

  const services: IndexedService[] = data.services
    .filter((s) => s.isActive)
    .map((s) => ({
      service: s,
      haystack: stripAccents(`${s.name} ${s.description} ${Math.round(s.priceCents / 100)}`),
    }));

  const inventory: IndexedInventory[] = roleCanAccess(role, 'inventory')
    ? data.inventory
        .filter((item) => item.isActive)
        .map((item) => ({
          item,
          haystack: stripAccents(`${item.name} ${item.sku} ${item.category}`),
        }))
    : [];

  const staff: IndexedStaff[] =
    role === 'specialist'
      ? []
      : data.staff
          .filter((member) => member.isActive)
          .map((member) => ({
            member,
            haystack: stripAccents(`${member.name} ${member.roleTitle}`),
          }));

  const nav: IndexedNavTarget[] = getQuickNavTargets(role)
    .filter((item) => item.visible)
    .map((target) => {
      const haystack = stripAccents(`${target.label} ${target.description} ${target.keywords}`);
      const words = Array.from(new Set(haystack.split(/[^a-z0-9]+/).filter(Boolean)));
      return {
        target,
        haystack,
        words,
        wordSet: new Set(words),
      };
    });

  return { bookings, clients, services, inventory, staff, nav };
}

export function buildQuickSearchResults(
  data: AdminOverviewPayload,
  rawQuery: string,
  precomputedIndex?: AdminSearchIndex,
): QuickSearchResults {
  const index = precomputedIndex ?? buildAdminSearchIndex(data);
  const role = data.session.user.role;
  const tz = data.settings.timezone || 'America/Mexico_City';
  const todayKey = data.serverTodayKey;
  const normalized = stripAccents(rawQuery.trim());
  const digitsQuery = rawQuery.replace(/\D/g, '');

  const parsedJump = parseAdminDateJump(rawQuery, todayKey, tz);
  const dateJumps: QuickDateJumpTarget[] = parsedJump
    ? [parsedJump]
    : !normalized
      ? [
          {
            id: `date-${todayKey}`,
            dateKey: todayKey,
            label: `Agenda de hoy · ${formatDateShortInTimezone(`${todayKey}T18:00:00Z`, tz)}`,
            description:
              role === 'specialist'
                ? 'Ver tus citas de hoy'
                : 'Ver calendario por profesional de hoy',
            href: agendaHref({ date: todayKey }),
          },
          {
            id: `date-${shiftDateKey(todayKey, 1)}`,
            dateKey: shiftDateKey(todayKey, 1),
            label: `Agenda de mañana · ${formatDateShortInTimezone(`${shiftDateKey(todayKey, 1)}T18:00:00Z`, tz)}`,
            description: 'Ver citas y huecos libres de mañana',
            href: agendaHref({ date: shiftDateKey(todayKey, 1) }),
          },
        ]
      : [];

  const nowMs = Date.parse(data.serverNowIso) || Date.now();
  const matchedBookings = !normalized
    ? data.bookings.slice(0, 3)
    : index.bookings
        .filter((entry) => {
          if (entry.haystack.includes(normalized)) return true;
          if (digitsQuery.length >= 3) {
            return entry.phoneDigits.includes(digitsQuery);
          }
          return false;
        })
        .toSorted((a, b) => {
          const aExactCode = a.normalizedCode === normalized ? 0 : 1;
          const bExactCode = b.normalizedCode === normalized ? 0 : 1;
          if (aExactCode !== bExactCode) return aExactCode - bExactCode;
          const aUpcoming = a.endMs >= nowMs ? 0 : 1;
          const bUpcoming = b.endMs >= nowMs ? 0 : 1;
          if (aUpcoming !== bUpcoming) return aUpcoming - bUpcoming;
          if (aUpcoming === 0) {
            return a.startMs - b.startMs;
          }
          return b.startMs - a.startMs;
        })
        .slice(0, 5)
        .map((entry) => entry.booking);

  const matchedClients = !roleCanAccess(role, 'clients')
    ? []
    : !normalized
      ? data.clients.slice(0, 3)
      : index.clients
          .filter((entry) => {
            if (entry.haystack.includes(normalized)) return true;
            if (digitsQuery.length >= 3) {
              return entry.phoneDigits.includes(digitsQuery);
            }
            return false;
          })
          .slice(0, 5)
          .map((entry) => entry.client);

  const matchedServices = !normalized
    ? []
    : index.services
        .filter((entry) => entry.haystack.includes(normalized))
        .slice(0, 5)
        .map((entry) => entry.service);

  const matchedInventory =
    !normalized || !roleCanAccess(role, 'inventory')
      ? []
      : index.inventory
          .filter((entry) => entry.haystack.includes(normalized))
          .slice(0, 4)
          .map((entry) => entry.item);

  const matchedStaff =
    !normalized || role === 'specialist'
      ? []
      : index.staff
          .filter((entry) => entry.haystack.includes(normalized))
          .slice(0, 4)
          .map((entry) => entry.member);

  const navTokens = toSearchTokens(normalized);
  const matchedNav = !normalized
    ? index.nav.slice(0, 5).map((entry) => entry.target)
    : index.nav
        .filter((entry) => {
          if (entry.haystack.includes(normalized)) return true;
          return (
            navTokens.length > 0 &&
            navTokens.every(
              (token) =>
                entry.wordSet.has(token) || entry.words.some((w) => w.startsWith(token)),
            )
          );
        })
        .slice(0, 6)
        .map((entry) => entry.target);

  const flatOptions: FlatSearchOption[] = [];
  for (const jump of dateJumps) {
    flatOptions.push({
      optionId: `ad-search-opt-${jump.id}`,
      href: jump.href,
    });
  }
  for (const b of matchedBookings) {
    flatOptions.push({
      optionId: `ad-search-opt-booking-${b.id}`,
      href: buildQuickSearchBookingHref(b, tz),
    });
  }
  for (const c of matchedClients) {
    flatOptions.push({
      optionId: `ad-search-opt-client-${c.id}`,
      href: buildQuickSearchClientHref(c),
    });
  }
  for (const s of matchedServices) {
    flatOptions.push({
      optionId: `ad-search-opt-service-${s.id}`,
      href: buildQuickSearchServiceHref(s.id, role),
    });
  }
  for (const item of matchedInventory) {
    flatOptions.push({
      optionId: `ad-search-opt-inv-${item.id}`,
      href: buildQuickSearchInventoryHref(item),
    });
  }
  for (const member of matchedStaff) {
    flatOptions.push({
      optionId: `ad-search-opt-staff-${member.id}`,
      href: buildQuickSearchStaffHref(member),
    });
  }
  matchedNav.forEach((item, idx) => {
    flatOptions.push({
      optionId: `ad-search-opt-nav-${idx}`,
      href: item.href,
      ...(item.action ? { action: item.action } : {}),
    });
  });

  return {
    dateJumps,
    matchedBookings,
    matchedClients,
    matchedServices,
    matchedInventory,
    matchedStaff,
    matchedNav,
    flatOptions,
  };
}

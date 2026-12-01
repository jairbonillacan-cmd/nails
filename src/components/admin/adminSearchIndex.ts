import {
  agendaHref,
  ajustesHref,
  cajaHref,
  clientasHref,
  fidelizacionHref,
  horariosHref,
  inventarioHref,
  marcaHref,
  serviciosHref,
} from '@/lib/admin-links';
import { formatDateShortInTimezone, getDateKeyInTimezone } from '@/lib/format';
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
import { getDayOfWeekFromDateKey, shiftDateKey } from './citas/scheduleGridGeometry';

export type QuickSearchActionId = 'copy-booking-link' | 'toggle-theme';

interface QuickNavTarget {
  id: string;
  label: string;
  description: string;
  href: string;
  keywords: string;
  visible: boolean;
  action?: QuickSearchActionId;
}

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

function stripAccents(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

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

function getQuickNavTargets(role: AdminRole): QuickNavTarget[] {
  return [
    {
      id: 'new-booking',
      label: 'Nueva cita',
      description: 'Registrar una cita nueva en la agenda (atajo N)',
      href: agendaHref({ new: true }),
      keywords: 'nueva cita agendar crear reserva',
      visible: true,
    },
    {
      id: 'block-time',
      label: 'Bloquear horario',
      description: 'Bloquear comida, descanso o día completo en Agenda',
      href: agendaHref({ block: true }),
      keywords: 'bloquear horario descanso comida ausencia agenda',
      visible: true,
    },
    {
      id: 'caja-movement',
      label: 'Registrar movimiento de caja',
      description: 'Anotar un ingreso, gasto, propina o venta de producto',
      href: cajaHref({ action: 'movement' }),
      keywords: 'ingreso gasto propina efectivo transferencia movimiento caja',
      visible: role === 'owner' || role === 'admin',
    },
    {
      id: 'caja-close',
      label: 'Corte de caja del día',
      description: 'Revisar arqueo de efectivo, cobros y cierre diario',
      href: cajaHref({ action: 'close' }),
      keywords: 'corte cierre arqueo efectivo caja',
      visible: role === 'owner' || role === 'admin',
    },
    {
      id: 'assign-package',
      label: 'Asignar paquete prepagado',
      description: 'Vender o acreditar un paquete de sesiones a una clienta',
      href: fidelizacionHref({ tab: 'paquetes' }),
      keywords: 'vender asignar paquete sesiones prepagado clienta',
      visible: roleCanAccess(role, 'loyalty'),
    },
    {
      id: 'copy-booking-link',
      label: 'Copiar enlace de reservas',
      description: 'Copia /reservar al portapapeles para enviar por Instagram o WhatsApp',
      href: '#copy-booking-link',
      keywords: 'copiar enlace link reservas compartir instagram bio',
      visible: true,
      action: 'copy-booking-link',
    },
    {
      id: 'toggle-theme',
      label: 'Alternar modo claro / oscuro',
      description: 'Cambia al instante la apariencia visual del panel',
      href: '#toggle-theme',
      keywords: 'tema modo oscuro claro noche apariencia dark light',
      visible: true,
      action: 'toggle-theme',
    },
    {
      id: 'pending-deposits',
      label: 'Anticipos por revisar',
      description: 'Filtra las citas con comprobante SPEI o confirmación pendiente',
      href: agendaHref({ status: 'pending' }),
      keywords: 'anticipos pendientes revisar comprobante spei transferencia',
      visible: true,
    },
    {
      id: 'agenda',
      label: 'Agenda',
      description: 'Horarios por profesional, mover citas y cobrar (G A)',
      href: '/admin/citas',
      keywords: 'citas agenda calendario horarios',
      visible: true,
    },
    {
      id: 'whatsapp',
      label: 'WhatsApp',
      description: 'Mensajes con clientas y recordatorios automáticos (G W)',
      href: '/admin/whatsapp',
      keywords: 'whatsapp mensajes inbox chat recordatorios meta simulador',
      visible: roleCanAccess(role, 'whatsapp'),
    },
    {
      id: 'overview',
      label: 'Resumen',
      description: 'Resumen del día, pendientes y tus citas de hoy (G R)',
      href: '/admin',
      keywords: 'inicio resumen hoy citas pendientes',
      visible: true,
    },
    {
      id: 'clients',
      label: 'Clientas',
      description: 'Directorio, ficha técnica e historial de visitas (G C)',
      href: '/admin/clientas',
      keywords: 'clientas directorio ficha tecnica historial cumpleanos notas',
      visible: roleCanAccess(role, 'clients'),
    },
    {
      id: 'cash',
      label: 'Caja',
      description: 'Corte del día, cobros, anticipos y comisiones (G J)',
      href: '/admin/caja',
      keywords: 'caja cobros gastos corte anticipos comisiones propinas',
      visible: roleCanAccess(role, 'cash'),
    },
    {
      id: 'services',
      label: 'Servicios',
      description: 'Precios, duraciones, fotos y extras (G S)',
      href: '/admin/servicios',
      keywords: 'servicios catalogo precios extras disenos',
      visible: roleCanAccess(role, 'services'),
    },
    {
      id: 'availability',
      label: 'Horarios',
      description: 'Turnos de trabajo, descansos, vacaciones y festivos (G H)',
      href: '/admin/disponibilidad',
      keywords: 'horarios disponibilidad turnos descansos vacaciones festivos',
      visible: roleCanAccess(role, 'availability'),
    },
    {
      id: 'availability-diagnostic',
      label: '¿Por qué no sale una hora?',
      description: 'Revisa qué bloquea un horario en la página de reservas',
      href: horariosHref({ tab: 'diagnostico' }),
      keywords:
        'no sale hora horario no aparece no hay lugar bloqueado diagnostico disponibilidad ocupado lleno',
      visible: roleCanAccess(role, 'availability'),
    },
    {
      id: 'team',
      label: 'Equipo',
      description: 'Profesionales, comisiones y accesos del salón (G Q)',
      href: '/admin/equipo',
      keywords: 'equipo profesionales comisiones accesos roles',
      visible: roleCanAccess(role, 'team'),
    },
    {
      id: 'loyalty',
      label: 'Fidelización',
      description: 'Tarjeta de sellos, paquetes de sesiones, cupones y campañas (G F)',
      href: '/admin/fidelizacion',
      keywords: 'fidelizacion sellos paquetes cupones tarjetas regalo campanas cumpleanos retencion',
      visible: roleCanAccess(role, 'loyalty'),
    },
    {
      id: 'loyalty-packages',
      label: 'Paquetes de sesiones',
      description: 'Administrar combos prepagados y sesiones de clientas',
      href: fidelizacionHref({ tab: 'paquetes' }),
      keywords: 'paquetes prepagados sesiones combo bonos',
      visible: roleCanAccess(role, 'loyalty'),
    },
    {
      id: 'loyalty-coupons',
      label: 'Cupones y descuentos',
      description: 'Crear o pausar códigos promocionales',
      href: fidelizacionHref({ tab: 'cupones' }),
      keywords: 'cupones promo codigo descuento',
      visible: roleCanAccess(role, 'loyalty'),
    },
    {
      id: 'brand',
      label: 'Mi página',
      description: 'Portada, galería, colores, código QR y botón para otra web (G M)',
      href: '/admin/marca',
      keywords: 'mi pagina marca colores qr logo galeria portada embed',
      visible: roleCanAccess(role, 'brand'),
    },
    {
      id: 'brand-gallery',
      label: 'Galería de diseños',
      description: 'Subir y ordenar fotos de trabajos en tu página pública',
      href: marcaHref({ tab: 'galeria' }),
      keywords: 'galeria fotos disenos trabajos portada',
      visible: roleCanAccess(role, 'brand'),
    },
    {
      id: 'reports',
      label: 'Reportes',
      description: 'Días con más citas, ocupación y servicios rentables (G E)',
      href: '/admin/reportes',
      keywords: 'reportes ocupacion dias horas ventas servicios cancelaciones',
      visible: roleCanAccess(role, 'reports'),
    },
    {
      id: 'inventory',
      label: 'Inventario',
      description: 'Productos, existencias y alertas de poco material (G I)',
      href: '/admin/inventario',
      keywords: 'inventario stock material productos insumos',
      visible: roleCanAccess(role, 'inventory'),
    },
    {
      id: 'inventory-low',
      label: 'Insumos por acabarse',
      description: 'Revisar materiales por debajo del stock mínimo',
      href: inventarioHref({ filter: 'low_stock' }),
      keywords:
        'stock bajo acabarse alerta material comprar insumos agotado agotados se acabo existencias reponer surtir faltante',
      visible: roleCanAccess(role, 'inventory'),
    },
    {
      id: 'integrations',
      label: 'Conexiones',
      description: 'Google Calendar, resumen de WhatsApp y enlaces técnicos',
      href: '/admin/integraciones',
      keywords: 'conexiones google calendar mercado pago sms resenas pixel ga4',
      visible: roleCanAccess(role, 'integrations'),
    },
    {
      id: 'settings',
      label: 'Ajustes del salón',
      description: 'Cobro y anticipo, CLABE, políticas de reserva, PIN de dueña y cambios (G X)',
      href: '/admin/ajustes',
      keywords: 'ajustes configuracion cobro anticipo clabe politicas cancelacion noshow pin duena seguridad auditoria',
      visible: roleCanAccess(role, 'settings'),
    },
    {
      id: 'settings-spei',
      label: 'Cobro, anticipos y CLABE SPEI',
      description: 'Actualizar cuenta receptora, banco y monto de anticipo',
      href: ajustesHref({ tab: 'cobro' }),
      keywords: 'clabe banco spei cuenta cobro anticipo transferencia',
      visible: roleCanAccess(role, 'settings'),
    },
    {
      id: 'settings-policies',
      label: 'Políticas de cancelación y avisos',
      description: 'Tiempos mínimos para cancelar, reagendar y reglas de reserva',
      href: ajustesHref({ tab: 'politicas' }),
      keywords: 'politicas cancelar reagendar tolerancia no show avisos',
      visible: roleCanAccess(role, 'settings'),
    },
    {
      id: 'onboarding',
      label: 'Guía inicial',
      description: 'Pasos rápidos para dejar listo tu salón',
      href: '/admin/onboarding',
      keywords: 'guia inicial configurar pasos salon',
      visible: role === 'owner',
    },
    {
      id: 'portal',
      label: 'Portal de clientas',
      description: 'Página donde tus clientas consultan sus citas y sellos',
      href: '/mis-citas',
      keywords: 'mis citas portal clientas historial sellos paquetes',
      visible: true,
    },
  ];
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

export function buildQuickSearchResults(
  data: AdminOverviewPayload,
  rawQuery: string,
): QuickSearchResults {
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
            description: 'Ver calendario por profesional de hoy',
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
    : data.bookings
        .filter((b) => {
          const haystack = stripAccents(
            `${b.bookingCode} ${b.client.fullName} ${b.client.phoneE164} ${b.clientInstagram ?? b.client.instagramHandle ?? ''} ${b.service.name} ${b.staff.name}`,
          );
          if (haystack.includes(normalized)) return true;
          if (digitsQuery.length >= 3) {
            return b.client.phoneE164.replace(/\D/g, '').includes(digitsQuery);
          }
          return false;
        })
        .toSorted((a, b) => {
          const aExactCode = stripAccents(a.bookingCode) === normalized ? 0 : 1;
          const bExactCode = stripAccents(b.bookingCode) === normalized ? 0 : 1;
          if (aExactCode !== bExactCode) return aExactCode - bExactCode;
          const aUpcoming = Date.parse(a.endAt) >= nowMs ? 0 : 1;
          const bUpcoming = Date.parse(b.endAt) >= nowMs ? 0 : 1;
          if (aUpcoming !== bUpcoming) return aUpcoming - bUpcoming;
          if (aUpcoming === 0) {
            return Date.parse(a.startAt) - Date.parse(b.startAt);
          }
          return Date.parse(b.startAt) - Date.parse(a.startAt);
        })
        .slice(0, 5);

  const matchedClients = !roleCanAccess(role, 'clients')
    ? []
    : !normalized
      ? data.clients.slice(0, 3)
      : data.clients
          .filter((c) => {
            const haystack = stripAccents(
              `${c.fullName} ${c.phoneE164} ${c.instagramHandle ?? ''} ${c.email ?? ''}`,
            );
            if (haystack.includes(normalized)) return true;
            if (digitsQuery.length >= 3) {
              return c.phoneE164.replace(/\D/g, '').includes(digitsQuery);
            }
            return false;
          })
          .slice(0, 5);

  const matchedServices = !normalized
    ? []
    : data.services
        .filter((s) => s.isActive)
        .filter((s) =>
          stripAccents(
            `${s.name} ${s.description} ${Math.round(s.priceCents / 100)}`,
          ).includes(normalized),
        )
        .slice(0, 5);

  const matchedInventory =
    !normalized || !roleCanAccess(role, 'inventory')
      ? []
      : data.inventory
          .filter((item) => item.isActive)
          .filter((item) =>
            stripAccents(`${item.name} ${item.sku} ${item.category}`).includes(normalized),
          )
          .slice(0, 4);

  const matchedStaff =
    !normalized || role === 'specialist'
      ? []
      : data.staff
          .filter((member) => member.isActive)
          .filter((member) =>
            stripAccents(`${member.name} ${member.roleTitle}`).includes(normalized),
          )
          .slice(0, 4);

  const allowedNav = getQuickNavTargets(role).filter((item) => item.visible);
  const navTokens = toSearchTokens(normalized);
  const matchedNav = !normalized
    ? allowedNav.slice(0, 5)
    : allowedNav
        .filter((item) => {
          const haystack = stripAccents(`${item.label} ${item.description} ${item.keywords}`);
          if (haystack.includes(normalized)) return true;
          const words = new Set(haystack.split(/[^a-z0-9]+/).filter(Boolean));
          return (
            navTokens.length > 0 &&
            navTokens.every((token) => words.has(token) || [...words].some((w) => w.startsWith(token)))
          );
        })
        .slice(0, 6);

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

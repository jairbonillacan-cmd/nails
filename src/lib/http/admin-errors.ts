import { NextResponse } from 'next/server';
import type { z } from 'zod';
import { ADMIN_PRIVATE_HEADERS } from './admin-headers';

export const ADMIN_ERROR_MESSAGES = {
  unauthenticated:
    'Tu sesión se cerró por seguridad. Inicia sesión nuevamente para continuar.',
  forbidden:
    'Esta acción no está disponible para tu perfil. Si la necesitas, pídela a la dueña del salón.',
  ownerOnly: 'Solo la dueña del salón puede realizar este cambio.',
  invalidBody:
    'No pudimos leer los datos enviados. Recarga la página e intenta de nuevo.',
  packagesUnavailable:
    'Los paquetes de sesiones todavía no están activados en esta cuenta. Muy pronto podrás crearlos aquí.',
} as const;

const RAW_ZOD_ENGLISH_RE =
  /^(?:Invalid|Too small|Too big|Expected|Required|Unrecognized|Number must|String must|Array must|BigInt must|Set must|Date must|Not a |Input |Value must|Must be)/i;

const RAW_TECHNICAL_TOKEN_RE =
  /\b(?:providerMessageId|messageId|phoneE164|staffMemberId|staffId|clientId|bookingId|serviceId|workflowId|notificationId|inactiveDays|depositClabe|depositAmountCents|YYYY-MM-DD|HH:mm|Supabase|Cloud API|Workflow|wa\.me)\b/i;

const ADMIN_FIELD_LABELS: Record<string, string> = {
  fullName: 'el nombre completo',
  clientName: 'el nombre de la clienta',
  name: 'el nombre',
  salonName: 'el nombre del salón',
  title: 'el título',
  phone: 'el número de WhatsApp',
  clientPhone: 'el número de WhatsApp',
  clientPhoneE164: 'el número de WhatsApp',
  phoneE164: 'el número de WhatsApp',
  whatsappNumber: 'el número de WhatsApp',
  toPhone: 'el número de WhatsApp',
  email: 'el correo electrónico',
  clientEmail: 'el correo electrónico',
  contactEmail: 'el correo electrónico de contacto',
  accountEmail: 'el correo de la cuenta',
  password: 'la contraseña',
  instagramHandle: 'el usuario de Instagram',
  clientInstagram: 'el usuario de Instagram',
  birthday: 'la fecha de cumpleaños',
  clientBirthday: 'la fecha de cumpleaños',
  serviceId: 'el servicio',
  extraServiceIds: 'los servicios adicionales',
  addonIds: 'los extras',
  staffId: 'la profesional',
  staffMemberId: 'la profesional',
  redirectStaffId: 'la profesional alternativa',
  clientId: 'la clienta',
  bookingId: 'la cita',
  packageId: 'el paquete',
  clientPackageId: 'el paquete de la clienta',
  itemId: 'el producto',
  inventoryItemId: 'el producto',
  categoryId: 'la categoría',
  category: 'la categoría',
  startAt: 'la fecha y hora',
  overrideDate: 'la fecha',
  startDate: 'la fecha inicial',
  endDate: 'la fecha final',
  untilDate: 'la fecha límite',
  desiredDate: 'la fecha deseada',
  from: 'la fecha inicial',
  to: 'la fecha final',
  startTime: 'la hora de inicio',
  endTime: 'la hora de fin',
  fixedStartTimes: 'los horarios fijos',
  durationMinutes: 'la duración',
  customDurationMinutes: 'la duración',
  extraMinutes: 'el tiempo extra',
  bufferBeforeMinutes: 'el tiempo de preparación',
  bufferAfterMinutes: 'el tiempo de limpieza',
  slotIntervalMinutes: 'el intervalo de horarios',
  slotHoldMinutes: 'el tiempo de apartado',
  minBookingNoticeMinutes: 'la anticipación mínima',
  offsetMinutes: 'el tiempo de envío',
  priceCents: 'el precio',
  customPriceCents: 'el precio personalizado',
  extraPriceCents: 'el precio extra',
  depositAmountCents: 'el monto del anticipo',
  amountCents: 'el monto',
  tipCents: 'la propina',
  commissionCents: 'la comisión',
  costCents: 'el costo',
  retailPriceCents: 'el precio de venta',
  openingFloatCents: 'el fondo inicial de caja',
  remainingBalanceCents: 'el saldo disponible',
  minSubtotalCents: 'el consumo mínimo',
  maxDiscountCents: 'el descuento máximo',
  subtotalCents: 'el subtotal',
  depositClabe: 'la CLABE bancaria',
  depositBankName: 'el nombre del banco',
  depositBeneficiary: 'el titular de la cuenta',
  depositAccountHolder: 'el titular de la cuenta',
  ownerPin: 'el PIN de dueña',
  code: 'el código',
  couponCode: 'el código promocional',
  discountValue: 'el descuento',
  discountPercent: 'el porcentaje de descuento',
  commissionPercent: 'el porcentaje de comisión',
  defaultCommissionPercent: 'la comisión predeterminada',
  retailCommissionPercent: 'la comisión por productos',
  totalSessions: 'el número de sesiones',
  validDays: 'la vigencia en días',
  touchUpDays: 'los días para retoque',
  maxBookingDaysAhead: 'los días máximos de anticipación',
  minCancelHours: 'las horas para cancelar',
  minRescheduleHours: 'las horas para reagendar',
  stampsRequired: 'los sellos necesarios',
  maxActiveBookingsPerClient: 'el límite de citas activas',
  noShowDepositThreshold: 'el límite de inasistencias',
  maxUses: 'el límite de usos',
  sku: 'la clave del producto',
  unit: 'la unidad de medida',
  stockQuantity: 'las existencias',
  minStockAlert: 'el mínimo de aviso',
  delta: 'el ajuste de existencias',
  quantity: 'la cantidad',
  description: 'la descripción',
  reason: 'el motivo',
  notes: 'las notas',
  clientNotes: 'las notas de la clienta',
  internalNotes: 'las notas internas',
  technicalNotes: 'las notas de servicio',
  bodyText: 'el mensaje',
  messageTemplate: 'el texto del mensaje',
  subjectTemplate: 'el asunto',
  templateName: 'el nombre del mensaje preaprobado',
  parameters: 'los datos del mensaje',
  splits: 'las formas de pago',
  method: 'la forma de pago',
  paymentMethod: 'la forma de pago',
  entryType: 'el tipo de movimiento',
  expenseCategories: 'las categorías de gasto',
  channels: 'los canales de envío',
  rules: 'los horarios',
  weekdays: 'los días de la semana',
  dayOfMonth: 'el día del mes',
  whatsappMonthlyQuota: 'el límite mensual de WhatsApp',
  imageUrl: 'la imagen',
  logoUrl: 'el logotipo',
  coverImageUrl: 'la imagen de portada',
  avatarUrl: 'la foto de perfil',
  mapsUrl: 'el enlace de Google Maps',
  instagramUrl: 'el enlace de Instagram',
  googleReviewUrl: 'el enlace de reseñas de Google',
  status: 'el estado',
  period: 'el período',
  role: 'el perfil de acceso',
  roleTitle: 'el puesto',
  bookingSlug: 'el enlace web',
  slug: 'el enlace web',
};

function capitalizeFirst(value: string): string {
  if (!value) return value;
  return `${value[0]?.toUpperCase() ?? ''}${value.slice(1)}`;
}

function isPlainSpanishMessage(message: string): boolean {
  const clean = message.trim();
  if (!clean) return false;
  if (RAW_ZOD_ENGLISH_RE.test(clean)) return false;
  if (RAW_TECHNICAL_TOKEN_RE.test(clean)) return false;
  return true;
}

function findFieldKey(path: readonly PropertyKey[]): string | null {
  for (let i = path.length - 1; i >= 0; i -= 1) {
    const part = path[i];
    if (typeof part === 'string' && part in ADMIN_FIELD_LABELS) {
      return part;
    }
  }
  for (let i = path.length - 1; i >= 0; i -= 1) {
    const part = path[i];
    if (typeof part === 'string' && part.length > 0) {
      return part;
    }
  }
  return null;
}

function unitSuffixForField(fieldKey: string | null): string {
  if (!fieldKey) return '';
  if (fieldKey.endsWith('Minutes')) return ' minutos';
  if (fieldKey.endsWith('Percent')) return '%';
  if (fieldKey.endsWith('Hours')) return ' horas';
  if (fieldKey.endsWith('Days') || fieldKey === 'maxBookingDaysAhead') return ' días';
  return '';
}

function formatNumberBound(value: number | bigint, fieldKey: string | null): string {
  const num = Number(value);
  if (fieldKey?.endsWith('Cents')) {
    const pesos = Math.round(num / 100);
    return `$${pesos.toLocaleString('es-MX')}`;
  }
  return `${num.toLocaleString('es-MX')}${unitSuffixForField(fieldKey)}`;
}

function unwrapPrimaryIssue(error: z.ZodError): z.core.$ZodIssue | undefined {
  const first = error.issues[0];
  if (!first) return undefined;
  if (first.code === 'invalid_union' && Array.isArray(first.errors) && first.errors.length > 0) {
    for (const branch of first.errors) {
      const candidate = branch.find((item) => item.path.length > 0) ?? branch[0];
      if (candidate && isPlainSpanishMessage(candidate.message)) {
        return candidate;
      }
    }
    const firstBranchIssue = first.errors[0]?.[0];
    if (firstBranchIssue) return firstBranchIssue;
  }
  return first;
}

export function formatAdminValidationError(
  error: z.ZodError,
  fallback = 'Revisa los datos ingresados e intenta de nuevo.',
): string {
  const issue = unwrapPrimaryIssue(error);
  if (!issue) return fallback;

  if (isPlainSpanishMessage(issue.message)) {
    return issue.message.trim();
  }

  const fieldKey = findFieldKey(issue.path);
  const label = fieldKey ? (ADMIN_FIELD_LABELS[fieldKey] ?? null) : null;
  const capLabel = label ? capitalizeFirst(label) : null;

  if (issue.code === 'invalid_format') {
    if (issue.format === 'email') {
      return 'Escribe un correo electrónico válido (por ejemplo: hola@tusalon.com).';
    }
    if (issue.format === 'url') {
      return 'Escribe un enlace web válido que empiece con https://.';
    }
    if (fieldKey && (fieldKey.includes('Date') || fieldKey === 'from' || fieldKey === 'to')) {
      return 'Elige una fecha válida.';
    }
    if (fieldKey && fieldKey.includes('Time')) {
      return 'Elige una hora válida (por ejemplo: 10:00).';
    }
    return label ? `Revisa ${label}: el formato no es válido.` : fallback;
  }

  if (issue.code === 'too_small') {
    const min = Number(issue.minimum);
    if (issue.origin === 'string') {
      if (min <= 1) {
        return label ? `Completa ${label} para continuar.` : fallback;
      }
      return capLabel
        ? `${capLabel} debe tener al menos ${min} caracteres.`
        : `Escribe al menos ${min} caracteres.`;
    }
    if (issue.origin === 'array') {
      return label
        ? `Agrega al menos ${min} opción en ${label}.`
        : 'Agrega al menos un elemento para continuar.';
    }
    if (issue.origin === 'number' || issue.origin === 'int') {
      if (min === 0 && issue.inclusive) {
        return capLabel
          ? `${capLabel} no puede ser negativo.`
          : 'El monto o cantidad no puede ser negativo.';
      }
      if (min === 0 && !issue.inclusive) {
        const zeroBound = fieldKey?.endsWith('Cents') ? '$0' : '0';
        return capLabel
          ? `${capLabel} debe ser mayor a ${zeroBound}.`
          : `Escribe un valor mayor a ${zeroBound}.`;
      }
      const bound = formatNumberBound(issue.minimum, fieldKey);
      return capLabel
        ? `${capLabel} debe ser de al menos ${bound}.`
        : `El valor mínimo permitido es ${bound}.`;
    }
    return label ? `Completa ${label} correctamente.` : fallback;
  }

  if (issue.code === 'too_big') {
    const max = Number(issue.maximum);
    if (issue.origin === 'string') {
      return capLabel
        ? `${capLabel} es demasiado largo (máximo ${max} caracteres).`
        : `El texto es demasiado largo (máximo ${max} caracteres).`;
    }
    if (issue.origin === 'array') {
      return label
        ? `Puedes agregar como máximo ${max} elementos en ${label}.`
        : `Solo se permiten hasta ${max} elementos.`;
    }
    if (issue.origin === 'number' || issue.origin === 'int') {
      const bound = formatNumberBound(issue.maximum, fieldKey);
      return capLabel
        ? `${capLabel} no puede ser mayor a ${bound}.`
        : `El valor máximo permitido es ${bound}.`;
    }
    return label ? `${capLabel} supera el límite permitido.` : fallback;
  }

  if (issue.code === 'invalid_type' || issue.code === 'invalid_value') {
    if (label) {
      return `Revisa ${label} e intenta de nuevo.`;
    }
    return fallback;
  }

  if (issue.code === 'unrecognized_keys') {
    return fallback;
  }

  return label ? `Revisa ${label} e intenta de nuevo.` : fallback;
}

export async function parseAdminJsonBody(
  request: Request,
  headers: Record<string, string> = ADMIN_PRIVATE_HEADERS,
): Promise<{ ok: true; data: unknown } | { ok: false; response: NextResponse }> {
  try {
    const data = (await request.json()) as unknown;
    return { ok: true, data };
  } catch {
    return {
      ok: false,
      response: NextResponse.json(
        { error: ADMIN_ERROR_MESSAGES.invalidBody },
        { status: 400, headers },
      ),
    };
  }
}

export function humanizeExternalProviderError(
  rawMessage: string | null | undefined,
  provider: 'whatsapp' | 'meta' | 'sms' | 'email',
): string {
  const raw = (rawMessage ?? '').trim();
  const lower = raw.toLowerCase();

  if (provider === 'whatsapp' || provider === 'meta') {
    if (lower.includes('131030') || lower.includes('allowed list')) {
      return 'Este número todavía no está autorizado para pruebas en WhatsApp. Agrégalo en tu cuenta de WhatsApp Business o abre WhatsApp directo.';
    }
    if (
      lower.includes('131047') ||
      lower.includes('re-engagement') ||
      lower.includes('ventana de 24') ||
      lower.includes('ventana de atención')
    ) {
      return 'Pasaron más de 24 horas desde el último mensaje de la clienta. Elige un mensaje preaprobado o abre WhatsApp directo.';
    }
    if (
      lower.includes('131026') ||
      lower.includes('undeliverable') ||
      lower.includes('not a valid whatsapp')
    ) {
      return 'Este número no pudo recibir el mensaje en WhatsApp. Verifica que tenga WhatsApp activo.';
    }
    if (
      lower.includes('132000') ||
      lower.includes('132001') ||
      lower.includes('132005') ||
      lower.includes('132012') ||
      (lower.includes('template') && !lower.includes('plantilla'))
    ) {
      return 'El mensaje preaprobado aún no está activo o le faltan datos. Revisa tus mensajes en Conexión o abre WhatsApp directo.';
    }
    if (
      lower.includes('190') ||
      lower.includes('oauthexception') ||
      lower.includes('access token') ||
      lower.includes('expired') ||
      lower.includes('whatsapp_access_token') ||
      lower.includes('whatsapp_phone_number_id') ||
      lower.includes('http 401') ||
      lower.includes('http 403')
    ) {
      return 'La conexión con WhatsApp necesita renovarse. Pide a soporte revisar las credenciales del salón.';
    }
    if (
      lower.includes('130429') ||
      lower.includes('131048') ||
      lower.includes('131056') ||
      lower.includes('rate limit') ||
      lower.includes('http 429')
    ) {
      return 'WhatsApp limitó temporalmente los envíos. Espera unos minutos e intenta de nuevo.';
    }
    if (lower.includes('cuota mensual') || lower.includes('límite mensual')) {
      return 'Alcanzaste tu límite de mensajes automáticos de este mes. Aún puedes abrir WhatsApp directo para seguir escribiendo sin costo.';
    }
    return provider === 'meta'
      ? 'No pudimos comprobar la conexión con WhatsApp en este momento. Intenta de nuevo en unos minutos.'
      : 'No pudimos enviar el mensaje automático por WhatsApp. Puedes abrir el chat directo para enviarlo desde tu teléfono.';
  }

  if (provider === 'sms') {
    return 'No pudimos enviar el mensaje de texto en este momento. Intenta de nuevo o avisa a la clienta por WhatsApp.';
  }

  return 'No pudimos enviar el correo en este momento. Intenta de nuevo en unos minutos.';
}

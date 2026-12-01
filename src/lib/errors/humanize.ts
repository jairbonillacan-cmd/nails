import type { z } from 'zod';

export const HUMAN_DEFAULT_FALLBACK =
  'No pudimos completar la acción en este momento. Intenta de nuevo en unos segundos.';

export type ExternalErrorProvider = 'whatsapp' | 'meta' | 'sms' | 'email';

export interface HumanizeHttpOptions {
  readonly action?: 'request' | 'download';
  readonly retryAfterSeconds?: number;
  readonly fallback?: string;
}

const RAW_ENGLISH_START_RE =
  /^(?:Invalid|Too small|Too big|Expected|Required|Unrecognized|Number must|String must|Array must|BigInt must|Set must|Date must|Not a |Input |Value must|Must be|Cannot |Could not |Failed |Unexpected |Unauthorized|Forbidden|Bad Request|Not Found|Method Not Allowed|Conflict|Too Many Requests|Internal Server Error|Bad Gateway|Service Unavailable|Gateway Timeout|Error:|TypeError|SyntaxError|RangeError|ReferenceError|TimeoutError|AbortError|NetworkError|DOMException|Outbox |Supabase |Postgres|PostgREST|Duplicate key|null value in column|new row for relation|insert or update on table|update or delete on table|permission denied|relation |column )/i;

const FORBIDDEN_TECHNICAL_RE =
  /\b(?:Supabase|PostgREST|PGRST\d*|Postgres|PostgreSQL|Cloudflare|R2|JSON|HTTP|HTTPS|MIME|base64|OAuth|OAuthException|CSRF|AES-GCM|JWT|CORS|SQL|RPC|CSV|ARCO|slug|Coexistence|webhook|webhooks|Owner|UUID|slot|slots|override|overrides|token|tokens|API|fallback|workflow|workflows|outbox|no-show|check-in|providerMessageId|messageId|phoneE164|clientPhoneE164|notificationEmail|staffMemberId|staffId|redirectStaffId|preferredStaffId|clientId|bookingId|serviceId|extraServiceIds|addonIds|workflowId|notificationId|threadId|packageId|clientPackageId|inventoryItemId|itemId|categoryId|inactiveDays|depositClabe|depositAmountCents|subtotalCents|priceCents|customPriceCents|extraPriceCents|amountCents|tipCents|commissionCents|costCents|retailPriceCents|openingFloatCents|remainingBalanceCents|minSubtotalCents|maxDiscountCents|startAt|newStartAt|overrideDate|desiredDate|untilDate|manageToken|sessionToken|sessionId|waitlistOfferToken|WHATSAPP_ACCESS_TOKEN|WHATSAPP_PHONE_NUMBER_ID|WHATSAPP_BUSINESS_ACCOUNT_ID|WHATSAPP_VERIFY_TOKEN|WHATSAPP_APP_SECRET|GOOGLE_CLIENT_ID|GOOGLE_CLIENT_SECRET|GOOGLE_WEBHOOK_TOKEN|GOOGLE_TOKEN_ENCRYPTION_KEY|MERCADOPAGO_WEBHOOK_SECRET|MERCADOPAGO_ACCESS_TOKEN|CRON_SECRET|ADMIN_SESSION_SECRET|CLIENT_SESSION_SECRET|RESEND_API_KEY|es_MX|smb_message_echoes)\b|E\.164|wa\.me|Cloud\s+API|Graph\s+API|Gift\s+Card|\(Owner\)|YYYY-MM-DD|HH:mm|data\s+URL|\{\{[^}]*\}\}|(?:#|\(#)13\d{4}\b|\b[a-z0-9]+_[a-z0-9_]+\b|\b[A-Z0-9]{2,}_[A-Z0-9_]+\b/i;

const FORBIDDEN_SPANISH_PHRASE_RE =
  /(?:solicitud\s+json\s+inv[aá]lida|solicitud\s+inv[aá]lida\.?$|par[aá]metros\s+de\s+(?:rango|disponibilidad|consulta)\s+inv[aá]lidos|^\s*no\s+autorizado\.?\s*$|^\s*no\s+autenticado\.?\s*$|^\s*permisos\s+insuficientes\.?\s*$|^\s*acceso\s+denegado\.?\s*$|firma\s+binaria|mal\s+formado|intercambio\s+oauth|secreto\s+de\s+firma)/i;

const FIELD_LABELS: Record<string, string> = {
  id: 'el registro seleccionado',
  kind: 'el tipo de operación',
  action: 'la acción solicitada',
  mode: 'el modo de envío',
  event: 'el tipo de prueba',
  patch: 'los cambios enviados',
  data: 'los datos enviados',
  fullName: 'el nombre completo',
  clientName: 'el nombre de la clienta',
  contactName: 'el nombre de contacto',
  recipientName: 'el nombre de quien recibe',
  name: 'el nombre',
  salonName: 'el nombre del salón',
  title: 'el título',
  tagline: 'la frase principal',
  caption: 'la descripción de la foto',
  bio: 'la presentación',
  question: 'la pregunta frecuente',
  answer: 'la respuesta',
  phone: 'el número de WhatsApp',
  clientPhone: 'el número de WhatsApp',
  clientPhoneE164: 'el número de WhatsApp',
  phoneE164: 'el número de WhatsApp',
  whatsappNumber: 'el número de WhatsApp',
  toPhone: 'el número de WhatsApp',
  email: 'el correo electrónico',
  clientEmail: 'el correo electrónico',
  contactEmail: 'el correo electrónico de contacto',
  notificationEmail: 'el correo para avisos',
  accountEmail: 'el correo de la cuenta',
  password: 'la contraseña',
  instagramHandle: 'el usuario de Instagram',
  clientInstagram: 'el usuario de Instagram',
  sisterStudioHandle: 'la cuenta hermana de Instagram',
  birthday: 'la fecha de cumpleaños',
  clientBirthday: 'la fecha de cumpleaños',
  address: 'la dirección del salón',
  city: 'la ciudad',
  timezone: 'la zona horaria',
  currency: 'la moneda',
  serviceId: 'el servicio',
  rewardServiceId: 'el servicio de recompensa',
  serviceIds: 'los servicios asignados',
  extraServiceIds: 'los servicios adicionales',
  addonIds: 'los extras',
  extraItem: 'el producto adicional',
  starterService: 'el servicio inicial',
  staffId: 'la profesional',
  newStaffId: 'la profesional',
  preferredStaffId: 'la profesional preferida',
  tipStaffId: 'la profesional que recibe la propina',
  staffMemberId: 'la profesional',
  redirectStaffId: 'la profesional alternativa',
  clientId: 'la clienta',
  bookingId: 'la cita',
  threadId: 'la conversación',
  packageId: 'el paquete',
  clientPackageId: 'el paquete de la clienta',
  redeemClientPackageId: 'el paquete de sesiones',
  itemId: 'el producto',
  inventoryItemId: 'el producto',
  newItem: 'el nuevo producto',
  updateItem: 'los datos del producto',
  categoryId: 'la categoría',
  category: 'la categoría',
  startAt: 'la fecha y hora',
  newStartAt: 'el nuevo horario',
  overrideDate: 'la fecha',
  startDate: 'la fecha inicial',
  endDate: 'la fecha final',
  untilDate: 'la fecha límite',
  desiredDate: 'la fecha deseada',
  expiresAt: 'la fecha de vigencia',
  from: 'la fecha inicial',
  to: 'la fecha final',
  year: 'el año',
  days: 'el número de días',
  limit: 'el límite de resultados',
  startTime: 'la hora de inicio',
  endTime: 'la hora de fin',
  fixedStartTimes: 'los horarios fijos',
  preferredWindow: 'el horario preferido',
  dayOfWeek: 'el día de la semana',
  weekdays: 'los días de la semana',
  dayOfMonth: 'el día del mes',
  frequency: 'la frecuencia',
  recurrence: 'la repetición de citas',
  intervalWeeks: 'las semanas entre cada cita',
  count: 'el número de citas',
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
  paymentMode: 'la forma de anticipo',
  depositClabe: 'la CLABE bancaria',
  depositBankName: 'el nombre del banco',
  depositBeneficiary: 'el titular de la cuenta',
  depositAccountHolder: 'el titular de la cuenta',
  depositInstructions: 'las indicaciones para el anticipo',
  ownerPin: 'el PIN de dueña',
  code: 'el código',
  couponCode: 'el código promocional',
  discountType: 'el tipo de beneficio',
  discountValue: 'el descuento',
  discountPercent: 'el porcentaje de descuento',
  rewardType: 'el tipo de recompensa',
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
  sku: 'el código interno del producto',
  unit: 'la unidad de medida',
  stockQuantity: 'las existencias',
  minStockAlert: 'el mínimo de aviso',
  delta: 'el ajuste de existencias',
  quantity: 'la cantidad',
  description: 'la descripción',
  reason: 'el motivo',
  cancellationReason: 'el motivo de cancelación',
  publicNote: 'el aviso para clientas',
  note: 'la nota',
  notes: 'las notas',
  reference: 'la referencia del pago',
  comment: 'el comentario',
  rating: 'la calificación',
  clientNotes: 'las notas de la clienta',
  internalNotes: 'las notas internas',
  technicalNotes: 'las notas de servicio',
  cancellationPolicyText: 'la política de cancelación',
  bookingInstructionsText: 'las indicaciones de llegada',
  bodyText: 'el mensaje',
  messagePreview: 'el texto del mensaje',
  messageTemplate: 'el texto del mensaje',
  subjectTemplate: 'el asunto',
  templateName: 'el nombre del mensaje preaprobado',
  triggerKey: 'el tipo de aviso automático',
  workflowId: 'el aviso automático',
  notificationId: 'el recordatorio',
  parameters: 'los datos del mensaje',
  buttonAction: 'la respuesta del botón',
  splits: 'las formas de pago',
  method: 'la forma de pago',
  paymentMethod: 'la forma de pago',
  channel: 'el canal de envío',
  channels: 'los canales de envío',
  entryType: 'el tipo de movimiento',
  expenseCategories: 'las categorías de gasto',
  defaultPeriod: 'el período predeterminado',
  closeSummary: 'el resumen de corte',
  cajaConfig: 'la configuración de caja',
  rules: 'los horarios',
  whatsappMonthlyQuota: 'el límite mensual de WhatsApp',
  imageUrl: 'la imagen',
  inspoPhotoUrl: 'la foto de inspiración',
  paymentProofUrl: 'el comprobante de anticipo',
  proofDeliveryMethod: 'la forma de entrega del comprobante',
  logoUrl: 'el logotipo',
  coverImageUrl: 'la imagen de portada',
  heroImageDesktopUrl: 'la foto principal para computadora',
  heroImageMobileUrl: 'la foto principal para celular',
  avatarUrl: 'la foto de perfil',
  mapsUrl: 'el enlace de Google Maps',
  instagramUrl: 'el enlace de Instagram',
  googleReviewUrl: 'el enlace de reseñas de Google',
  destinationCalendarId: 'el calendario de destino',
  conflictCalendarIds: 'los calendarios a revisar',
  status: 'el estado',
  filter: 'el filtro',
  q: 'la búsqueda',
  period: 'el período',
  role: 'el perfil de acceso',
  roleTitle: 'el puesto',
  displayOrder: 'el orden en la lista',
  bookingSlug: 'el enlace web',
  slug: 'el enlace web',
  serviceSlug: 'el servicio',
  staffSlug: 'la profesional',
  privacyConsentAccepted: 'la aceptación del aviso de privacidad',
  privacyPolicyVersion: 'la versión del aviso de privacidad',
  loyaltyProgram: 'el programa de lealtad',
  landingContent: 'el contenido de tu página',
  heroEyebrow: 'el subtítulo superior',
  heroTitle: 'el título de portada',
  heroSubtitle: 'la descripción de portada',
  heroPrimaryCta: 'el botón principal',
  heroSecondaryCta: 'el botón secundario',
  aboutTitle: 'el título de presentación',
  aboutBody: 'el texto de presentación',
  marqueeItems: 'las frases destacadas',
  menuTitle: 'el título del menú',
  menuBannerText: 'el aviso del menú',
  creationsTitle: 'el título de galería',
  creationsSubtitle: 'el subtítulo de galería',
  reviewsTitle: 'el título de reseñas',
  reviewsSubtitle: 'el subtítulo de reseñas',
  teamTitle: 'el título de equipo',
  teamSubtitle: 'el subtítulo de equipo',
  connectTitle: 'el título de redes',
  connectSubtitle: 'el subtítulo de redes',
  faqTitle: 'el título de preguntas frecuentes',
  faqSubtitle: 'el subtítulo de preguntas frecuentes',
  customFaqs: 'las preguntas frecuentes',
  visitTitle: 'el título de ubicación',
  visitHoursDays: 'los días de atención',
  visitHoursText: 'el horario visible',
  brandAccentLight: 'el color principal en modo claro',
  brandAccentDark: 'el color principal en modo oscuro',
  defaultPublicMode: 'el modo visual de tu página',
  defaultAdminMode: 'el modo visual del panel',
  cornerStyle: 'el estilo de bordes',
  publicPalette: 'la paleta de tu página',
  defaultBookingLayout: 'la vista inicial de reservas',
  enabledBookingLayouts: 'las vistas de reservas activas',
  serviceMode: 'la modalidad de atención',
  businessType: 'el giro del salón',
  teamSizeTier: 'el tamaño del equipo',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isZodErrorLike(value: unknown): value is z.ZodError {
  return (
    typeof value === 'object' &&
    value !== null &&
    'issues' in value &&
    Array.isArray((value as { issues?: unknown }).issues)
  );
}

function capitalizeFirst(value: string): string {
  if (!value) return value;
  return `${value[0]?.toUpperCase() ?? ''}${value.slice(1)}`;
}

function softenSpanishJargon(text: string): string {
  return text
    .replace(/\bGift\s+Cards\b/gi, 'tarjetas de regalo')
    .replace(/\bGift\s+Card\b/gi, 'tarjeta de regalo')
    .replace(/plantillas\s+oficiales\s+de\s+Meta/gi, 'mensajes preaprobados de WhatsApp')
    .replace(/plantillas\s+con\s+Meta/gi, 'mensajes preaprobados de WhatsApp')
    .replace(/plantilla\s+aprobada/gi, 'mensaje preaprobado')
    .replace(/\bplantillas\b/gi, 'mensajes preaprobados')
    .replace(/\bplantilla\b/gi, 'mensaje preaprobado')
    .replace(/el\s+reporte\s+CSV/gi, 'el archivo para Excel')
    .replace(/\breporte\s+CSV\b/gi, 'archivo para Excel')
    .replace(/ventana\s+laboral/gi, 'horario de atención')
    .replace(/enlace\s+HTTPS\s+v[aá]lido/gi, 'enlace seguro')
    .replace(/\s*\(Owner\)/gi, '');
}

function isCleanSpanishMessage(message: string): boolean {
  const clean = message.trim();
  if (clean.length < 3) return false;
  if (RAW_ENGLISH_START_RE.test(clean)) return false;
  if (FORBIDDEN_TECHNICAL_RE.test(clean)) return false;
  if (FORBIDDEN_SPANISH_PHRASE_RE.test(clean)) return false;
  if (/<\/?[a-z][\s\S]*>/i.test(clean)) return false;
  return true;
}

function sanitizeFallback(fallback?: string): string {
  if (!fallback) return HUMAN_DEFAULT_FALLBACK;
  const softened = softenSpanishJargon(fallback.trim());
  return isCleanSpanishMessage(softened) ? softened : HUMAN_DEFAULT_FALLBACK;
}

function translateKnownTechnicalMessage(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();

  if (lower === 'skipped_cascade') {
    return 'No fue necesario enviarlo porque la clienta ya había confirmado su asistencia.';
  }
  if (lower === 'manual_admin_cancel' || lower === 'canceled_by_admin') {
    return 'Envío cancelado manualmente desde el panel.';
  }
  if (lower === 'booking_already_completed') {
    return 'La cita ya estaba completada, por lo que no se envió este aviso.';
  }
  if (lower === 'booking_not_completed') {
    return 'La cita aún no estaba completada al momento del envío.';
  }
  if (lower === 'already_invited_touchup') {
    return 'Ya se había enviado una invitación de retoque a esta clienta.';
  }
  if (lower === 'outbox dispatch failed' || lower.includes('encolar evento outbox')) {
    return 'No pudimos programar el aviso automático en este momento. Intenta de nuevo.';
  }
  if (lower === 'profile_unavailable' || lower === 'profile_invalid') {
    return 'No pudimos cargar tu perfil en este momento. Intenta de nuevo.';
  }

  if (
    lower === 'aborted' ||
    lower === 'aborterror' ||
    lower.includes('operation was aborted') ||
    lower === 'solicitud cancelada.' ||
    lower === 'solicitud cancelada'
  ) {
    return 'Solicitud cancelada.';
  }

  if (
    lower.includes('timed out') ||
    lower.includes('timeouterror') ||
    lower.includes('etimedout') ||
    lower === 'timeout'
  ) {
    return 'La solicitud tardó demasiado en responder. Revisa tu conexión e intenta de nuevo.';
  }

  if (
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('network request failed') ||
    lower.includes('fetch failed') ||
    lower.includes('load failed') ||
    lower.includes('econnrefused') ||
    lower.includes('enotfound')
  ) {
    return 'Error de conexión. Revisa tu internet e intenta de nuevo.';
  }

  if (
    /solicitud\s+json\s+inv[aá]lida/i.test(trimmed) ||
    lower === 'json inválido' ||
    lower === 'payload json inválido' ||
    lower.includes('unexpected token') ||
    lower.includes('is not valid json') ||
    lower.includes('json.parse')
  ) {
    return 'No pudimos leer los datos enviados. Recarga la página e intenta de nuevo.';
  }

  if (
    /^\s*(?:no\s+autorizado|no\s+autenticado|unauthorized)\.?\s*$/i.test(trimmed) ||
    lower.includes('jwt expired') ||
    lower.includes('invalid jwt')
  ) {
    return 'Tu sesión se cerró por seguridad. Inicia sesión nuevamente para continuar.';
  }

  if (
    /^\s*(?:permisos\s+insuficientes|acceso\s+denegado|forbidden)\.?\s*$/i.test(trimmed)
  ) {
    return 'Esta acción no está disponible para tu perfil. Si la necesitas, pídela a la dueña del salón.';
  }

  if (
    lower.includes('131047') ||
    lower.includes('re-engagement') ||
    lower.includes('ventana de 24') ||
    lower.includes('ventana de atención')
  ) {
    return 'Pasaron más de 24 horas desde el último mensaje de la clienta. Elige un mensaje preaprobado o abre WhatsApp directo.';
  }

  if (lower.includes('131030') || lower.includes('allowed list')) {
    return 'Este número todavía no está autorizado para pruebas en WhatsApp. Agrégalo en tu cuenta de WhatsApp Business o abre WhatsApp directo.';
  }

  if (
    lower.includes('131026') ||
    lower.includes('undeliverable') ||
    lower.includes('not a valid whatsapp')
  ) {
    return 'Este número no pudo recibir el mensaje en WhatsApp. Verifica que tenga WhatsApp activo.';
  }

  if (
    lower.includes('promotional') ||
    lower.includes('incorrect_category') ||
    lower.includes('tag_content_mismatch')
  ) {
    return 'WhatsApp pidió ajustar la categoría de este mensaje preaprobado. Pide apoyo a soporte.';
  }

  if (lower.includes('abusive_content') || lower.includes('scam')) {
    return 'WhatsApp bloqueó este mensaje preaprobado por políticas de contenido. Revisa el texto con soporte.';
  }

  if (
    lower.includes('132000') ||
    lower.includes('132001') ||
    lower.includes('132005') ||
    lower.includes('132012') ||
    lower === 'invalid_format' ||
    (lower.includes('template') && !lower.includes('mensaje'))
  ) {
    return 'El mensaje preaprobado aún no está activo o le faltan datos. Revisa Conexión o abre WhatsApp directo.';
  }

  if (
    lower.includes('whatsapp_access_token') ||
    lower.includes('whatsapp_phone_number_id') ||
    lower.includes('whatsapp_business_account_id') ||
    lower.includes('oauthexception') ||
    lower.includes('access token') ||
    lower.includes('meta graph api') ||
    lower.includes('cloud api')
  ) {
    return 'La conexión con WhatsApp necesita revisarse. Pide a soporte verificar las credenciales del salón.';
  }

  if (
    lower.includes('130429') ||
    lower.includes('131048') ||
    lower.includes('131056') ||
    lower.includes('rate limit') ||
    lower.includes('too many requests')
  ) {
    return 'Demasiados envíos seguidos. Espera unos minutos e intenta de nuevo.';
  }

  if (
    lower.includes('duplicate key value') ||
    lower.includes('unique constraint') ||
    lower.includes('23505')
  ) {
    return 'Ya existe un registro con esos mismos datos. Verifica que no esté repetido.';
  }

  if (lower.includes('foreign key constraint') || lower.includes('23503')) {
    return 'No se puede modificar o eliminar este registro porque tiene movimientos o citas asociadas.';
  }

  if (lower.includes('invalid input syntax for type uuid') || lower.includes('22p02')) {
    return 'No pudimos identificar ese registro. Actualiza la página e intenta de nuevo.';
  }

  if (
    lower.includes('row-level security') ||
    lower.includes('permission denied for') ||
    lower.includes('42501')
  ) {
    return 'Esta acción no está disponible para tu perfil.';
  }

  if (
    lower.includes('cloudflare r2') ||
    lower.includes('firma binaria') ||
    lower.includes('magic_byte') ||
    lower.includes('mime') ||
    lower.includes('base64') ||
    lower.includes('data url')
  ) {
    return 'No pudimos procesar esa imagen. Sube una foto clara desde tu galería o cámara.';
  }

  if (lower.includes('ruta de archivo inválida')) {
    return 'No encontramos ese archivo o imagen. Intenta subirlo nuevamente.';
  }

  if (
    lower.includes('oauth') ||
    lower.includes('csrf') ||
    lower.includes('aes-gcm') ||
    lower.includes('google_client_id') ||
    lower.includes('google_token_encryption_key')
  ) {
    return 'No pudimos completar la conexión con Google Calendar. Intenta conectarlo de nuevo desde Conexiones.';
  }

  if (
    lower.includes('yyyy-mm-dd') ||
    /par[aá]metros\s+de\s+rango\s+inv[aá]lidos/i.test(trimmed) ||
    /par[aá]metros\s+de\s+disponibilidad\s+inv[aá]lidos/i.test(trimmed)
  ) {
    return 'Elige fechas válidas en el calendario e intenta de nuevo.';
  }

  if (lower.includes('serviceid es requerido')) {
    return 'Elige un servicio para consultar los horarios disponibles.';
  }

  if (lower.includes('falta especificar staffid')) {
    return 'Elige a la profesional antes de continuar.';
  }

  return null;
}

function findFieldKey(path: readonly PropertyKey[]): string | null {
  for (let i = path.length - 1; i >= 0; i -= 1) {
    const part = path[i];
    if (typeof part === 'string' && part in FIELD_LABELS) {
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
  if (fieldKey === 'intervalWeeks') return ' semanas';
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

interface UnwrappedIssue {
  readonly issue: z.core.$ZodIssue;
  readonly fullPath: readonly PropertyKey[];
}

function unwrapIssueRecursive(
  issue: z.core.$ZodIssue,
  prefixPath: readonly PropertyKey[],
  depth: number,
): UnwrappedIssue {
  const combinedPath =
    prefixPath.length > 0 && issue.path.length > 0 && prefixPath[0] === issue.path[0]
      ? issue.path
      : [...prefixPath, ...issue.path];

  if (
    depth < 6 &&
    issue.code === 'invalid_union' &&
    Array.isArray(issue.errors) &&
    issue.errors.length > 0
  ) {
    const candidates: UnwrappedIssue[] = [];
    for (const branch of issue.errors) {
      if (!Array.isArray(branch) || branch.length === 0) continue;
      const preferred = branch.find((item) => item.path.length > 0) ?? branch[0];
      if (preferred) {
        candidates.push(unwrapIssueRecursive(preferred, combinedPath, depth + 1));
      }
    }

    for (const candidate of candidates) {
      const softened = softenSpanishJargon(candidate.issue.message.trim());
      if (isCleanSpanishMessage(softened)) {
        return candidate;
      }
    }

    let best: UnwrappedIssue | undefined = candidates[0];
    for (const candidate of candidates) {
      if (!best || candidate.fullPath.length > best.fullPath.length) {
        best = candidate;
      }
    }
    if (best) return best;
  }

  return { issue, fullPath: combinedPath };
}

export function humanizeZodError(
  error: z.ZodError,
  fallback = 'Revisa los datos ingresados e intenta de nuevo.',
): string {
  const safeFallback = sanitizeFallback(fallback);
  const first = error.issues[0];
  if (!first) return safeFallback;

  const { issue, fullPath } = unwrapIssueRecursive(first, [], 0);
  const translatedCustom = translateKnownTechnicalMessage(issue.message);
  if (translatedCustom) return translatedCustom;

  const softenedCustom = softenSpanishJargon(issue.message.trim());
  if (isCleanSpanishMessage(softenedCustom)) {
    return softenedCustom;
  }

  const fieldKey = findFieldKey(fullPath);
  const label = fieldKey ? (FIELD_LABELS[fieldKey] ?? null) : null;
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
    return label ? `Revisa ${label}: el formato no es válido.` : safeFallback;
  }

  if (issue.code === 'too_small') {
    const min = Number(issue.minimum);
    if (issue.origin === 'string') {
      if (min <= 1) {
        return label ? `Completa ${label} para continuar.` : safeFallback;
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
    return label ? `Completa ${label} correctamente.` : safeFallback;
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
    return capLabel ? `${capLabel} supera el límite permitido.` : safeFallback;
  }

  if (issue.code === 'invalid_type' || issue.code === 'invalid_value') {
    return label ? `Revisa ${label} e intenta de nuevo.` : safeFallback;
  }

  if (issue.code === 'unrecognized_keys') {
    return safeFallback;
  }

  return label ? `Revisa ${label} e intenta de nuevo.` : safeFallback;
}

export function humanizeProviderError(
  rawMessage: string | null | undefined,
  provider: ExternalErrorProvider,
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
      (lower.includes('template') && !lower.includes('mensaje'))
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
      lower.includes('whatsapp_business_account_id') ||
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

export function humanizeError(
  input: unknown,
  fallback = HUMAN_DEFAULT_FALLBACK,
): string {
  if (isZodErrorLike(input)) {
    return humanizeZodError(input, fallback);
  }

  let raw = '';
  if (typeof input === 'string') {
    raw = input;
  } else if (input instanceof Error) {
    raw = input.message;
  } else if (isRecord(input)) {
    if (typeof input.error === 'string') {
      raw = input.error;
    } else if (typeof input.message === 'string') {
      raw = input.message;
    }
  }

  const trimmed = raw.trim();
  if (!trimmed) {
    return sanitizeFallback(fallback);
  }

  const known = translateKnownTechnicalMessage(trimmed);
  if (known) return known;

  const softened = softenSpanishJargon(trimmed);
  if (isCleanSpanishMessage(softened)) {
    return softened;
  }

  return sanitizeFallback(fallback);
}

function statusFallbackMessage(
  status: number,
  action: 'request' | 'download',
): string {
  if (status === 401) {
    return 'Tu sesión se cerró por seguridad. Inicia sesión nuevamente para continuar.';
  }
  if (status === 403) {
    return 'Esta acción no está disponible para tu perfil. Si la necesitas, pídela a la dueña del salón.';
  }
  if (status === 404) {
    return 'No encontramos ese registro; es posible que ya se haya eliminado.';
  }
  if (status === 409) {
    return 'Alguien más actualizó estos datos o ya existe un registro igual. Actualiza la página e intenta de nuevo.';
  }
  if (status === 429) {
    return 'Demasiados intentos seguidos. Espera unos segundos e intenta de nuevo.';
  }
  if (status >= 500) {
    return 'El servicio tardó en responder. Espera unos segundos e intenta de nuevo.';
  }
  return action === 'download'
    ? 'No pudimos completar la descarga. Intenta de nuevo en unos segundos.'
    : 'No pudimos completar la solicitud. Revisa los datos e intenta de nuevo.';
}

export function humanizeHttpError(
  status: number,
  rawMessage?: string | null,
  options?: HumanizeHttpOptions,
): string {
  const action = options?.action ?? 'request';
  const retryAfterSeconds = options?.retryAfterSeconds;
  const fallback = options?.fallback ?? statusFallbackMessage(status, action);

  const cleanedServer =
    rawMessage && rawMessage.trim().length > 0
      ? humanizeError(rawMessage, '')
      : '';
  const usableServer =
    cleanedServer && cleanedServer !== HUMAN_DEFAULT_FALLBACK ? cleanedServer : null;

  if (status === 429) {
    if (retryAfterSeconds && retryAfterSeconds > 0) {
      if (usableServer) {
        if (/\d+\s*(?:s|seg)/i.test(usableServer)) return usableServer;
        return `${usableServer.replace(/\.+$/, '')}. Intenta de nuevo en ${retryAfterSeconds} s.`;
      }
      return `Demasiados intentos seguidos. Espera ${retryAfterSeconds} segundos e intenta de nuevo.`;
    }
    return (
      usableServer ??
      'Demasiados intentos seguidos. Espera unos segundos e intenta de nuevo.'
    );
  }

  if (status === 409) {
    return (
      usableServer ??
      'Alguien más actualizó estos datos o ya existe un registro igual. Actualiza la página e intenta de nuevo.'
    );
  }

  return usableServer ?? sanitizeFallback(fallback);
}

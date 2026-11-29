import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const TZ = 'America/Mexico_City';

export const SEED_IDS = Object.freeze({
  staff: {
    karla: '10000000-0000-4000-8000-000000000101',
    paty: '10000000-0000-4000-8000-000000000102',
    tere: '10000000-0000-4000-8000-000000000103',
  },
  services: {
    rubber: '10000000-0000-4000-8000-000000000301',
    acrilicas: '10000000-0000-4000-8000-000000000302',
    softgel: '10000000-0000-4000-8000-000000000303',
    retoque: '10000000-0000-4000-8000-000000000304',
    gelManos: '10000000-0000-4000-8000-000000000305',
    retiro: '10000000-0000-4000-8000-000000000306',
    pedispaGel: '10000000-0000-4000-8000-000000000307',
    pedispaAcripie: '10000000-0000-4000-8000-000000000308',
    gelPies: '10000000-0000-4000-8000-000000000309',
  },
  addons: {
    retiroPrevio: '10000000-0000-4000-8000-000000000401',
    nailArt1: '10000000-0000-4000-8000-000000000402',
    nailArt2: '10000000-0000-4000-8000-000000000403',
    chrome: '10000000-0000-4000-8000-000000000404',
    largoExtra: '10000000-0000-4000-8000-000000000405',
  },
  coupons: {
    bienvenida10: '10000000-0000-4000-8000-000000000701',
    regalo: '10000000-0000-4000-8000-000000000702',
  },
  workflows: {
    created: '10000000-0000-4000-8000-000000000901',
    reminder24h: '10000000-0000-4000-8000-000000000902',
    reminder2h: '10000000-0000-4000-8000-000000000903',
    touchup: '10000000-0000-4000-8000-000000000904',
    confirmed: '10000000-0000-4000-8000-000000000905',
    afterBooking: '10000000-0000-4000-8000-000000000908',
  },
  loyaltyProgram: '10000000-0000-4000-8000-000000001001',
  karlaLunchBlock: '10000000-0000-4000-8000-000000001101',
  inventory: {
    rubberMilky: '10000000-0000-4000-8000-000000001301',
    gelCherry: '10000000-0000-4000-8000-000000001302',
    oilCuticula: '10000000-0000-4000-8000-000000001303',
    tipsSoftgel: '10000000-0000-4000-8000-000000001304',
  },
});

const SERVICE_CATALOG = {
  [SEED_IDS.services.rubber]: {
    name: 'Rubber',
    slug: 'rubber',
    durationMinutes: 120,
    priceCents: 35000,
  },
  [SEED_IDS.services.acrilicas]: {
    name: 'Uñas acrílicas',
    slug: 'unas-acrilicas',
    durationMinutes: 150,
    priceCents: 45000,
  },
  [SEED_IDS.services.softgel]: {
    name: 'Uñas Softgel',
    slug: 'unas-softgel',
    durationMinutes: 120,
    priceCents: 45000,
  },
  [SEED_IDS.services.retoque]: {
    name: 'Retoque',
    slug: 'retoque',
    durationMinutes: 120,
    priceCents: 34000,
  },
  [SEED_IDS.services.gelManos]: {
    name: 'Gel Semipermanente manos',
    slug: 'gel-semipermanente-manos',
    durationMinutes: 60,
    priceCents: 15000,
  },
  [SEED_IDS.services.retiro]: {
    name: 'Retiro',
    slug: 'retiro',
    durationMinutes: 30,
    priceCents: 8000,
  },
  [SEED_IDS.services.pedispaGel]: {
    name: 'PediSpa + Gel',
    slug: 'pedispa-gel',
    durationMinutes: 90,
    priceCents: 50000,
  },
  [SEED_IDS.services.pedispaAcripie]: {
    name: 'PediSpa + Acripie',
    slug: 'pedispa-acripie',
    durationMinutes: 105,
    priceCents: 55000,
  },
  [SEED_IDS.services.gelPies]: {
    name: 'Gel Pies en seco',
    slug: 'gel-pies-en-seco',
    durationMinutes: 60,
    priceCents: 25000,
  },
};

const ADDON_CATALOG = {
  [SEED_IDS.addons.retiroPrevio]: {
    name: 'Retiro de gel o acrílico previo',
    extraMinutes: 20,
    extraPriceCents: 12000,
  },
  [SEED_IDS.addons.nailArt1]: {
    name: 'Nail Art Nivel 1 (French / Minimal)',
    extraMinutes: 15,
    extraPriceCents: 11000,
  },
  [SEED_IDS.addons.nailArt2]: {
    name: 'Nail Art Nivel 2 (A mano alzada / 3D)',
    extraMinutes: 30,
    extraPriceCents: 22000,
  },
  [SEED_IDS.addons.chrome]: {
    name: 'Efecto Glazed / Chrome / Cat Eye',
    extraMinutes: 15,
    extraPriceCents: 9500,
  },
  [SEED_IDS.addons.largoExtra]: {
    name: 'Largo Extra (L / XL)',
    extraMinutes: 15,
    extraPriceCents: 13000,
  },
};

const STAFF_COMMISSION = {
  [SEED_IDS.staff.karla]: 0.4,
  [SEED_IDS.staff.paty]: 0.35,
  [SEED_IDS.staff.tere]: 0.35,
};

const STAFF_NAME = {
  [SEED_IDS.staff.karla]: 'Karla',
  [SEED_IDS.staff.paty]: 'Paty',
  [SEED_IDS.staff.tere]: 'Tere',
};

const STAFF_SLUG = {
  [SEED_IDS.staff.karla]: 'karla',
  [SEED_IDS.staff.paty]: 'paty',
  [SEED_IDS.staff.tere]: 'tere',
};

function deterministicUuid(group, index) {
  const g = String(group).padStart(4, '0');
  const n = String(index).padStart(12, '0');
  return `20000000-${g}-4000-8000-${n}`;
}

export function getMexicoDateKey(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function parseDateKey(dateKey) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateKey).trim());
  if (!m) {
    throw new Error(`Fecha inválida (esperada YYYY-MM-DD): ${dateKey}`);
  }
  return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
}

function shiftDateKey(dateKey, deltaDays) {
  const { year, month, day } = parseDateKey(dateKey);
  const dt = new Date(Date.UTC(year, month - 1, day + deltaDays, 12, 0, 0));
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function dayOfWeekOfDateKey(dateKey) {
  const { year, month, day } = parseDateKey(dateKey);
  return new Date(Date.UTC(year, month - 1, day, 12, 0, 0)).getUTCDay();
}

function collectWorkingDaysBackward(anchorDateKey, count) {
  const days = [];
  let cursor = anchorDateKey;
  while (days.length < count) {
    cursor = shiftDateKey(cursor, -1);
    if (dayOfWeekOfDateKey(cursor) !== 0) {
      days.push(cursor);
    }
  }
  return days.reverse();
}

function collectWorkingDaysForward(anchorDateKey, count) {
  const days = [];
  let cursor = anchorDateKey;
  while (days.length < count) {
    if (dayOfWeekOfDateKey(cursor) !== 0) {
      days.push(cursor);
    }
    cursor = shiftDateKey(cursor, 1);
  }
  return days;
}

function findPastNonSundayDateKey(anchorDateKey, approxDaysBack) {
  let cursor = shiftDateKey(anchorDateKey, -approxDaysBack);
  while (dayOfWeekOfDateKey(cursor) === 0) {
    cursor = shiftDateKey(cursor, -1);
  }
  return cursor;
}

function mexicoLocalToUtcIso(dateKey, timeHhMm) {
  const [hhStr, mmStr] = timeHhMm.split(':');
  const { year, month, day } = parseDateKey(dateKey);
  const hh = Number(hhStr);
  const mm = Number(mmStr);
  const utcMs = Date.UTC(year, month - 1, day, hh + 6, mm, 0, 0);
  return new Date(utcMs).toISOString();
}

function addMinutesToIso(iso, minutes) {
  return new Date(Date.parse(iso) + minutes * 60_000).toISOString();
}

export function renderResetSql() {
  return [
    'DELETE FROM public.whatsapp_messages WHERE true;',
    'DELETE FROM public.whatsapp_threads WHERE true;',
    'DELETE FROM public.whatsapp_sessions WHERE true;',
    'DELETE FROM public.webhook_events WHERE true;',
    'DELETE FROM public.scheduled_notifications WHERE true;',
    'DELETE FROM public.outbox_events WHERE true;',
    'DELETE FROM public.payment_splits WHERE true;',
    'DELETE FROM public.booking_payments WHERE true;',
    'DELETE FROM public.booking_addons WHERE true;',
    'DELETE FROM public.booking_reviews WHERE true;',
    'DELETE FROM public.loyalty_stamps WHERE true;',
    'DELETE FROM public.coupon_redemptions WHERE true;',
    'DELETE FROM public.consents WHERE true;',
    'DELETE FROM public.cash_register_entries WHERE true;',
    'DELETE FROM public.inventory_movements WHERE true;',
    'DELETE FROM public.media_assets WHERE true;',
    'DELETE FROM public.slot_holds WHERE true;',
    'DELETE FROM public.waitlist_entries WHERE true;',
    'DELETE FROM public.bookings WHERE true;',
    'DELETE FROM public.public_busy_intervals WHERE true;',
    'DELETE FROM public.clients WHERE true;',
    'DELETE FROM public.funnel_events WHERE true;',
    'DELETE FROM public.audit_logs WHERE true;',
    'DELETE FROM public.date_overrides WHERE true;',
    `DELETE FROM public.recurring_blocks WHERE id <> '${SEED_IDS.karlaLunchBlock}';`,
    'DELETE FROM public.inventory_items WHERE true;',
    '',
    'INSERT INTO public.inventory_items (',
    '  id, sku, name, category, unit, stock_quantity, min_stock_alert,',
    '  cost_cents, retail_price_cents, is_for_retail, is_active',
    ') VALUES',
    `  ('${SEED_IDS.inventory.rubberMilky}', 'RB-MILKY-04', 'Rubber Base Milky #04 (15ml)', 'Gel / Esmalte', 'frasco', 6, 3, 18500, 0, false, true),`,
    `  ('${SEED_IDS.inventory.gelCherry}', 'GEL-CHERRY-08', 'Gel Color Cherry Lacquer #08', 'Gel / Esmalte', 'frasco', 8, 2, 14000, 0, false, true),`,
    `  ('${SEED_IDS.inventory.oilCuticula}', 'OIL-CUT-BOT', 'Aceite de Cutícula Botánico (Reventa)', 'Reventa', 'pza', 10, 4, 9500, 24000, true, true),`,
    `  ('${SEED_IDS.inventory.tipsSoftgel}', 'TIP-SOFT-ALM', 'Tips Softgel Almendra Corta (Caja 240)', 'Insumo', 'caja', 4, 2, 26000, 0, false, true);`,
    '',
    'UPDATE public.coupons',
    "SET used_count = 0, is_active = true WHERE kind = 'coupon';",
    '',
    'UPDATE public.coupons',
    'SET used_count = 0,',
    '    remaining_balance_cents = discount_value,',
    "    expires_at = CASE WHEN id = '" +
      SEED_IDS.coupons.regalo +
      "' OR expires_at IS NOT NULL THEN now() + interval '90 days' ELSE NULL END,",
    '    is_active = true',
    "WHERE kind = 'gift_card';",
    '',
    'UPDATE public.whatsapp_monthly_usage',
    'SET sent_count = 0, warned_80_at = null, warned_100_at = null, updated_at = now();',
  ].join('\n');
}

export function buildWeekSimulationPlan(anchorDateKey = getMexicoDateKey()) {
  const pastDays = collectWorkingDaysBackward(anchorDateKey, 6);
  const futureDays = collectWorkingDaysForward(anchorDateKey, 5);
  const reactDate1 = findPastNonSundayDateKey(anchorDateKey, 54);
  const reactDate2 = findPastNonSundayDateKey(anchorDateKey, 48);

  const bdayIn2 = shiftDateKey(anchorDateKey, 2);
  const bdayIn5 = shiftDateKey(anchorDateKey, 5);

  const clientSpecs = [
    {
      idx: 1,
      name: 'Sofía Ramírez',
      phone: '+522223410101',
      email: 'sofia.ramirez@ejemplo.mx',
      ig: '@sofi.ramirezpue',
      birthday: `1996-${bdayIn2.slice(5)}`,
      notes: 'Forma: Almendra · Largo: #2 · Base: Rubber Milky #04 · Alertas: Prefiere limado suave en índice derecho.',
      noShowCount: 0,
      marketingOptIn: true,
    },
    {
      idx: 2,
      name: 'Camila Mendoza',
      phone: '+522223410102',
      email: 'camila.mendoza@ejemplo.mx',
      ig: '@camilamz.nails',
      birthday: `1994-${bdayIn5.slice(5)}`,
      notes: 'Forma: Cuadrada · Largo: #3 · Base: Acrílico cristal · Alertas: Ninguna.',
      noShowCount: 0,
      marketingOptIn: true,
    },
    {
      idx: 3,
      name: 'Valeria Domínguez',
      phone: '+522223410103',
      email: 'valeria.dominguez@ejemplo.mx',
      ig: '@vale.domz',
      birthday: '1993-04-12',
      notes: 'Forma: Coffin · Largo: #4 · Base: Softgel · Alertas: Reactivar con promo de retoque.',
      noShowCount: 0,
      marketingOptIn: true,
    },
    {
      idx: 4,
      name: 'Renata Castillo',
      phone: '+522223410104',
      email: 'renata.castillo@ejemplo.mx',
      ig: '@renata.cast',
      birthday: '1998-07-19',
      notes: 'Forma: Almendra · Largo: Corto · Base: Rubber natural · Alertas: Piel sensible en cutícula.',
      noShowCount: 0,
      marketingOptIn: true,
    },
    {
      idx: 5,
      name: 'Mariana Ortega',
      phone: '+522223410105',
      email: 'mariana.ortega@ejemplo.mx',
      ig: '@mar.ortega',
      birthday: '1995-09-03',
      notes: 'Forma: Ovalada · Largo: #2 · Base: Gel fortalecido · Alertas: Ninguna.',
      noShowCount: 0,
      marketingOptIn: true,
    },
    {
      idx: 6,
      name: 'Fernanda Cruz',
      phone: '+522223410106',
      email: 'fernanda.cruz@ejemplo.mx',
      ig: '@fercruz.mx',
      birthday: '1997-01-25',
      notes: 'Forma: Cuadrada · Largo: #2 · Base: Rubber cover · Alertas: Ninguna.',
      noShowCount: 0,
      marketingOptIn: false,
    },
    {
      idx: 7,
      name: 'Paula Herrera',
      phone: '+522223410107',
      email: 'paula.herrera@ejemplo.mx',
      ig: '@pau.herrerap',
      birthday: '1992-11-11',
      notes: 'Forma: Almendra · Largo: #3 · Base: Softgel · Alertas: Ama tonos cherry y perlados.',
      noShowCount: 0,
      marketingOptIn: true,
    },
    {
      idx: 8,
      name: 'Daniela Flores',
      phone: '+522223410108',
      email: 'daniela.flores@ejemplo.mx',
      ig: '@dani.flores_',
      birthday: '1999-03-14',
      notes: 'Forma: Squoval · Largo: Corto · Base: Gel semipermanente · Alertas: Ninguna.',
      noShowCount: 0,
      marketingOptIn: true,
    },
    {
      idx: 9,
      name: 'Regina Navarro',
      phone: '+522223410109',
      email: 'regina.navarro@ejemplo.mx',
      ig: '@regina.nav',
      birthday: '1991-06-08',
      notes: 'Forma: Coffin · Largo: #3 · Base: Acrílico · Alertas: Dos inasistencias previas, confirmar anticipo.',
      noShowCount: 2,
      marketingOptIn: false,
    },
    {
      idx: 10,
      name: 'Jimena Morales',
      phone: '+522223410110',
      email: 'jimena.morales@ejemplo.mx',
      ig: '@jime.morales',
      birthday: '1996-08-22',
      notes: 'Forma: Almendra · Largo: #2 · Base: Rubber · Alertas: Ninguna.',
      noShowCount: 0,
      marketingOptIn: true,
    },
    {
      idx: 11,
      name: 'Abril Sánchez',
      phone: '+522223410111',
      email: 'abril.sanchez@ejemplo.mx',
      ig: '@abril.snz',
      birthday: '1998-02-17',
      notes: 'Forma: Ovalada · Largo: Corto · Base: Gel en seco · Alertas: Prefiere citas por la tarde.',
      noShowCount: 0,
      marketingOptIn: true,
    },
    {
      idx: 12,
      name: 'Natalia Ortiz',
      phone: '+522223410112',
      email: 'natalia.ortiz@ejemplo.mx',
      ig: '@nat.ortizp',
      birthday: '1995-05-30',
      notes: 'Forma: Stiletto suave · Largo: #3 · Base: Softgel · Alertas: Ninguna.',
      noShowCount: 0,
      marketingOptIn: true,
    },
    {
      idx: 13,
      name: 'Alejandra Vargas',
      phone: '+522223410113',
      email: 'alejandra.vargas@ejemplo.mx',
      ig: '@ale.vargas22',
      birthday: '1993-12-09',
      notes: 'Forma: Almendra · Largo: #2 · Base: Rubber · Alertas: Trae retiro previo normalmente.',
      noShowCount: 0,
      marketingOptIn: true,
    },
    {
      idx: 14,
      name: 'Ximena Reyes',
      phone: '+522223410114',
      email: 'ximena.reyes@ejemplo.mx',
      ig: '@xime.reyes',
      birthday: '2000-10-04',
      notes: 'Forma: Cuadrada · Largo: #3 · Base: Acrílico · Alertas: Ninguna.',
      noShowCount: 0,
      marketingOptIn: true,
    },
    {
      idx: 15,
      name: 'Monserrat Pérez',
      phone: '+522223410115',
      email: 'monserrat.perez@ejemplo.mx',
      ig: '@monse.prz',
      birthday: '1994-07-02',
      notes: 'Forma: Almendra · Largo: Corto · Base: Gel semipermanente · Alertas: Ninguna.',
      noShowCount: 0,
      marketingOptIn: false,
    },
    {
      idx: 16,
      name: 'Lucía Guzmán',
      phone: '+522223410116',
      email: 'lucia.guzman@ejemplo.mx',
      ig: '@lu.guzman',
      birthday: '1997-04-28',
      notes: 'Forma: Ovalada · Largo: #2 · Base: PediSpa + Gel · Alertas: Agua tibia moderada.',
      noShowCount: 0,
      marketingOptIn: true,
    },
    {
      idx: 17,
      name: 'Andrea Vázquez',
      phone: '+522223410117',
      email: 'andrea.vazquez@ejemplo.mx',
      ig: '@andrea.vzq',
      birthday: '1992-09-18',
      notes: 'Forma: Almendra · Largo: #3 · Base: Softgel · Alertas: Ninguna.',
      noShowCount: 0,
      marketingOptIn: true,
    },
    {
      idx: 18,
      name: 'Paulina León',
      phone: '+522223410118',
      email: 'paulina.leon@ejemplo.mx',
      ig: '@pau.leonm',
      birthday: '1996-01-13',
      notes: 'Forma: Squoval · Largo: Corto · Base: Rubber · Alertas: Ninguna.',
      noShowCount: 0,
      marketingOptIn: true,
    },
    {
      idx: 19,
      name: 'Isabella Castro',
      phone: '+522223410119',
      email: 'isabella.castro@ejemplo.mx',
      ig: '@isa.castro',
      birthday: '1999-06-21',
      notes: 'Forma: Almendra · Largo: #2 · Base: Acrílico · Alertas: Ninguna.',
      noShowCount: 0,
      marketingOptIn: true,
    },
    {
      idx: 20,
      name: 'Karla Jiménez',
      phone: '+522223410120',
      email: 'karla.jimenez@ejemplo.mx',
      ig: '@karlajim.pue',
      birthday: '1991-08-05',
      notes: 'Forma: Cuadrada · Largo: #2 · Base: Gel · Alertas: Ninguna.',
      noShowCount: 0,
      marketingOptIn: true,
    },
  ];

  const clients = clientSpecs.map((c) => ({
    id: deterministicUuid(100, c.idx),
    fullName: c.name,
    phoneE164: c.phone,
    email: c.email,
    instagramHandle: c.ig,
    birthday: c.birthday,
    notes: c.notes,
    noShowCount: c.noShowCount,
    marketingOptIn: c.marketingOptIn,
    createdAt: mexicoLocalToUtcIso(pastDays[0], '09:00'),
  }));

  const clientId = (idx) => deterministicUuid(100, idx);

  const rawBookings = [
    {
      idx: 1,
      clientIdx: 3,
      staffId: SEED_IDS.staff.karla,
      serviceId: SEED_IDS.services.softgel,
      addonIds: [SEED_IDS.addons.chrome],
      dateKey: reactDate1,
      time: '10:00',
      status: 'completed',
      source: 'web',
      utmSource: 'ig_bio',
      utmMedium: 'links',
      utmCampaign: null,
      couponCode: null,
      discountCents: 0,
      depositAmountCents: 20000,
      paymentSplits: [
        { method: 'transfer', amountCents: 20000, tipCents: 0, reference: 'Anticipo SPEI' },
        { method: 'card', amountCents: 34500, tipCents: 5000, reference: 'Liquidación terminal' },
      ],
      attendanceStatus: 'confirmed',
      confirmedVia: 'whatsapp',
      proofDeliveryMethod: 'web_link',
      paymentProofUrl: 'https://www.mercadopago.com.mx/comprobantes/spei-sim-001',
      review: { rating: 5, comment: 'Me duraron intactas más de cuatro semanas, súper limpio el trabajo.', clickedGoogleReview: true },
    },
    {
      idx: 2,
      clientIdx: 4,
      staffId: SEED_IDS.staff.paty,
      serviceId: SEED_IDS.services.rubber,
      addonIds: [],
      dateKey: reactDate2,
      time: '13:30',
      status: 'completed',
      source: 'web',
      utmSource: 'qr_mostrador',
      utmMedium: 'qr',
      utmCampaign: null,
      couponCode: null,
      discountCents: 0,
      depositAmountCents: 20000,
      paymentSplits: [
        { method: 'transfer', amountCents: 20000, tipCents: 0, reference: 'Anticipo SPEI' },
        { method: 'cash', amountCents: 15000, tipCents: 3000, reference: 'Saldo efectivo' },
      ],
      attendanceStatus: 'confirmed',
      confirmedVia: 'manual',
      proofDeliveryMethod: 'instagram_dm',
      paymentProofUrl: null,
      review: { rating: 5, comment: 'Paty súper detallista con la cutícula en seco.', clickedGoogleReview: false },
    },
    {
      idx: 3,
      clientIdx: 1,
      staffId: SEED_IDS.staff.karla,
      serviceId: SEED_IDS.services.rubber,
      addonIds: [SEED_IDS.addons.nailArt1],
      dateKey: pastDays[0],
      time: '10:00',
      status: 'completed',
      source: 'web',
      utmSource: 'ig_bio',
      utmMedium: 'links',
      utmCampaign: null,
      couponCode: null,
      discountCents: 0,
      depositAmountCents: 20000,
      paymentSplits: [
        { method: 'transfer', amountCents: 20000, tipCents: 0, reference: 'Anticipo SPEI' },
        { method: 'transfer', amountCents: 26000, tipCents: 5000, reference: 'Liquidación SPEI' },
      ],
      attendanceStatus: 'confirmed',
      confirmedVia: 'whatsapp',
      proofDeliveryMethod: 'web_link',
      paymentProofUrl: 'https://www.mercadopago.com.mx/comprobantes/spei-sim-003',
      review: { rating: 5, comment: 'El micro french milky quedó exacto como lo imaginaba.', clickedGoogleReview: true },
    },
    {
      idx: 4,
      clientIdx: 7,
      staffId: SEED_IDS.staff.paty,
      serviceId: SEED_IDS.services.acrilicas,
      addonIds: [SEED_IDS.addons.nailArt2],
      dateKey: pastDays[0],
      time: '10:00',
      status: 'completed',
      source: 'web',
      utmSource: 'ig_reel',
      utmMedium: 'social',
      utmCampaign: 'acrilicas_otono',
      couponCode: 'BIENVENIDA10',
      discountCents: 6700,
      depositAmountCents: 20000,
      paymentSplits: [
        { method: 'transfer', amountCents: 20000, tipCents: 0, reference: 'Anticipo SPEI' },
        { method: 'card', amountCents: 25000, tipCents: 4000, reference: 'Tarjeta débito' },
        { method: 'cash', amountCents: 15300, tipCents: 0, reference: 'Complemento efectivo' },
      ],
      attendanceStatus: 'confirmed',
      confirmedVia: 'manual',
      proofDeliveryMethod: 'web_link',
      paymentProofUrl: 'https://www.mercadopago.com.mx/comprobantes/spei-sim-004',
      review: { rating: 5, comment: 'Amé el diseño a mano alzada y la atención de Paty.', clickedGoogleReview: true },
    },
    {
      idx: 5,
      clientIdx: 11,
      staffId: SEED_IDS.staff.tere,
      serviceId: SEED_IDS.services.gelManos,
      addonIds: [],
      dateKey: pastDays[0],
      time: '16:00',
      status: 'completed',
      source: 'web',
      utmSource: 'qr_mostrador',
      utmMedium: 'qr',
      utmCampaign: null,
      couponCode: null,
      discountCents: 0,
      depositAmountCents: 20000,
      paymentSplits: [
        { method: 'transfer', amountCents: 15000, tipCents: 3000, reference: 'Anticipo cubrió total' },
      ],
      attendanceStatus: 'confirmed',
      confirmedVia: 'whatsapp',
      proofDeliveryMethod: 'instagram_dm',
      paymentProofUrl: null,
    },
    {
      idx: 6,
      clientIdx: 5,
      staffId: SEED_IDS.staff.karla,
      serviceId: SEED_IDS.services.softgel,
      addonIds: [SEED_IDS.addons.chrome],
      dateKey: pastDays[1],
      time: '13:30',
      status: 'completed',
      source: 'web',
      utmSource: 'retoque',
      utmMedium: 'whatsapp',
      utmCampaign: null,
      couponCode: null,
      discountCents: 0,
      depositAmountCents: 20000,
      paymentSplits: [
        { method: 'transfer', amountCents: 20000, tipCents: 0, reference: 'Anticipo SPEI' },
        { method: 'cash', amountCents: 34500, tipCents: 5000, reference: 'Efectivo recepción' },
      ],
      attendanceStatus: 'confirmed',
      confirmedVia: 'whatsapp',
      proofDeliveryMethod: 'web_link',
      paymentProofUrl: 'https://www.mercadopago.com.mx/comprobantes/spei-sim-006',
      review: { rating: 5, comment: 'Efecto glazed pearl hermoso y cita súper puntual.', clickedGoogleReview: false },
    },
    {
      idx: 7,
      clientIdx: 13,
      staffId: SEED_IDS.staff.paty,
      serviceId: SEED_IDS.services.retoque,
      addonIds: [SEED_IDS.addons.retiroPrevio],
      dateKey: pastDays[1],
      time: '13:30',
      status: 'completed',
      source: 'manual',
      utmSource: null,
      utmMedium: null,
      utmCampaign: null,
      couponCode: null,
      discountCents: 0,
      depositAmountCents: 20000,
      paymentSplits: [
        { method: 'transfer', amountCents: 20000, tipCents: 0, reference: 'Anticipo SPEI' },
        { method: 'transfer', amountCents: 26000, tipCents: 4000, reference: 'Saldo SPEI' },
      ],
      attendanceStatus: 'confirmed',
      confirmedVia: 'manual',
      proofDeliveryMethod: 'instagram_dm',
      paymentProofUrl: null,
    },
    {
      idx: 8,
      clientIdx: 9,
      staffId: SEED_IDS.staff.tere,
      serviceId: SEED_IDS.services.pedispaGel,
      addonIds: [],
      dateKey: pastDays[1],
      time: '14:00',
      status: 'no_show',
      source: 'web',
      utmSource: 'ig_social',
      utmMedium: 'social',
      utmCampaign: null,
      couponCode: null,
      discountCents: 0,
      depositAmountCents: 20000,
      paymentSplits: [],
      attendanceStatus: 'pending',
      confirmedVia: null,
      proofDeliveryMethod: 'none',
      paymentProofUrl: null,
    },
    {
      idx: 9,
      clientIdx: 16,
      staffId: SEED_IDS.staff.karla,
      serviceId: SEED_IDS.services.pedispaGel,
      addonIds: [],
      dateKey: pastDays[2],
      time: '10:00',
      status: 'completed',
      source: 'web',
      utmSource: 'google_maps',
      utmMedium: 'maps',
      utmCampaign: null,
      couponCode: null,
      discountCents: 0,
      depositAmountCents: 20000,
      paymentSplits: [
        { method: 'transfer', amountCents: 20000, tipCents: 0, reference: 'Anticipo SPEI' },
        { method: 'card', amountCents: 30000, tipCents: 5000, reference: 'Terminal CLIP' },
      ],
      attendanceStatus: 'confirmed',
      confirmedVia: 'manual',
      proofDeliveryMethod: 'web_link',
      paymentProofUrl: 'https://www.mercadopago.com.mx/comprobantes/spei-sim-009',
      review: { rating: 5, comment: 'El PediSpa deja los pies súper suaves y el gel perfecto.', clickedGoogleReview: true },
    },
    {
      idx: 10,
      clientIdx: 8,
      staffId: SEED_IDS.staff.paty,
      serviceId: SEED_IDS.services.gelManos,
      addonIds: [SEED_IDS.addons.nailArt1],
      dateKey: pastDays[2],
      time: '16:30',
      status: 'canceled',
      cancellationReason: 'Cambio de horario laboral',
      source: 'web',
      utmSource: 'ig_bio',
      utmMedium: 'links',
      utmCampaign: null,
      couponCode: null,
      discountCents: 0,
      depositAmountCents: 20000,
      paymentSplits: [],
      attendanceStatus: 'pending',
      confirmedVia: null,
      proofDeliveryMethod: 'none',
      paymentProofUrl: null,
    },
    {
      idx: 11,
      clientIdx: 15,
      staffId: SEED_IDS.staff.tere,
      serviceId: SEED_IDS.services.gelPies,
      addonIds: [],
      dateKey: pastDays[2],
      time: '18:00',
      status: 'completed',
      source: 'whatsapp',
      utmSource: 'whatsapp',
      utmMedium: 'whatsapp',
      utmCampaign: null,
      couponCode: null,
      discountCents: 0,
      depositAmountCents: 20000,
      paymentSplits: [
        { method: 'transfer', amountCents: 20000, tipCents: 0, reference: 'Anticipo SPEI' },
        { method: 'cash', amountCents: 5000, tipCents: 2000, reference: 'Saldo efectivo' },
      ],
      attendanceStatus: 'confirmed',
      confirmedVia: 'whatsapp',
      proofDeliveryMethod: 'instagram_dm',
      paymentProofUrl: null,
    },
    {
      idx: 12,
      clientIdx: 6,
      staffId: SEED_IDS.staff.karla,
      serviceId: SEED_IDS.services.acrilicas,
      addonIds: [SEED_IDS.addons.nailArt1],
      dateKey: pastDays[3],
      time: '13:30',
      status: 'completed',
      source: 'web',
      utmSource: 'qr_mesa',
      utmMedium: 'qr',
      utmCampaign: null,
      couponCode: 'BIENVENIDA10',
      discountCents: 5600,
      depositAmountCents: 20000,
      paymentSplits: [
        { method: 'transfer', amountCents: 20000, tipCents: 0, reference: 'Anticipo SPEI' },
        { method: 'card', amountCents: 30400, tipCents: 4500, reference: 'Tarjeta crédito' },
      ],
      attendanceStatus: 'confirmed',
      confirmedVia: 'whatsapp',
      proofDeliveryMethod: 'web_link',
      paymentProofUrl: 'https://www.mercadopago.com.mx/comprobantes/spei-sim-012',
      review: { rating: 4, comment: 'Muy bonito set, el lugar está impecable.', clickedGoogleReview: false },
    },
    {
      idx: 13,
      clientIdx: 10,
      staffId: SEED_IDS.staff.paty,
      serviceId: SEED_IDS.services.rubber,
      addonIds: [SEED_IDS.addons.chrome],
      dateKey: pastDays[3],
      time: '10:00',
      status: 'completed',
      source: 'web',
      utmSource: 'ig_bio',
      utmMedium: 'links',
      utmCampaign: null,
      couponCode: null,
      discountCents: 0,
      depositAmountCents: 20000,
      paymentSplits: [
        { method: 'transfer', amountCents: 20000, tipCents: 0, reference: 'Anticipo SPEI' },
        { method: 'cash', amountCents: 24500, tipCents: 3500, reference: 'Saldo efectivo' },
      ],
      attendanceStatus: 'confirmed',
      confirmedVia: 'manual',
      proofDeliveryMethod: 'web_link',
      paymentProofUrl: 'https://www.mercadopago.com.mx/comprobantes/spei-sim-013',
    },
    {
      idx: 14,
      clientIdx: 12,
      staffId: SEED_IDS.staff.tere,
      serviceId: SEED_IDS.services.retiro,
      addonIds: [],
      dateKey: pastDays[3],
      time: '16:00',
      status: 'canceled',
      cancellationReason: 'Imprevisto familiar',
      source: 'web',
      utmSource: null,
      utmMedium: null,
      utmCampaign: null,
      couponCode: null,
      discountCents: 0,
      depositAmountCents: 0,
      paymentSplits: [],
      attendanceStatus: 'pending',
      confirmedVia: null,
      proofDeliveryMethod: 'none',
      paymentProofUrl: null,
    },
    {
      idx: 15,
      clientIdx: 14,
      staffId: SEED_IDS.staff.karla,
      serviceId: SEED_IDS.services.softgel,
      addonIds: [SEED_IDS.addons.largoExtra],
      dateKey: pastDays[4],
      time: '10:00',
      status: 'completed',
      source: 'web',
      utmSource: 'ig_reel',
      utmMedium: 'social',
      utmCampaign: 'softgel_navidad',
      couponCode: null,
      discountCents: 0,
      depositAmountCents: 20000,
      paymentSplits: [
        { method: 'transfer', amountCents: 20000, tipCents: 0, reference: 'Anticipo SPEI' },
        { method: 'transfer', amountCents: 38000, tipCents: 6000, reference: 'Liquidación SPEI' },
      ],
      attendanceStatus: 'confirmed',
      confirmedVia: 'whatsapp',
      proofDeliveryMethod: 'web_link',
      paymentProofUrl: 'https://www.mercadopago.com.mx/comprobantes/spei-sim-015',
      review: { rating: 5, comment: 'Súper cómodas y cero desprendimiento.', clickedGoogleReview: true },
    },
    {
      idx: 16,
      clientIdx: 17,
      staffId: SEED_IDS.staff.paty,
      serviceId: SEED_IDS.services.pedispaAcripie,
      addonIds: [],
      dateKey: pastDays[4],
      time: '13:30',
      status: 'completed',
      source: 'web',
      utmSource: 'qr_mostrador',
      utmMedium: 'qr',
      utmCampaign: null,
      couponCode: null,
      discountCents: 0,
      depositAmountCents: 20000,
      paymentSplits: [
        { method: 'transfer', amountCents: 20000, tipCents: 0, reference: 'Anticipo SPEI' },
        { method: 'card', amountCents: 35000, tipCents: 5000, reference: 'Pago terminal' },
      ],
      attendanceStatus: 'confirmed',
      confirmedVia: 'manual',
      proofDeliveryMethod: 'web_link',
      paymentProofUrl: 'https://www.mercadopago.com.mx/comprobantes/spei-sim-016',
    },
    {
      idx: 17,
      clientIdx: 18,
      staffId: SEED_IDS.staff.tere,
      serviceId: SEED_IDS.services.rubber,
      addonIds: [],
      dateKey: pastDays[4],
      time: '14:00',
      status: 'completed',
      source: 'manual',
      utmSource: null,
      utmMedium: null,
      utmCampaign: null,
      couponCode: null,
      discountCents: 0,
      depositAmountCents: 20000,
      paymentSplits: [
        { method: 'transfer', amountCents: 20000, tipCents: 0, reference: 'Anticipo SPEI' },
        { method: 'cash', amountCents: 15000, tipCents: 2500, reference: 'Efectivo' },
      ],
      attendanceStatus: 'confirmed',
      confirmedVia: 'manual',
      proofDeliveryMethod: 'instagram_dm',
      paymentProofUrl: null,
    },
    {
      idx: 18,
      clientIdx: 19,
      staffId: SEED_IDS.staff.karla,
      serviceId: SEED_IDS.services.acrilicas,
      addonIds: [SEED_IDS.addons.retiroPrevio],
      dateKey: pastDays[5],
      time: '13:30',
      status: 'completed',
      isIntentionalUncollected: true,
      source: 'web',
      utmSource: 'ig_bio',
      utmMedium: 'links',
      utmCampaign: null,
      couponCode: null,
      discountCents: 0,
      depositAmountCents: 20000,
      paymentSplits: [
        { method: 'transfer', amountCents: 20000, tipCents: 0, reference: 'Anticipo SPEI' },
      ],
      attendanceStatus: 'confirmed',
      confirmedVia: 'whatsapp',
      proofDeliveryMethod: 'web_link',
      paymentProofUrl: 'https://www.mercadopago.com.mx/comprobantes/spei-sim-018',
    },
    {
      idx: 19,
      clientIdx: 20,
      staffId: SEED_IDS.staff.paty,
      serviceId: SEED_IDS.services.retoque,
      addonIds: [SEED_IDS.addons.nailArt1],
      dateKey: pastDays[5],
      time: '10:00',
      status: 'completed',
      source: 'web',
      utmSource: 'retoque',
      utmMedium: 'whatsapp',
      utmCampaign: null,
      couponCode: null,
      discountCents: 0,
      depositAmountCents: 20000,
      paymentSplits: [
        { method: 'transfer', amountCents: 20000, tipCents: 0, reference: 'Anticipo SPEI' },
        { method: 'transfer', amountCents: 25000, tipCents: 4000, reference: 'Saldo SPEI' },
      ],
      attendanceStatus: 'confirmed',
      confirmedVia: 'whatsapp',
      proofDeliveryMethod: 'web_link',
      paymentProofUrl: 'https://www.mercadopago.com.mx/comprobantes/spei-sim-019',
      review: { rating: 4, comment: 'Excelente retoque, quedé encantada con el brillo.', clickedGoogleReview: false },
    },
    {
      idx: 20,
      clientIdx: 2,
      staffId: SEED_IDS.staff.tere,
      serviceId: SEED_IDS.services.gelManos,
      addonIds: [SEED_IDS.addons.chrome],
      dateKey: pastDays[5],
      time: '16:00',
      status: 'completed',
      source: 'web',
      utmSource: 'qr_mesa',
      utmMedium: 'qr',
      utmCampaign: null,
      couponCode: null,
      discountCents: 0,
      depositAmountCents: 20000,
      paymentSplits: [
        { method: 'transfer', amountCents: 20000, tipCents: 0, reference: 'Anticipo SPEI' },
        { method: 'cash', amountCents: 4500, tipCents: 2000, reference: 'Saldo efectivo' },
      ],
      attendanceStatus: 'confirmed',
      confirmedVia: 'manual',
      proofDeliveryMethod: 'instagram_dm',
      paymentProofUrl: null,
    },
    {
      idx: 21,
      clientIdx: 1,
      staffId: SEED_IDS.staff.karla,
      serviceId: SEED_IDS.services.retoque,
      addonIds: [SEED_IDS.addons.chrome],
      dateKey: futureDays[0],
      time: '10:00',
      status: 'confirmed',
      source: 'web',
      utmSource: 'retoque',
      utmMedium: 'whatsapp',
      utmCampaign: null,
      couponCode: null,
      discountCents: 0,
      depositAmountCents: 20000,
      paymentSplits: [
        { method: 'transfer', amountCents: 20000, tipCents: 0, reference: 'Anticipo SPEI' },
      ],
      attendanceStatus: 'confirmed',
      confirmedVia: 'whatsapp',
      proofDeliveryMethod: 'web_link',
      paymentProofUrl: 'https://www.mercadopago.com.mx/comprobantes/spei-sim-021',
    },
    {
      idx: 22,
      clientIdx: 5,
      staffId: SEED_IDS.staff.paty,
      serviceId: SEED_IDS.services.softgel,
      addonIds: [SEED_IDS.addons.nailArt1],
      dateKey: futureDays[0],
      time: '13:30',
      status: 'pending_confirmation',
      source: 'web',
      utmSource: 'ig_bio',
      utmMedium: 'links',
      utmCampaign: null,
      couponCode: 'BIENVENIDA10',
      discountCents: 5600,
      depositAmountCents: 20000,
      paymentSplits: [],
      attendanceStatus: 'pending',
      confirmedVia: null,
      proofDeliveryMethod: 'web_link',
      paymentProofUrl: 'https://www.mercadopago.com.mx/comprobantes/spei-sim-022',
    },
    {
      idx: 23,
      clientIdx: 10,
      staffId: SEED_IDS.staff.tere,
      serviceId: SEED_IDS.services.gelManos,
      addonIds: [],
      dateKey: futureDays[0],
      time: '18:00',
      status: 'confirmed',
      source: 'whatsapp',
      utmSource: 'whatsapp',
      utmMedium: 'whatsapp',
      utmCampaign: null,
      couponCode: null,
      discountCents: 0,
      depositAmountCents: 20000,
      paymentSplits: [
        { method: 'transfer', amountCents: 20000, tipCents: 0, reference: 'Anticipo SPEI' },
      ],
      attendanceStatus: 'pending',
      confirmedVia: 'manual',
      proofDeliveryMethod: 'instagram_dm',
      paymentProofUrl: null,
    },
    {
      idx: 24,
      clientIdx: 7,
      staffId: SEED_IDS.staff.karla,
      serviceId: SEED_IDS.services.acrilicas,
      addonIds: [SEED_IDS.addons.nailArt2],
      dateKey: futureDays[1],
      time: '13:30',
      status: 'confirmed',
      source: 'web',
      utmSource: 'ig_reel',
      utmMedium: 'social',
      utmCampaign: 'acrilicas_invierno',
      couponCode: null,
      discountCents: 0,
      depositAmountCents: 20000,
      paymentSplits: [
        { method: 'transfer', amountCents: 20000, tipCents: 0, reference: 'Anticipo SPEI' },
      ],
      attendanceStatus: 'confirmed',
      confirmedVia: 'whatsapp',
      proofDeliveryMethod: 'web_link',
      paymentProofUrl: 'https://www.mercadopago.com.mx/comprobantes/spei-sim-024',
    },
    {
      idx: 25,
      clientIdx: 12,
      staffId: SEED_IDS.staff.paty,
      serviceId: SEED_IDS.services.rubber,
      addonIds: [],
      dateKey: futureDays[1],
      time: '16:30',
      status: 'pending_confirmation',
      source: 'web',
      utmSource: 'qr_mostrador',
      utmMedium: 'qr',
      utmCampaign: null,
      couponCode: null,
      discountCents: 0,
      depositAmountCents: 20000,
      paymentSplits: [],
      attendanceStatus: 'pending',
      confirmedVia: null,
      proofDeliveryMethod: 'web_link',
      paymentProofUrl: 'https://www.mercadopago.com.mx/comprobantes/spei-sim-025',
    },
    {
      idx: 26,
      clientIdx: 15,
      staffId: SEED_IDS.staff.tere,
      serviceId: SEED_IDS.services.pedispaGel,
      addonIds: [],
      dateKey: futureDays[1],
      time: '14:00',
      status: 'confirmed',
      source: 'web',
      utmSource: 'google_maps',
      utmMedium: 'maps',
      utmCampaign: null,
      couponCode: null,
      discountCents: 0,
      depositAmountCents: 20000,
      paymentSplits: [
        { method: 'transfer', amountCents: 20000, tipCents: 0, reference: 'Anticipo SPEI' },
      ],
      attendanceStatus: 'pending',
      confirmedVia: 'manual',
      proofDeliveryMethod: 'instagram_dm',
      paymentProofUrl: null,
    },
    {
      idx: 27,
      clientIdx: 2,
      staffId: SEED_IDS.staff.karla,
      serviceId: SEED_IDS.services.softgel,
      addonIds: [SEED_IDS.addons.chrome],
      dateKey: futureDays[2],
      time: '10:00',
      status: 'confirmed',
      source: 'web',
      utmSource: 'ig_bio',
      utmMedium: 'links',
      utmCampaign: null,
      couponCode: null,
      discountCents: 0,
      depositAmountCents: 20000,
      paymentSplits: [
        { method: 'transfer', amountCents: 20000, tipCents: 0, reference: 'Anticipo SPEI' },
      ],
      attendanceStatus: 'confirmed',
      confirmedVia: 'whatsapp',
      proofDeliveryMethod: 'web_link',
      paymentProofUrl: 'https://www.mercadopago.com.mx/comprobantes/spei-sim-027',
    },
    {
      idx: 28,
      clientIdx: 13,
      staffId: SEED_IDS.staff.paty,
      serviceId: SEED_IDS.services.pedispaAcripie,
      addonIds: [],
      dateKey: futureDays[2],
      time: '10:00',
      status: 'pending_confirmation',
      source: 'web',
      utmSource: 'ig_bio',
      utmMedium: 'links',
      utmCampaign: null,
      couponCode: null,
      discountCents: 0,
      depositAmountCents: 20000,
      paymentSplits: [],
      attendanceStatus: 'pending',
      confirmedVia: null,
      proofDeliveryMethod: 'instagram_dm',
      paymentProofUrl: null,
    },
    {
      idx: 29,
      clientIdx: 17,
      staffId: SEED_IDS.staff.tere,
      serviceId: SEED_IDS.services.gelPies,
      addonIds: [],
      dateKey: futureDays[3],
      time: '16:00',
      status: 'confirmed',
      source: 'manual',
      utmSource: null,
      utmMedium: null,
      utmCampaign: null,
      couponCode: null,
      discountCents: 0,
      depositAmountCents: 20000,
      paymentSplits: [
        { method: 'transfer', amountCents: 20000, tipCents: 0, reference: 'Anticipo SPEI' },
      ],
      attendanceStatus: 'pending',
      confirmedVia: 'manual',
      proofDeliveryMethod: 'instagram_dm',
      paymentProofUrl: null,
    },
    {
      idx: 30,
      clientIdx: 18,
      staffId: SEED_IDS.staff.karla,
      serviceId: SEED_IDS.services.rubber,
      addonIds: [SEED_IDS.addons.nailArt1],
      dateKey: futureDays[3],
      time: '16:30',
      status: 'confirmed',
      source: 'web',
      utmSource: 'qr_mesa',
      utmMedium: 'qr',
      utmCampaign: null,
      couponCode: null,
      discountCents: 0,
      depositAmountCents: 20000,
      paymentSplits: [
        { method: 'transfer', amountCents: 20000, tipCents: 0, reference: 'Anticipo SPEI' },
      ],
      attendanceStatus: 'pending',
      confirmedVia: 'whatsapp',
      proofDeliveryMethod: 'web_link',
      paymentProofUrl: 'https://www.mercadopago.com.mx/comprobantes/spei-sim-030',
    },
    {
      idx: 31,
      clientIdx: 20,
      staffId: SEED_IDS.staff.paty,
      serviceId: SEED_IDS.services.retoque,
      addonIds: [],
      dateKey: futureDays[4],
      time: '13:30',
      status: 'confirmed',
      source: 'web',
      utmSource: 'retoque',
      utmMedium: 'whatsapp',
      utmCampaign: null,
      couponCode: null,
      discountCents: 0,
      depositAmountCents: 20000,
      paymentSplits: [
        { method: 'transfer', amountCents: 20000, tipCents: 0, reference: 'Anticipo SPEI' },
      ],
      attendanceStatus: 'pending',
      confirmedVia: 'manual',
      proofDeliveryMethod: 'web_link',
      paymentProofUrl: 'https://www.mercadopago.com.mx/comprobantes/spei-sim-031',
    },
  ];

  let splitCounter = 1;
  let cashCounter = 1;
  let consentCounter = 1;
  let reviewCounter = 1;
  let redemptionCounter = 1;
  let bookingAddonCounter = 1;

  const bookings = [];
  const bookingAddons = [];
  const paymentSplits = [];
  const cashEntries = [];
  const consents = [];
  const reviews = [];
  const couponRedemptions = [];

  for (const spec of rawBookings) {
    const svc = SERVICE_CATALOG[spec.serviceId];
    const addons = spec.addonIds.map((id) => ({ id, ...ADDON_CATALOG[id] }));
    const extraMinutes = addons.reduce((s, a) => s + a.extraMinutes, 0);
    const extraPrice = addons.reduce((s, a) => s + a.extraPriceCents, 0);
    const totalDurationMinutes = svc.durationMinutes + extraMinutes;
    const subtotalCents = svc.priceCents + extraPrice;
    const totalPriceCents = Math.max(0, subtotalCents - spec.discountCents);
    const startAt = mexicoLocalToUtcIso(spec.dateKey, spec.time);
    const endAt = addMinutesToIso(startAt, totalDurationMinutes);
    const bookingId = deterministicUuid(200, spec.idx);
    const client = clients[spec.clientIdx - 1];
    const staffCommission = STAFF_COMMISSION[spec.staffId];
    const staffName = STAFF_NAME[spec.staffId];
    const code = `NL-W${String(spec.idx).padStart(4, '0')}`;
    const manageToken = `simweektoken${String(spec.idx).padStart(12, '0')}`;
    const createdAt = addMinutesToIso(startAt, -48 * 60);

    bookings.push({
      id: bookingId,
      bookingCode: code,
      manageToken,
      serviceId: spec.serviceId,
      staffId: spec.staffId,
      clientId: client.id,
      clientInstagram: client.instagramHandle,
      dateKey: spec.dateKey,
      startAt,
      endAt,
      occupiedStartAt: startAt,
      occupiedEndAt: endAt,
      totalDurationMinutes,
      subtotalCents,
      discountCents: spec.discountCents,
      totalPriceCents,
      depositAmountCents: spec.depositAmountCents,
      couponCode: spec.couponCode,
      status: spec.status,
      attendanceStatus: spec.attendanceStatus,
      attendanceConfirmedAt:
        spec.attendanceStatus === 'confirmed' ? addMinutesToIso(startAt, -180) : null,
      confirmedVia: spec.confirmedVia,
      source: spec.source,
      utmSource: spec.utmSource,
      utmMedium: spec.utmMedium,
      utmCampaign: spec.utmCampaign,
      clientNotes: '',
      internalNotes: spec.isIntentionalUncollected
        ? 'Saldo pendiente por liquidar en caja.'
        : '',
      paymentProofUrl: spec.paymentProofUrl,
      proofDeliveryMethod: spec.proofDeliveryMethod,
      cancellationReason: spec.cancellationReason ?? null,
      isIntentionalUncollected: Boolean(spec.isIntentionalUncollected),
      createdAt,
    });

    for (const addon of addons) {
      bookingAddons.push({
        id: deterministicUuid(210, bookingAddonCounter++),
        bookingId,
        addonId: addon.id,
        nameSnapshot: addon.name,
        extraMinutes: addon.extraMinutes,
        extraPriceCents: addon.extraPriceCents,
      });
    }

    if (spec.couponCode === 'BIENVENIDA10') {
      couponRedemptions.push({
        id: deterministicUuid(220, redemptionCounter++),
        couponId: SEED_IDS.coupons.bienvenida10,
        bookingId,
        clientId: client.id,
        amountCents: spec.discountCents,
        status: 'active',
        createdAt,
      });
    }

    consents.push({
      id: deterministicUuid(230, consentCounter++),
      clientId: client.id,
      bookingId,
      policyVersion: '2026-11',
      acceptedAt: createdAt,
      marketingOptIn: client.marketingOptIn,
    });

    for (const sp of spec.paymentSplits) {
      const isDeposit = sp.reference.toLowerCase().includes('anticipo');
      const occurredAt = isDeposit ? createdAt : endAt;
      const commissionCents = Math.round(sp.amountCents * staffCommission);

      paymentSplits.push({
        id: deterministicUuid(240, splitCounter++),
        bookingId,
        method: sp.method,
        amountCents: sp.amountCents,
        tipCents: sp.tipCents,
        tipStaffId: sp.tipCents > 0 ? spec.staffId : null,
        reference: sp.reference,
        createdAt: occurredAt,
      });

      cashEntries.push({
        id: deterministicUuid(250, cashCounter++),
        bookingId,
        staffId: spec.staffId,
        entryType: isDeposit ? 'deposit' : 'service_income',
        description: isDeposit
          ? `Anticipo ${code} · ${client.fullName}`
          : `Liquidación ${code} · ${svc.name} (${client.fullName})`,
        amountCents: sp.amountCents,
        tipCents: sp.tipCents,
        commissionCents,
        paymentMethod: sp.method,
        occurredAt,
        recordedBy: `${staffName} (Demo)`,
      });
    }

    if (spec.review) {
      reviews.push({
        id: deterministicUuid(260, reviewCounter++),
        bookingId,
        clientId: client.id,
        staffId: spec.staffId,
        rating: spec.review.rating,
        comment: spec.review.comment,
        clickedGoogleReview: spec.review.clickedGoogleReview,
        createdAt: addMinutesToIso(endAt, 180),
      });
    }
  }

  cashEntries.push(
    {
      id: deterministicUuid(250, cashCounter++),
      bookingId: null,
      staffId: SEED_IDS.staff.karla,
      entryType: 'product_sale',
      description: 'Venta Aceite de Cutícula Botánico (1 pza)',
      amountCents: 24000,
      tipCents: 0,
      commissionCents: 2400,
      paymentMethod: 'cash',
      occurredAt: mexicoLocalToUtcIso(pastDays[2], '13:20'),
      recordedBy: 'Karla Rodríguez',
    },
    {
      id: deterministicUuid(250, cashCounter++),
      bookingId: null,
      staffId: SEED_IDS.staff.paty,
      entryType: 'product_sale',
      description: 'Venta Aceite de Cutícula Botánico (1 pza)',
      amountCents: 24000,
      tipCents: 0,
      commissionCents: 2400,
      paymentMethod: 'transfer',
      occurredAt: mexicoLocalToUtcIso(pastDays[4], '16:10'),
      recordedBy: 'Paty',
    },
    {
      id: deterministicUuid(250, cashCounter++),
      bookingId: null,
      staffId: null,
      entryType: 'expense',
      description: 'Compra de gasas, acetona pura y limas 100/180',
      amountCents: 38000,
      tipCents: 0,
      commissionCents: 0,
      paymentMethod: 'cash',
      occurredAt: mexicoLocalToUtcIso(pastDays[1], '18:30'),
      recordedBy: 'Karla Rodríguez',
    },
    {
      id: deterministicUuid(250, cashCounter++),
      bookingId: null,
      staffId: null,
      entryType: 'expense',
      description: 'Sanitizante grado clínico y bolsas esterilizables',
      amountCents: 29000,
      tipCents: 0,
      commissionCents: 0,
      paymentMethod: 'card',
      occurredAt: mexicoLocalToUtcIso(pastDays[4], '17:45'),
      recordedBy: 'Karla Rodríguez',
    },
  );

  const inventoryStockTarget = {
    'RB-MILKY-04': 5,
    'GEL-CHERRY-08': 7,
    'OIL-CUT-BOT': 8,
    'TIP-SOFT-ALM': 1,
  };

  const inventoryMovements = [
    {
      id: deterministicUuid(300, 1),
      sku: 'RB-MILKY-04',
      delta: -1,
      reason: 'service_usage',
      notes: 'Consumo semanal estación Karla',
      bookingId: bookings[2].id,
      createdBy: 'Karla Rodríguez',
      createdAt: mexicoLocalToUtcIso(pastDays[0], '12:15'),
    },
    {
      id: deterministicUuid(300, 2),
      sku: 'GEL-CHERRY-08',
      delta: -1,
      reason: 'service_usage',
      notes: 'Consumo semanal tonos cereza',
      bookingId: bookings[11].id,
      createdBy: 'Paty',
      createdAt: mexicoLocalToUtcIso(pastDays[3], '16:00'),
    },
    {
      id: deterministicUuid(300, 3),
      sku: 'OIL-CUT-BOT',
      delta: -2,
      reason: 'retail_sale',
      notes: '2 piezas vendidas en mostrador',
      bookingId: null,
      createdBy: 'Karla Rodríguez',
      createdAt: mexicoLocalToUtcIso(pastDays[4], '16:10'),
    },
    {
      id: deterministicUuid(300, 4),
      sku: 'TIP-SOFT-ALM',
      delta: -3,
      reason: 'service_usage',
      notes: 'Uso semanal sets Softgel (quedan 1 caja)',
      bookingId: bookings[14].id,
      createdBy: 'Karla Rodríguez',
      createdAt: mexicoLocalToUtcIso(pastDays[5], '15:30'),
    },
  ];

  const stampBlueprints = [
    { clientIdx: 1, count: 7, bookingId: bookings[2].id },
    { clientIdx: 5, count: 6, bookingId: bookings[5].id },
    { clientIdx: 7, count: 4, bookingId: bookings[3].id },
    { clientIdx: 10, count: 3, bookingId: bookings[12].id },
    { clientIdx: 2, count: 2, bookingId: bookings[19].id },
  ];
  const loyaltyStamps = [];
  let stampSeq = 1;
  for (const bp of stampBlueprints) {
    for (let i = 0; i < bp.count; i += 1) {
      const stampDate = shiftDateKey(pastDays[Math.min(i, pastDays.length - 1)], -(i * 8));
      loyaltyStamps.push({
        id: deterministicUuid(310, stampSeq++),
        clientId: clientId(bp.clientIdx),
        bookingId: bp.bookingId,
        programId: SEED_IDS.loyaltyProgram,
        stampedDate: stampDate,
        createdAt: mexicoLocalToUtcIso(stampDate, '17:00'),
      });
    }
  }

  const waitlistEntries = [
    {
      id: deterministicUuid(320, 1),
      serviceId: SEED_IDS.services.softgel,
      preferredStaffId: SEED_IDS.staff.karla,
      desiredDate: futureDays[0],
      preferredWindow: 'morning',
      clientName: 'Renata Castillo',
      clientPhoneE164: clients[3].phoneE164,
      clientEmail: clients[3].email,
      notes: 'Si se libera 10:00 o 13:30 me avisan por WhatsApp.',
      status: 'waiting',
      createdAt: mexicoLocalToUtcIso(pastDays[5], '17:00'),
    },
    {
      id: deterministicUuid(320, 2),
      serviceId: SEED_IDS.services.acrilicas,
      preferredStaffId: SEED_IDS.staff.paty,
      desiredDate: futureDays[1],
      preferredWindow: 'afternoon',
      clientName: 'Abril Sánchez',
      clientPhoneE164: clients[10].phoneE164,
      clientEmail: clients[10].email,
      notes: 'Disponible después de las 15:30.',
      status: 'waiting',
      createdAt: mexicoLocalToUtcIso(pastDays[5], '19:10'),
    },
  ];

  const recentInboundIso1 = mexicoLocalToUtcIso(anchorDateKey, '11:40');
  const recentInboundIso2 = mexicoLocalToUtcIso(anchorDateKey, '12:55');
  const oldInboundIso = mexicoLocalToUtcIso(pastDays[1], '11:00');
  const todayMidIso = mexicoLocalToUtcIso(anchorDateKey, '10:30');

  const whatsappThreads = [
    {
      id: deterministicUuid(400, 1),
      phoneE164: clients[0].phoneE164,
      clientId: clients[0].id,
      contactName: clients[0].fullName,
      lastMessageAt: recentInboundIso1,
      lastMessagePreview: 'Hola Karla, ¿puedo llevar diseño milky con destellos dorados?',
      lastMessageDirection: 'inbound',
      lastInboundAt: recentInboundIso1,
      unreadCount: 2,
      hasFailedMessages: false,
      assignedStaffId: SEED_IDS.staff.karla,
    },
    {
      id: deterministicUuid(400, 2),
      phoneE164: clients[4].phoneE164,
      clientId: clients[4].id,
      contactName: clients[4].fullName,
      lastMessageAt: recentInboundIso2,
      lastMessagePreview: 'Acabo de subir mi comprobante SPEI para confirmar mi cita.',
      lastMessageDirection: 'inbound',
      lastInboundAt: recentInboundIso2,
      unreadCount: 1,
      hasFailedMessages: false,
      assignedStaffId: SEED_IDS.staff.paty,
    },
    {
      id: deterministicUuid(400, 3),
      phoneE164: clients[6].phoneE164,
      clientId: clients[6].id,
      contactName: clients[6].fullName,
      lastMessageAt: todayMidIso,
      lastMessagePreview: 'Confirmado Paula, te esperamos mañana puntual a la 1:30 p.m.',
      lastMessageDirection: 'echo',
      lastInboundAt: recentInboundIso1,
      unreadCount: 0,
      hasFailedMessages: false,
      assignedStaffId: SEED_IDS.staff.karla,
    },
    {
      id: deterministicUuid(400, 4),
      phoneE164: clients[11].phoneE164,
      clientId: clients[11].id,
      contactName: clients[11].fullName,
      lastMessageAt: mexicoLocalToUtcIso(pastDays[5], '19:20'),
      lastMessagePreview: 'Pasaron más de 24 horas desde el último mensaje de la clienta.',
      lastMessageDirection: 'outbound',
      lastInboundAt: oldInboundIso,
      unreadCount: 0,
      hasFailedMessages: true,
      assignedStaffId: SEED_IDS.staff.paty,
    },
    {
      id: deterministicUuid(400, 5),
      phoneE164: clients[1].phoneE164,
      clientId: clients[1].id,
      contactName: clients[1].fullName,
      lastMessageAt: mexicoLocalToUtcIso(pastDays[5], '18:05'),
      lastMessagePreview: '¡Muchas gracias! Quedaron preciosas.',
      lastMessageDirection: 'inbound',
      lastInboundAt: mexicoLocalToUtcIso(pastDays[5], '18:05'),
      unreadCount: 0,
      hasFailedMessages: false,
      assignedStaffId: SEED_IDS.staff.tere,
    },
    {
      id: deterministicUuid(400, 6),
      phoneE164: clients[13].phoneE164,
      clientId: clients[13].id,
      contactName: clients[13].fullName,
      lastMessageAt: mexicoLocalToUtcIso(pastDays[4], '19:45'),
      lastMessagePreview: 'Tu cita de Uñas Softgel quedó confirmada.',
      lastMessageDirection: 'outbound',
      lastInboundAt: mexicoLocalToUtcIso(pastDays[4], '14:00'),
      unreadCount: 0,
      hasFailedMessages: false,
      assignedStaffId: SEED_IDS.staff.karla,
    },
  ];

  const whatsappMessages = [
    {
      id: deterministicUuid(410, 1),
      threadId: whatsappThreads[0].id,
      phoneE164: clients[0].phoneE164,
      clientId: clients[0].id,
      bookingId: bookings[20].id,
      direction: 'outbound',
      senderKind: 'automation',
      senderName: 'Recordatorio automático',
      messageType: 'template',
      bodyText: 'Hola Sofía Ramírez, confirmamos tu cita de Retoque con Karla.',
      templateName: 'laikona_cita_confirmada',
      templateTriggerKey: 'booking_confirmed',
      deliveryStatus: 'read',
      deliveryMode: 'template',
      providerMessageId: 'sim-wamid-001',
      errorCode: null,
      errorMessage: null,
      createdAt: addMinutesToIso(recentInboundIso1, -60),
    },
    {
      id: deterministicUuid(410, 2),
      threadId: whatsappThreads[0].id,
      phoneE164: clients[0].phoneE164,
      clientId: clients[0].id,
      bookingId: bookings[20].id,
      direction: 'inbound',
      senderKind: 'client',
      senderName: clients[0].fullName,
      messageType: 'text',
      bodyText: '¡Gracias! Ya aparté mi retoque.',
      templateName: null,
      templateTriggerKey: null,
      deliveryStatus: 'received',
      deliveryMode: 'inbound',
      providerMessageId: 'sim-wamid-002',
      errorCode: null,
      errorMessage: null,
      createdAt: addMinutesToIso(recentInboundIso1, -15),
    },
    {
      id: deterministicUuid(410, 3),
      threadId: whatsappThreads[0].id,
      phoneE164: clients[0].phoneE164,
      clientId: clients[0].id,
      bookingId: bookings[20].id,
      direction: 'inbound',
      senderKind: 'client',
      senderName: clients[0].fullName,
      messageType: 'text',
      bodyText: 'Hola Karla, ¿puedo llevar diseño milky con destellos dorados?',
      templateName: null,
      templateTriggerKey: null,
      deliveryStatus: 'received',
      deliveryMode: 'inbound',
      providerMessageId: 'sim-wamid-003',
      errorCode: null,
      errorMessage: null,
      createdAt: recentInboundIso1,
    },
    {
      id: deterministicUuid(410, 4),
      threadId: whatsappThreads[1].id,
      phoneE164: clients[4].phoneE164,
      clientId: clients[4].id,
      bookingId: bookings[21].id,
      direction: 'inbound',
      senderKind: 'client',
      senderName: clients[4].fullName,
      messageType: 'text',
      bodyText: 'Acabo de subir mi comprobante SPEI para confirmar mi cita.',
      templateName: null,
      templateTriggerKey: null,
      deliveryStatus: 'received',
      deliveryMode: 'inbound',
      providerMessageId: 'sim-wamid-004',
      errorCode: null,
      errorMessage: null,
      createdAt: recentInboundIso2,
    },
    {
      id: deterministicUuid(410, 5),
      threadId: whatsappThreads[2].id,
      phoneE164: clients[6].phoneE164,
      clientId: clients[6].id,
      bookingId: bookings[23].id,
      direction: 'echo',
      senderKind: 'coexistence_phone',
      senderName: 'Karla (WhatsApp Business celular)',
      messageType: 'text',
      bodyText: 'Confirmado Paula, te esperamos mañana puntual a la 1:30 p.m.',
      templateName: null,
      templateTriggerKey: null,
      deliveryStatus: 'delivered',
      deliveryMode: 'coexistence',
      providerMessageId: 'sim-wamid-005',
      errorCode: null,
      errorMessage: null,
      createdAt: todayMidIso,
    },
    {
      id: deterministicUuid(410, 6),
      threadId: whatsappThreads[3].id,
      phoneE164: clients[11].phoneE164,
      clientId: clients[11].id,
      bookingId: bookings[24].id,
      direction: 'outbound',
      senderKind: 'staff',
      senderName: 'Paty',
      messageType: 'text',
      bodyText: 'Hola Natalia, ¿nos confirmas tu transferencia para el Rubber?',
      templateName: null,
      templateTriggerKey: null,
      deliveryStatus: 'failed',
      deliveryMode: 'text',
      providerMessageId: 'sim-wamid-006',
      errorCode: '131047',
      errorMessage:
        'Pasaron más de 24 horas desde el último mensaje de la clienta. Elige un mensaje preaprobado o abre WhatsApp directo.',
      createdAt: mexicoLocalToUtcIso(pastDays[5], '19:20'),
    },
    {
      id: deterministicUuid(410, 7),
      threadId: whatsappThreads[4].id,
      phoneE164: clients[1].phoneE164,
      clientId: clients[1].id,
      bookingId: bookings[19].id,
      direction: 'outbound',
      senderKind: 'automation',
      senderName: 'Recordatorio automático',
      messageType: 'template',
      bodyText: 'Gracias por tu visita hoy en LAIKONA NAILS, Camila.',
      templateName: 'laikona_invitacion_retoque',
      templateTriggerKey: 'touchup_invite',
      deliveryStatus: 'read',
      deliveryMode: 'template',
      providerMessageId: 'sim-wamid-007',
      errorCode: null,
      errorMessage: null,
      createdAt: mexicoLocalToUtcIso(pastDays[5], '17:50'),
    },
    {
      id: deterministicUuid(410, 8),
      threadId: whatsappThreads[4].id,
      phoneE164: clients[1].phoneE164,
      clientId: clients[1].id,
      bookingId: bookings[19].id,
      direction: 'inbound',
      senderKind: 'client',
      senderName: clients[1].fullName,
      messageType: 'text',
      bodyText: '¡Muchas gracias! Quedaron preciosas.',
      templateName: null,
      templateTriggerKey: null,
      deliveryStatus: 'received',
      deliveryMode: 'inbound',
      providerMessageId: 'sim-wamid-008',
      errorCode: null,
      errorMessage: null,
      createdAt: mexicoLocalToUtcIso(pastDays[5], '18:05'),
    },
    {
      id: deterministicUuid(410, 9),
      threadId: whatsappThreads[5].id,
      phoneE164: clients[13].phoneE164,
      clientId: clients[13].id,
      bookingId: bookings[14].id,
      direction: 'outbound',
      senderKind: 'automation',
      senderName: 'Recordatorio automático',
      messageType: 'template',
      bodyText: 'Tu cita de Uñas Softgel quedó confirmada.',
      templateName: 'laikona_cita_confirmada',
      templateTriggerKey: 'booking_confirmed',
      deliveryStatus: 'delivered',
      deliveryMode: 'template',
      providerMessageId: 'sim-wamid-009',
      errorCode: null,
      errorMessage: null,
      createdAt: mexicoLocalToUtcIso(pastDays[4], '19:45'),
    },
  ];

  const scheduledNotifications = [
    {
      id: deterministicUuid(420, 1),
      bookingId: bookings[2].id,
      clientId: clients[0].id,
      workflowId: SEED_IDS.workflows.reminder24h,
      triggerKey: 'reminder_24h',
      channel: 'whatsapp',
      recipient: clients[0].phoneE164,
      scheduledFor: addMinutesToIso(bookings[2].startAt, -1440),
      status: 'sent',
      deliveryStatus: 'read',
      subject: 'Recordatorio 24h',
      previewText: 'Mañana te esperamos en LAIKONA NAILS',
      bodyText: 'Hola Sofía Ramírez, mañana te esperamos a las 10:00 AM.',
      sentAt: addMinutesToIso(bookings[2].startAt, -1439),
      errorMessage: null,
      attempts: 1,
    },
    {
      id: deterministicUuid(420, 2),
      bookingId: bookings[20].id,
      clientId: clients[0].id,
      workflowId: SEED_IDS.workflows.reminder24h,
      triggerKey: 'reminder_24h',
      channel: 'whatsapp',
      recipient: clients[0].phoneE164,
      scheduledFor: addMinutesToIso(bookings[20].startAt, -1440),
      status: 'pending',
      deliveryStatus: 'queued',
      subject: 'Recordatorio 24h',
      previewText: 'Tu cita de Retoque con Karla',
      bodyText: 'Hola Sofía Ramírez, recuerda tu cita de Retoque con Karla.',
      sentAt: null,
      errorMessage: null,
      attempts: 0,
    },
    {
      id: deterministicUuid(420, 3),
      bookingId: bookings[23].id,
      clientId: clients[6].id,
      workflowId: SEED_IDS.workflows.reminder2h,
      triggerKey: 'reminder_2h',
      channel: 'whatsapp',
      recipient: clients[6].phoneE164,
      scheduledFor: addMinutesToIso(bookings[23].startAt, -120),
      status: 'pending',
      deliveryStatus: 'queued',
      subject: 'Recordatorio 2h',
      previewText: 'Nos vemos en 2 horas en LAIKONA NAILS',
      bodyText: 'Hola Paula Herrera, te esperamos hoy en LAIKONA NAILS.',
      sentAt: null,
      errorMessage: null,
      attempts: 0,
    },
    {
      id: deterministicUuid(420, 4),
      bookingId: bookings[24].id,
      clientId: clients[11].id,
      workflowId: SEED_IDS.workflows.created,
      triggerKey: 'booking_confirmed',
      channel: 'whatsapp',
      recipient: clients[11].phoneE164,
      scheduledFor: mexicoLocalToUtcIso(pastDays[5], '19:15'),
      status: 'failed',
      deliveryStatus: 'failed',
      subject: 'Seguimiento de anticipo',
      previewText: 'Recordatorio de comprobante pendiente',
      bodyText: 'Hola Natalia Ortiz, envíanos tu comprobante para confirmar tu espacio.',
      sentAt: null,
      errorMessage:
        'Pasaron más de 24 horas desde el último mensaje de la clienta. Elige un mensaje preaprobado o abre WhatsApp directo.',
      attempts: 1,
    },
    {
      id: deterministicUuid(420, 5),
      bookingId: bookings[14].id,
      clientId: clients[13].id,
      workflowId: SEED_IDS.workflows.afterBooking,
      triggerKey: 'touchup_invite',
      channel: 'email',
      recipient: clients[13].email,
      scheduledFor: addMinutesToIso(bookings[14].endAt, 120),
      status: 'sent',
      deliveryStatus: 'sent',
      subject: '¿Qué te parecieron tus uñas en LAIKONA NAILS?',
      previewText: 'Cuéntanos tu experiencia con Karla',
      bodyText: 'Hola Ximena Reyes, gracias por visitarnos en LAIKONA NAILS.',
      sentAt: addMinutesToIso(bookings[14].endAt, 121),
      errorMessage: null,
      attempts: 1,
    },
  ];

  const funnelStages = [
    { eventType: 'page_view', count: 48 },
    { eventType: 'booking_started', count: 32 },
    { eventType: 'slot_held', count: 22 },
    { eventType: 'details_completed', count: 16 },
    { eventType: 'deposit_submitted', count: 12 },
    { eventType: 'booking_confirmed', count: 10 },
  ];
  const serviceSlugs = ['rubber', 'unas-acrilicas', 'unas-softgel', 'retoque', 'gel-semipermanente-manos'];
  const staffSlugs = [STAFF_SLUG[SEED_IDS.staff.karla], STAFF_SLUG[SEED_IDS.staff.paty], STAFF_SLUG[SEED_IDS.staff.tere]];
  const funnelEvents = [];
  let funnelSeq = 1;

  for (let s = 1; s <= 48; s += 1) {
    const dayKey = pastDays[(s - 1) % pastDays.length];
    const baseIso = mexicoLocalToUtcIso(dayKey, `${String(9 + (s % 10)).padStart(2, '0')}:${s % 2 === 0 ? '15' : '45'}`);
    const serviceSlug = serviceSlugs[s % serviceSlugs.length];
    const staffSlug = staffSlugs[s % staffSlugs.length];
    const sessionId = `sim-session-${String(s).padStart(3, '0')}`;
    funnelStages.forEach((stage, stageIdx) => {
      if (s <= stage.count) {
        funnelEvents.push({
          id: deterministicUuid(430, funnelSeq++),
          sessionId,
          eventType: stage.eventType,
          serviceSlug: stageIdx >= 1 ? serviceSlug : null,
          staffSlug: stageIdx >= 2 ? staffSlug : null,
          createdAt: addMinutesToIso(baseIso, stageIdx * 2),
        });
      }
    });
  }

  const auditLogs = [
    {
      id: deterministicUuid(440, 1),
      actorEmail: 'karla@laikona.nails',
      actorRole: 'owner',
      action: 'deposit_approved',
      entityType: 'booking',
      entityId: bookings[2].id,
      metadata: { bookingCode: bookings[2].bookingCode, amountCents: 20000 },
      createdAt: mexicoLocalToUtcIso(pastDays[0], '09:30'),
    },
    {
      id: deterministicUuid(440, 2),
      actorEmail: 'paty@laikona.nails',
      actorRole: 'admin',
      action: 'deposit_approved',
      entityType: 'booking',
      entityId: bookings[3].id,
      metadata: { bookingCode: bookings[3].bookingCode, amountCents: 20000 },
      createdAt: mexicoLocalToUtcIso(pastDays[0], '09:45'),
    },
    {
      id: deterministicUuid(440, 3),
      actorEmail: 'karla@laikona.nails',
      actorRole: 'owner',
      action: 'booking_canceled',
      entityType: 'booking',
      entityId: bookings[9].id,
      metadata: { bookingCode: bookings[9].bookingCode, reason: 'Cambio de horario laboral' },
      createdAt: mexicoLocalToUtcIso(pastDays[2], '11:20'),
    },
    {
      id: deterministicUuid(440, 4),
      actorEmail: 'karla@laikona.nails',
      actorRole: 'owner',
      action: 'whatsapp_message_sent',
      entityType: 'whatsapp_thread',
      entityId: whatsappThreads[0].id,
      metadata: { phone: clients[0].phoneE164 },
      createdAt: mexicoLocalToUtcIso(anchorDateKey, '10:50'),
    },
    {
      id: deterministicUuid(440, 5),
      actorEmail: 'karla@laikona.nails',
      actorRole: 'owner',
      action: 'workflow_updated',
      entityType: 'notification_workflow',
      entityId: SEED_IDS.workflows.reminder24h,
      metadata: { enabled: true },
      createdAt: mexicoLocalToUtcIso(pastDays[3], '19:00'),
    },
  ];

  return {
    anchorDateKey,
    pastDays,
    futureDays,
    clients,
    bookings,
    bookingAddons,
    paymentSplits,
    cashEntries,
    consents,
    reviews,
    couponRedemptions,
    inventoryStockTarget,
    inventoryMovements,
    loyaltyStamps,
    waitlistEntries,
    whatsappThreads,
    whatsappMessages,
    scheduledNotifications,
    funnelEvents,
    auditLogs,
  };
}

function sqlText(value) {
  if (value === null || value === undefined) return 'NULL';
  return `'${String(value).replace(/'/g, "''")}'`;
}

export function renderWeekSimulationSql(plan) {
  const lines = ['BEGIN;'];

  lines.push(
    'INSERT INTO public.clients (id, full_name, phone_e164, email, instagram_handle, birthday, notes, no_show_count, created_at, updated_at) VALUES',
  );
  lines.push(
    plan.clients
      .map(
        (c) =>
          `  (${sqlText(c.id)}::uuid, ${sqlText(c.fullName)}, ${sqlText(c.phoneE164)}, ${sqlText(c.email)}, ${sqlText(c.instagramHandle)}, ${sqlText(c.birthday)}::date, ${sqlText(c.notes)}, ${c.noShowCount}, ${sqlText(c.createdAt)}::timestamptz, ${sqlText(c.createdAt)}::timestamptz)`,
      )
      .join(',\n'),
  );
  lines.push(
    'ON CONFLICT (phone_e164) DO UPDATE SET full_name = EXCLUDED.full_name, email = EXCLUDED.email, instagram_handle = EXCLUDED.instagram_handle, birthday = EXCLUDED.birthday, notes = EXCLUDED.notes, no_show_count = EXCLUDED.no_show_count, updated_at = EXCLUDED.updated_at;',
  );

  lines.push('');
  lines.push(
    'INSERT INTO public.bookings (id, booking_code, manage_token, idempotency_key, service_id, extra_service_ids, staff_id, client_id, client_instagram, start_at, end_at, occupied_start_at, occupied_end_at, total_duration_minutes, subtotal_cents, discount_cents, total_price_cents, deposit_amount_cents, coupon_code, status, attendance_status, attendance_confirmed_at, confirmed_via, source, utm_source, utm_medium, utm_campaign, client_notes, internal_notes, payment_proof_url, proof_delivery_method, cancellation_reason, created_at, updated_at) VALUES',
  );
  lines.push(
    plan.bookings
      .map(
        (b) =>
          `  (${sqlText(b.id)}::uuid, ${sqlText(b.bookingCode)}, ${sqlText(b.manageToken)}, NULL, ${sqlText(b.serviceId)}::uuid, ARRAY[]::uuid[], ${sqlText(b.staffId)}::uuid, ${sqlText(b.clientId)}::uuid, ${sqlText(b.clientInstagram)}, ${sqlText(b.startAt)}::timestamptz, ${sqlText(b.endAt)}::timestamptz, ${sqlText(b.occupiedStartAt)}::timestamptz, ${sqlText(b.occupiedEndAt)}::timestamptz, ${b.totalDurationMinutes}, ${b.subtotalCents}, ${b.discountCents}, ${b.totalPriceCents}, ${b.depositAmountCents}, ${sqlText(b.couponCode)}, ${sqlText(b.status)}, ${sqlText(b.attendanceStatus)}, ${b.attendanceConfirmedAt ? `${sqlText(b.attendanceConfirmedAt)}::timestamptz` : 'NULL'}, ${sqlText(b.confirmedVia)}, ${sqlText(b.source)}, ${sqlText(b.utmSource)}, ${sqlText(b.utmMedium)}, ${sqlText(b.utmCampaign)}, ${sqlText(b.clientNotes)}, ${sqlText(b.internalNotes)}, ${sqlText(b.paymentProofUrl)}, ${sqlText(b.proofDeliveryMethod)}, ${sqlText(b.cancellationReason)}, ${sqlText(b.createdAt)}::timestamptz, ${sqlText(b.createdAt)}::timestamptz)`,
      )
      .join(',\n'),
  );
  lines.push(
    'ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, total_price_cents = EXCLUDED.total_price_cents, utm_source = EXCLUDED.utm_source, utm_medium = EXCLUDED.utm_medium, utm_campaign = EXCLUDED.utm_campaign, updated_at = EXCLUDED.updated_at;',
  );

  if (plan.bookingAddons.length > 0) {
    lines.push('');
    lines.push(
      'INSERT INTO public.booking_addons (id, booking_id, addon_id, name_snapshot, extra_minutes, extra_price_cents) VALUES',
    );
    lines.push(
      plan.bookingAddons
        .map(
          (a) =>
            `  (${sqlText(a.id)}::uuid, ${sqlText(a.bookingId)}::uuid, ${sqlText(a.addonId)}::uuid, ${sqlText(a.nameSnapshot)}, ${a.extraMinutes}, ${a.extraPriceCents})`,
        )
        .join(',\n'),
    );
    lines.push('ON CONFLICT (id) DO NOTHING;');
  }

  lines.push('');
  lines.push(
    'INSERT INTO public.payment_splits (id, booking_id, method, amount_cents, tip_cents, tip_staff_id, reference, created_at) VALUES',
  );
  lines.push(
    plan.paymentSplits
      .map(
        (s) =>
          `  (${sqlText(s.id)}::uuid, ${sqlText(s.bookingId)}::uuid, ${sqlText(s.method)}, ${s.amountCents}, ${s.tipCents}, ${s.tipStaffId ? `${sqlText(s.tipStaffId)}::uuid` : 'NULL'}, ${sqlText(s.reference)}, ${sqlText(s.createdAt)}::timestamptz)`,
      )
      .join(',\n'),
  );
  lines.push('ON CONFLICT (id) DO NOTHING;');

  lines.push('');
  lines.push(
    'INSERT INTO public.cash_register_entries (id, booking_id, staff_id, entry_type, description, amount_cents, tip_cents, commission_cents, payment_method, occurred_at, recorded_by, created_at) VALUES',
  );
  lines.push(
    plan.cashEntries
      .map(
        (e) =>
          `  (${sqlText(e.id)}::uuid, ${e.bookingId ? `${sqlText(e.bookingId)}::uuid` : 'NULL'}, ${e.staffId ? `${sqlText(e.staffId)}::uuid` : 'NULL'}, ${sqlText(e.entryType)}, ${sqlText(e.description)}, ${e.amountCents}, ${e.tipCents}, ${e.commissionCents}, ${sqlText(e.paymentMethod)}, ${sqlText(e.occurredAt)}::timestamptz, ${sqlText(e.recordedBy)}, ${sqlText(e.occurredAt)}::timestamptz)`,
      )
      .join(',\n'),
  );
  lines.push('ON CONFLICT (id) DO NOTHING;');

  lines.push('');
  lines.push(
    'INSERT INTO public.consents (id, client_id, booking_id, policy_version, accepted_at, marketing_opt_in) VALUES',
  );
  lines.push(
    plan.consents
      .map(
        (c) =>
          `  (${sqlText(c.id)}::uuid, ${sqlText(c.clientId)}::uuid, ${sqlText(c.bookingId)}::uuid, ${sqlText(c.policyVersion)}, ${sqlText(c.acceptedAt)}::timestamptz, ${c.marketingOptIn})`,
      )
      .join(',\n'),
  );
  lines.push('ON CONFLICT (id) DO NOTHING;');

  lines.push('');
  lines.push(
    'INSERT INTO public.coupon_redemptions (id, coupon_id, booking_id, client_id, amount_cents, status, created_at) VALUES',
  );
  lines.push(
    plan.couponRedemptions
      .map(
        (r) =>
          `  (${sqlText(r.id)}::uuid, ${sqlText(r.couponId)}::uuid, ${sqlText(r.bookingId)}::uuid, ${sqlText(r.clientId)}::uuid, ${r.amountCents}, ${sqlText(r.status)}, ${sqlText(r.createdAt)}::timestamptz)`,
      )
      .join(',\n'),
  );
  lines.push('ON CONFLICT (id) DO NOTHING;');
  lines.push(
    `UPDATE public.coupons SET used_count = ${plan.couponRedemptions.length} WHERE id = ${sqlText(SEED_IDS.coupons.bienvenida10)}::uuid;`,
  );

  lines.push('');
  lines.push(
    'INSERT INTO public.booking_reviews (id, booking_id, client_id, staff_id, rating, comment, clicked_google_review, created_at) VALUES',
  );
  lines.push(
    plan.reviews
      .map(
        (r) =>
          `  (${sqlText(r.id)}::uuid, ${sqlText(r.bookingId)}::uuid, ${sqlText(r.clientId)}::uuid, ${sqlText(r.staffId)}::uuid, ${r.rating}, ${sqlText(r.comment)}, ${r.clickedGoogleReview}, ${sqlText(r.createdAt)}::timestamptz)`,
      )
      .join(',\n'),
  );
  lines.push('ON CONFLICT (booking_id) DO NOTHING;');

  lines.push('');
  for (const [sku, qty] of Object.entries(plan.inventoryStockTarget)) {
    lines.push(
      `UPDATE public.inventory_items SET stock_quantity = ${qty}, updated_at = now() WHERE sku = ${sqlText(sku)};`,
    );
  }
  lines.push(
    'INSERT INTO public.inventory_movements (id, item_id, delta, reason, notes, booking_id, created_by, created_at) VALUES',
  );
  lines.push(
    plan.inventoryMovements
      .map(
        (m) =>
          `  (${sqlText(m.id)}::uuid, (SELECT id FROM public.inventory_items WHERE sku = ${sqlText(m.sku)} LIMIT 1), ${m.delta}, ${sqlText(m.reason)}, ${sqlText(m.notes)}, ${m.bookingId ? `${sqlText(m.bookingId)}::uuid` : 'NULL'}, ${sqlText(m.createdBy)}, ${sqlText(m.createdAt)}::timestamptz)`,
      )
      .join(',\n'),
  );
  lines.push('ON CONFLICT (id) DO NOTHING;');

  lines.push('');
  lines.push(
    'INSERT INTO public.loyalty_stamps (id, client_id, booking_id, program_id, stamped_date, created_at) VALUES',
  );
  lines.push(
    plan.loyaltyStamps
      .map(
        (s) =>
          `  (${sqlText(s.id)}::uuid, ${sqlText(s.clientId)}::uuid, ${sqlText(s.bookingId)}::uuid, ${sqlText(s.programId)}::uuid, ${sqlText(s.stampedDate)}::date, ${sqlText(s.createdAt)}::timestamptz)`,
      )
      .join(',\n'),
  );
  lines.push('ON CONFLICT (client_id, program_id, stamped_date) DO NOTHING;');

  lines.push('');
  lines.push(
    'INSERT INTO public.waitlist_entries (id, service_id, preferred_staff_id, desired_date, preferred_window, client_name, client_phone_e164, client_email, notes, status, created_at) VALUES',
  );
  lines.push(
    plan.waitlistEntries
      .map(
        (w) =>
          `  (${sqlText(w.id)}::uuid, ${sqlText(w.serviceId)}::uuid, ${sqlText(w.preferredStaffId)}::uuid, ${sqlText(w.desiredDate)}::date, ${sqlText(w.preferredWindow)}, ${sqlText(w.clientName)}, ${sqlText(w.clientPhoneE164)}, ${sqlText(w.clientEmail)}, ${sqlText(w.notes)}, ${sqlText(w.status)}, ${sqlText(w.createdAt)}::timestamptz)`,
      )
      .join(',\n'),
  );
  lines.push('ON CONFLICT (id) DO NOTHING;');

  lines.push('');
  lines.push(
    'INSERT INTO public.whatsapp_threads (id, phone_e164, client_id, contact_name, last_message_at, last_message_preview, last_message_direction, last_inbound_at, unread_count, has_failed_messages, is_archived, assigned_staff_id, created_at, updated_at) VALUES',
  );
  lines.push(
    plan.whatsappThreads
      .map(
        (t) =>
          `  (${sqlText(t.id)}::uuid, ${sqlText(t.phoneE164)}, ${sqlText(t.clientId)}::uuid, ${sqlText(t.contactName)}, ${sqlText(t.lastMessageAt)}::timestamptz, ${sqlText(t.lastMessagePreview)}, ${sqlText(t.lastMessageDirection)}, ${sqlText(t.lastInboundAt)}::timestamptz, ${t.unreadCount}, ${t.hasFailedMessages}, false, ${sqlText(t.assignedStaffId)}::uuid, ${sqlText(t.lastInboundAt)}::timestamptz, ${sqlText(t.lastMessageAt)}::timestamptz)`,
      )
      .join(',\n'),
  );
  lines.push(
    'ON CONFLICT (phone_e164) DO UPDATE SET unread_count = EXCLUDED.unread_count, has_failed_messages = EXCLUDED.has_failed_messages, last_message_preview = EXCLUDED.last_message_preview, last_message_at = EXCLUDED.last_message_at, last_inbound_at = EXCLUDED.last_inbound_at, updated_at = EXCLUDED.updated_at;',
  );

  lines.push('');
  lines.push(
    'INSERT INTO public.whatsapp_messages (id, thread_id, phone_e164, client_id, booking_id, direction, sender_kind, sender_name, message_type, body_text, template_name, template_trigger_key, template_params, delivery_status, delivery_mode, provider_message_id, error_code, error_message, sent_at, created_at) VALUES',
  );
  lines.push(
    plan.whatsappMessages
      .map(
        (m) =>
          `  (${sqlText(m.id)}::uuid, ${sqlText(m.threadId)}::uuid, ${sqlText(m.phoneE164)}, ${sqlText(m.clientId)}::uuid, ${sqlText(m.bookingId)}::uuid, ${sqlText(m.direction)}, ${sqlText(m.senderKind)}, ${sqlText(m.senderName)}, ${sqlText(m.messageType)}, ${sqlText(m.bodyText)}, ${sqlText(m.templateName)}, ${sqlText(m.templateTriggerKey)}, '[]'::jsonb, ${sqlText(m.deliveryStatus)}, ${sqlText(m.deliveryMode)}, ${sqlText(m.providerMessageId)}, ${sqlText(m.errorCode)}, ${sqlText(m.errorMessage)}, ${m.direction === 'inbound' ? 'NULL' : `${sqlText(m.createdAt)}::timestamptz`}, ${sqlText(m.createdAt)}::timestamptz)`,
      )
      .join(',\n'),
  );
  lines.push('ON CONFLICT (id) DO NOTHING;');

  lines.push('');
  lines.push(
    'INSERT INTO public.scheduled_notifications (id, booking_id, client_id, workflow_id, trigger_key, channel, recipient, scheduled_for, status, delivery_status, subject, preview_text, body_text, payload, attempts, max_attempts, error_message, sent_at, created_at) VALUES',
  );
  lines.push(
    plan.scheduledNotifications
      .map(
        (n) =>
          `  (${sqlText(n.id)}::uuid, ${sqlText(n.bookingId)}::uuid, ${sqlText(n.clientId)}::uuid, ${sqlText(n.workflowId)}::uuid, ${sqlText(n.triggerKey)}, ${sqlText(n.channel)}, ${sqlText(n.recipient)}, ${sqlText(n.scheduledFor)}::timestamptz, ${sqlText(n.status)}, ${sqlText(n.deliveryStatus)}, ${sqlText(n.subject)}, ${sqlText(n.previewText)}, ${sqlText(n.bodyText)}, '{}'::jsonb, ${n.attempts}, 3, ${sqlText(n.errorMessage)}, ${n.sentAt ? `${sqlText(n.sentAt)}::timestamptz` : 'NULL'}, ${sqlText(n.scheduledFor)}::timestamptz)`,
      )
      .join(',\n'),
  );
  lines.push('ON CONFLICT (id) DO NOTHING;');

  const monthKey = plan.anchorDateKey.slice(0, 7);
  lines.push('');
  lines.push(
    `INSERT INTO public.whatsapp_monthly_usage (month_key, sent_count, quota_limit, updated_at) VALUES (${sqlText(monthKey)}, 14, 500, now()) ON CONFLICT (month_key) DO UPDATE SET sent_count = EXCLUDED.sent_count, updated_at = now();`,
  );

  lines.push('');
  lines.push(
    'INSERT INTO public.funnel_events (id, session_id, event_type, service_slug, staff_slug, created_at) VALUES',
  );
  lines.push(
    plan.funnelEvents
      .map(
        (f) =>
          `  (${sqlText(f.id)}::uuid, ${sqlText(f.sessionId)}, ${sqlText(f.eventType)}, ${sqlText(f.serviceSlug)}, ${sqlText(f.staffSlug)}, ${sqlText(f.createdAt)}::timestamptz)`,
      )
      .join(',\n'),
  );
  lines.push('ON CONFLICT (id) DO NOTHING;');

  lines.push('');
  lines.push(
    'INSERT INTO public.audit_logs (id, actor_id, actor_email, actor_role, action, entity_type, entity_id, metadata, created_at) VALUES',
  );
  lines.push(
    plan.auditLogs
      .map(
        (a) =>
          `  (${sqlText(a.id)}::uuid, COALESCE((SELECT id::text FROM public.admin_users WHERE email = ${sqlText(a.actorEmail)} LIMIT 1), 'adm-owner'), ${sqlText(a.actorEmail)}, ${sqlText(a.actorRole)}, ${sqlText(a.action)}, ${sqlText(a.entityType)}, ${sqlText(a.entityId)}, ${sqlText(JSON.stringify(a.metadata))}::jsonb, ${sqlText(a.createdAt)}::timestamptz)`,
      )
      .join(',\n'),
  );
  lines.push('ON CONFLICT (id) DO NOTHING;');

  lines.push('COMMIT;');

  return lines.join('\n');
}

function cookieHeaderFromResponse(response) {
  const getSetCookie = response.headers.getSetCookie?.bind(response.headers);
  const raw = getSetCookie ? getSetCookie() : [];
  if (raw.length > 0) {
    return raw.map((item) => item.split(';')[0]?.trim()).filter(Boolean).join('; ');
  }
  const single = response.headers.get('set-cookie');
  return single ? single.split(';')[0]?.trim() || '' : '';
}

async function fetchJsonChecked(url, init) {
  const response = await fetch(url, init);
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: response.status, headers: response.headers, json, text, response };
}

export async function runHttpReset({
  baseUrl,
  adminEmail,
  adminPassword,
  ownerPin,
}) {
  const root = baseUrl.replace(/\/+$/, '');
  const loginPayload = adminPassword
    ? { email: adminEmail, password: adminPassword }
    : { email: adminEmail };

  const loginRes = await fetchJsonChecked(`${root}/api/admin/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(loginPayload),
  });
  assert.equal(
    loginRes.status,
    200,
    `Admin login failed (${loginRes.status}): ${loginRes.text}`,
  );
  const cookie = cookieHeaderFromResponse(loginRes.response);
  assert.ok(cookie.length > 0, 'Expected session cookie from /api/admin/session');

  try {
    const resetHeaders = {
      'Content-Type': 'application/json',
      cookie,
    };
    if (ownerPin) {
      resetHeaders['x-owner-pin'] = ownerPin;
    }

    const resetRes = await fetchJsonChecked(`${root}/api/admin/operations`, {
      method: 'POST',
      headers: resetHeaders,
      body: JSON.stringify({
        kind: 'reset_client_data',
        confirmationText: 'BORRAR CLIENTAS',
      }),
    });
    assert.equal(
      resetRes.status,
      200,
      `reset_client_data failed (${resetRes.status}): ${resetRes.text}`,
    );

    const overviewRes = await fetchJsonChecked(`${root}/api/admin/overview`, {
      headers: { cookie },
    });
    assert.equal(
      overviewRes.status,
      200,
      `overview check failed (${overviewRes.status}): ${overviewRes.text}`,
    );

    const overview = overviewRes.json;
    assert.equal(overview.clients.length, 0, 'Expected 0 clients after reset');
    assert.equal(overview.bookings.length, 0, 'Expected 0 bookings after reset');
    assert.equal(overview.cashEntries.length, 0, 'Expected 0 cashEntries after reset');
    assert.equal(overview.waitlist.length, 0, 'Expected 0 waitlist after reset');
    assert.equal(overview.inventory.length, 4, 'Expected 4 base inventory items after reset');

    return {
      ok: true,
      result: resetRes.json?.result ?? null,
      overviewSummary: {
        clients: overview.clients.length,
        bookings: overview.bookings.length,
        cashEntries: overview.cashEntries.length,
        waitlist: overview.waitlist.length,
        inventory: overview.inventory.length,
        services: overview.services.length,
        staff: overview.staff.length,
      },
    };
  } finally {
    await fetch(`${root}/api/admin/session`, {
      method: 'DELETE',
      headers: { cookie },
    }).catch(() => {});
  }
}

export async function runLiveActions({
  baseUrl,
  adminEmail,
  adminPassword,
}) {
  const root = baseUrl.replace(/\/+$/, '');
  const bootstrapRes = await fetchJsonChecked(`${root}/api/public/bootstrap`);
  assert.equal(bootstrapRes.status, 200, `bootstrap failed: ${bootstrapRes.text}`);

  const services = bootstrapRes.json?.services ?? [];
  const primaryService =
    services.find((s) => s.slug === 'rubber') ?? services[0];
  assert.ok(primaryService?.id, 'Expected at least one active service in bootstrap');

  const sessionId = `sim-live-${crypto.randomUUID().slice(0, 8)}`;
  for (const eventType of ['page_view', 'booking_started']) {
    const evtRes = await fetchJsonChecked(`${root}/api/analytics/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId,
        eventType,
        serviceSlug: primaryService.slug,
      }),
    });
    assert.ok(
      evtRes.status >= 200 && evtRes.status < 300,
      `analytics ${eventType} failed: ${evtRes.status}`,
    );
  }

  const futureStartDate = shiftDateKey(getMexicoDateKey(), 2);
  const availRes = await fetchJsonChecked(
    `${root}/api/availability?mode=quick_search&serviceId=${encodeURIComponent(primaryService.id)}&startDate=${encodeURIComponent(futureStartDate)}&days=14&limit=8`,
  );
  assert.equal(availRes.status, 200, `availability quick_search failed: ${availRes.text}`);
  const slots = availRes.json?.slots ?? [];
  assert.ok(slots.length >= 2, 'Expected at least 2 available future slots');

  const slotA = slots[0];
  const slotB = slots[slots.length - 1];

  const holdRes = await fetchJsonChecked(`${root}/api/slot-holds`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      serviceId: primaryService.id,
      staffId: slotA.staffId,
      startAt: slotA.startAt,
    }),
  });
  assert.equal(holdRes.status, 200, `slot-hold failed: ${holdRes.text}`);
  const clientCookie = cookieHeaderFromResponse(holdRes.response);
  const holdId = holdRes.json?.hold?.id;
  assert.ok(holdId, 'Expected holdId from /api/slot-holds');

  const phoneNum = `2229${String(Math.floor(100000 + Math.random() * 899999))}`;
  const bookingRes = await fetchJsonChecked(`${root}/api/bookings`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(clientCookie ? { cookie: clientCookie } : {}),
    },
    body: JSON.stringify({
      serviceId: primaryService.id,
      staffId: slotA.staffId,
      startAt: slotA.startAt,
      holdId,
      clientName: 'Lucía Morales',
      clientPhone: phoneNum,
      clientEmail: 'lucia.morales.sim@ejemplo.mx',
      clientInstagram: '@luciam.sim',
      proofDeliveryMethod: 'web_link',
      paymentProofUrl: 'https://www.mercadopago.com.mx/comprobantes/spei-live-sim',
      utmSource: 'ig_bio',
      utmMedium: 'links',
      privacyConsentAccepted: true,
      marketingOptIn: true,
    }),
  });
  assert.equal(bookingRes.status, 201, `POST /api/bookings failed: ${bookingRes.text}`);
  const createdBooking = bookingRes.json?.booking;
  assert.ok(createdBooking?.id, 'Expected created booking id');

  const waitlistRes = await fetchJsonChecked(`${root}/api/waitlist`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      serviceId: primaryService.id,
      preferredStaffId: slotB.staffId,
      desiredDate: futureStartDate,
      preferredWindow: 'morning',
      clientName: 'Elena Vargas',
      clientPhoneE164: '+522228812345',
      clientEmail: 'elena.vargas.sim@ejemplo.mx',
      notes: 'Simulación lista de espera',
    }),
  });
  assert.equal(waitlistRes.status, 201, `POST /api/waitlist failed: ${waitlistRes.text}`);

  const loginRes = await fetchJsonChecked(`${root}/api/admin/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(
      adminPassword ? { email: adminEmail, password: adminPassword } : { email: adminEmail },
    ),
  });
  assert.equal(loginRes.status, 200, `Admin login failed: ${loginRes.text}`);
  const adminCookie = cookieHeaderFromResponse(loginRes.response);

  try {
    const approveRes = await fetchJsonChecked(`${root}/api/admin/bookings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({
        bookingId: createdBooking.id,
        status: 'confirmed',
        paymentMethod: 'transfer',
      }),
    });
    assert.equal(approveRes.status, 200, `confirm deposit failed: ${approveRes.text}`);

    const checkInRes = await fetchJsonChecked(`${root}/api/admin/bookings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', cookie: adminCookie },
      body: JSON.stringify({
        bookingId: createdBooking.id,
        action: 'check_in',
      }),
    });
    assert.equal(checkInRes.status, 200, `check_in failed: ${checkInRes.text}`);

    const remainingCents = Math.max(
      0,
      Number(createdBooking.totalPriceCents) - Number(createdBooking.depositAmountCents ?? 0),
    );
    const completeBody =
      remainingCents > 0
        ? {
            action: 'checkout_split',
            bookingId: createdBooking.id,
            splits: [
              {
                method: 'card',
                amountCents: remainingCents,
                tipCents: 3000,
                tipStaffId: slotA.staffId,
                reference: 'Liquidación simulación',
              },
            ],
            markCompleted: true,
          }
        : {
            bookingId: createdBooking.id,
            status: 'completed',
            paymentMethod: 'transfer',
          };
    const completeRes = await fetchJsonChecked(`${root}/api/admin/bookings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', cookie: adminCookie },
      body: JSON.stringify(completeBody),
    });
    assert.equal(completeRes.status, 200, `complete booking failed: ${completeRes.text}`);

    const overviewRes = await fetchJsonChecked(`${root}/api/admin/overview`, {
      headers: { cookie: adminCookie },
    });
    assert.equal(overviewRes.status, 200);
    const firstOil = (overviewRes.json?.inventory ?? []).find((i) => i.isForRetail);
    if (firstOil) {
      const invRes = await fetchJsonChecked(`${root}/api/admin/operations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: adminCookie },
        body: JSON.stringify({
          kind: 'inventory',
          data: {
            itemId: firstOil.id,
            delta: -1,
            reason: 'retail_sale',
            notes: 'Venta en mostrador (simulación)',
          },
        }),
      });
      assert.equal(invRes.status, 200, `inventory adjust failed: ${invRes.text}`);
    }

    const reportsRes = await fetchJsonChecked(`${root}/api/admin/reports?period=month`, {
      headers: { cookie: adminCookie },
    });
    assert.equal(reportsRes.status, 200, `reports failed: ${reportsRes.text}`);

    return {
      ok: true,
      bookingCode: createdBooking.bookingCode,
      waitlistId: waitlistRes.json?.entry?.id ?? null,
      reportsTotalBookings: reportsRes.json?.summary?.totalBookings ?? 0,
      acquisitionChannelsCount: (reportsRes.json?.acquisitionChannels ?? []).length,
    };
  } finally {
    await fetch(`${root}/api/admin/session`, {
      method: 'DELETE',
      headers: { cookie: adminCookie },
    }).catch(() => {});
  }
}

function parseCliArgs(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) {
      flags[key] = true;
    } else {
      flags[key] = next;
      i += 1;
    }
  }
  return flags;
}

async function main() {
  const flags = parseCliArgs(process.argv.slice(2));

  if (flags['emit-reset-sql']) {
    process.stdout.write(`${renderResetSql()}\n`);
    return;
  }

  if (flags['emit-week-sql']) {
    const anchor =
      typeof flags['anchor-date'] === 'string'
        ? flags['anchor-date']
        : getMexicoDateKey();
    const plan = buildWeekSimulationPlan(anchor);
    process.stdout.write(`${renderWeekSimulationSql(plan)}\n`);
    return;
  }

  if (flags['reset-http']) {
    const baseUrl =
      typeof flags['base-url'] === 'string'
        ? flags['base-url']
        : 'http://127.0.0.1:3100';
    const adminEmail =
      typeof flags['admin-email'] === 'string'
        ? flags['admin-email']
        : 'duena@nails.studio';
    const adminPassword =
      typeof flags['admin-password'] === 'string' ? flags['admin-password'] : undefined;
    const ownerPin =
      typeof flags['owner-pin'] === 'string' ? flags['owner-pin'] : undefined;
    const summary = await runHttpReset({
      baseUrl,
      adminEmail,
      adminPassword,
      ownerPin,
    });
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
    return;
  }

  if (flags['run-live-actions']) {
    const baseUrl =
      typeof flags['base-url'] === 'string'
        ? flags['base-url']
        : 'http://127.0.0.1:3100';
    const adminEmail =
      typeof flags['admin-email'] === 'string'
        ? flags['admin-email']
        : 'duena@nails.studio';
    const adminPassword =
      typeof flags['admin-password'] === 'string' ? flags['admin-password'] : undefined;
    const summary = await runLiveActions({
      baseUrl,
      adminEmail,
      adminPassword,
    });
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
    return;
  }

  process.stderr.write(
    'Uso: node scripts/simulate-week-demo.mjs [--emit-reset-sql | --emit-week-sql [--anchor-date YYYY-MM-DD] | --reset-http --base-url <url> --admin-email <email> [--admin-password <pass>] [--owner-pin <pin>] | --run-live-actions --base-url <url> --admin-email <email> [--admin-password <pass>]]\n',
  );
  process.exitCode = 1;
}

const isEntrypoint =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  await main();
}

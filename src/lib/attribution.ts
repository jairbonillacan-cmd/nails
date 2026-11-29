import type { BookingSource } from './types';

export type AttributionChannelKey =
  | 'ig_bio'
  | 'ig_social'
  | 'qr_salon'
  | 'retoque'
  | 'whatsapp'
  | 'google'
  | 'recepcion'
  | 'directo';

export const ATTRIBUTION_CHANNEL_LABELS: Record<AttributionChannelKey, string> = {
  ig_bio: 'Instagram Bio (/links)',
  ig_social: 'Instagram Reels e historias',
  qr_salon: 'Código QR en el salón',
  retoque: 'Enlace de retoque (+21 días)',
  whatsapp: 'WhatsApp',
  google: 'Google y Mapa',
  recepcion: 'Agendada en el salón',
  directo: 'Página web directa',
};

const MAX_UTM_LENGTH = 60;
const ONLY_DIGITS_PII_RE = /^\d{7,}$/;

export function sanitizeUtmToken(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_')
    .replace(/[^a-z0-9_-]+/g, '')
    .replace(/[_-]{2,}/g, '_')
    .replace(/^[_-]+|[_-]+$/g, '')
    .slice(0, MAX_UTM_LENGTH);
  if (!cleaned || ONLY_DIGITS_PII_RE.test(cleaned)) {
    return null;
  }
  return cleaned;
}

export function classifyAttributionChannel(input: {
  source: BookingSource;
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
}): AttributionChannelKey {
  if (input.source === 'manual' || input.source === 'walk_in') {
    return 'recepcion';
  }
  const source = sanitizeUtmToken(input.utmSource);
  const medium = sanitizeUtmToken(input.utmMedium);
  const campaign = sanitizeUtmToken(input.utmCampaign);

  if (
    input.source === 'whatsapp' ||
    source === 'whatsapp' ||
    source === 'wa' ||
    source?.startsWith('whatsapp_')
  ) {
    return 'whatsapp';
  }
  if (source === 'retoque' || campaign?.includes('retoque')) {
    return 'retoque';
  }
  if (medium === 'qr' || source === 'qr' || source?.startsWith('qr_')) {
    return 'qr_salon';
  }
  if (
    source === 'ig_bio' ||
    ((source === 'instagram' || source?.startsWith('ig')) &&
      (medium === 'links' || medium === 'bio'))
  ) {
    return 'ig_bio';
  }
  if (source === 'instagram' || source === 'ig' || source?.startsWith('ig_')) {
    return 'ig_social';
  }
  if (
    source === 'google' ||
    source?.startsWith('google_') ||
    source === 'gmaps' ||
    medium === 'maps'
  ) {
    return 'google';
  }
  return 'directo';
}

export function appendUtmParams(
  pathOrUrl: string,
  params: {
    utmSource: string;
    utmMedium?: string;
    utmCampaign?: string;
  },
): string {
  const cleanSource = sanitizeUtmToken(params.utmSource);
  if (!cleanSource) return pathOrUrl;
  const cleanMedium = sanitizeUtmToken(params.utmMedium);
  const cleanCampaign = sanitizeUtmToken(params.utmCampaign);

  const hashIdx = pathOrUrl.indexOf('#');
  const hash = hashIdx >= 0 ? pathOrUrl.slice(hashIdx) : '';
  const withoutHash = hashIdx >= 0 ? pathOrUrl.slice(0, hashIdx) : pathOrUrl;
  const queryIdx = withoutHash.indexOf('?');
  const base = queryIdx >= 0 ? withoutHash.slice(0, queryIdx) : withoutHash;
  const search = new URLSearchParams(queryIdx >= 0 ? withoutHash.slice(queryIdx + 1) : '');

  search.set('utm_source', cleanSource);
  if (cleanMedium) {
    search.set('utm_medium', cleanMedium);
  }
  if (cleanCampaign) {
    search.set('utm_campaign', cleanCampaign);
  }

  const qs = search.toString();
  return `${base}${qs ? `?${qs}` : ''}${hash}`;
}

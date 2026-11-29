'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { sanitizeUtmToken } from '../attribution';

const STORAGE_KEY = 'laikona_booking_utm_v1';
const STORAGE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface BookingAttributionValues {
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
}

interface StoredAttribution extends BookingAttributionValues {
  savedAt: number;
}

const EMPTY_ATTRIBUTION: BookingAttributionValues = {
  utmSource: null,
  utmMedium: null,
  utmCampaign: null,
};

let cachedRawValue: string | null | undefined;
let cachedParsedValue: BookingAttributionValues = EMPTY_ATTRIBUTION;
const listeners = new Set<() => void>();

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

function subscribeAttribution(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getServerSnapshot(): BookingAttributionValues {
  return EMPTY_ATTRIBUTION;
}

function readFromSearchParams(
  searchParams: { get(name: string): string | null } | null,
): BookingAttributionValues {
  if (!searchParams) return EMPTY_ATTRIBUTION;
  return {
    utmSource: sanitizeUtmToken(searchParams.get('utm_source')),
    utmMedium: sanitizeUtmToken(searchParams.get('utm_medium')),
    utmCampaign: sanitizeUtmToken(searchParams.get('utm_campaign')),
  };
}

function hasAnyValue(values: BookingAttributionValues): boolean {
  return Boolean(values.utmSource || values.utmMedium || values.utmCampaign);
}

function readStoredAttribution(): BookingAttributionValues {
  if (typeof window === 'undefined') return EMPTY_ATTRIBUTION;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (raw === cachedRawValue) {
      return cachedParsedValue;
    }
    cachedRawValue = raw;
    if (!raw) {
      cachedParsedValue = EMPTY_ATTRIBUTION;
      return cachedParsedValue;
    }
    const parsed = JSON.parse(raw) as Partial<StoredAttribution> | null;
    if (!parsed || typeof parsed.savedAt !== 'number') {
      cachedParsedValue = EMPTY_ATTRIBUTION;
      return cachedParsedValue;
    }
    if (Date.now() - parsed.savedAt > STORAGE_TTL_MS) {
      window.sessionStorage.removeItem(STORAGE_KEY);
      cachedRawValue = null;
      cachedParsedValue = EMPTY_ATTRIBUTION;
      return cachedParsedValue;
    }
    cachedParsedValue = {
      utmSource: sanitizeUtmToken(parsed.utmSource),
      utmMedium: sanitizeUtmToken(parsed.utmMedium),
      utmCampaign: sanitizeUtmToken(parsed.utmCampaign),
    };
    return cachedParsedValue;
  } catch {
    return EMPTY_ATTRIBUTION;
  }
}

function writeStoredAttribution(values: BookingAttributionValues): void {
  if (typeof window === 'undefined' || !hasAnyValue(values)) return;
  try {
    const payload: StoredAttribution = {
      ...values,
      savedAt: Date.now(),
    };
    const serialized = JSON.stringify(payload);
    window.sessionStorage.setItem(STORAGE_KEY, serialized);
    cachedRawValue = serialized;
    cachedParsedValue = values;
    notifyListeners();
  } catch {
    return;
  }
}

export function useBookingAttribution(
  searchParams: { get(name: string): string | null } | null,
): BookingAttributionValues {
  const fromUrl = readFromSearchParams(searchParams);
  const urlSource = fromUrl.utmSource;
  const urlMedium = fromUrl.utmMedium;
  const urlCampaign = fromUrl.utmCampaign;

  const stored = useSyncExternalStore(
    subscribeAttribution,
    readStoredAttribution,
    getServerSnapshot,
  );

  useEffect(() => {
    const currentFromUrl: BookingAttributionValues = {
      utmSource: urlSource,
      utmMedium: urlMedium,
      utmCampaign: urlCampaign,
    };
    if (hasAnyValue(currentFromUrl)) {
      writeStoredAttribution(currentFromUrl);
    }
  }, [urlSource, urlMedium, urlCampaign]);

  if (hasAnyValue(fromUrl)) {
    return fromUrl;
  }
  return stored;
}

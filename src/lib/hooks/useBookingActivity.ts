'use client';

import type { BookingActivityResponseDTO } from '@/lib/booking/activity';
import { fetchAdminJson, useAdminCachedQuery } from './useAdminCache';

function bookingActivityKey(bookingId: string): string {
  return `/api/admin/bookings/activity?bookingId=${encodeURIComponent(bookingId)}`;
}

export function useBookingActivity(bookingId: string | null, revalidateKey: string) {
  const key = bookingId ? bookingActivityKey(bookingId) : null;
  return useAdminCachedQuery<BookingActivityResponseDTO>(
    key,
    (signal) => fetchAdminJson<BookingActivityResponseDTO>(key ?? '', signal),
    { enabled: Boolean(key), staleTimeMs: 15_000, revalidateKey },
  );
}

import {
  selectClientPortalProfile,
  type ClientPortalHistoryContext,
} from '../client-account';
import type { ClientPortalProfile } from '../contracts';
import type { PublicServiceDTO, PublicStaffDTO } from '../public-dto';
import { getRepository } from '../repositories/db';
import { readClientPortalSession } from './client-portal-otp';

export async function readSignedInClientProfile(catalog?: {
  services: readonly PublicServiceDTO[];
  staff: readonly PublicStaffDTO[];
}): Promise<ClientPortalProfile | null> {
  const session = await readClientPortalSession();
  if (!session) return null;
  const repo = getRepository();
  const record = await repo.getClientPortalRecordByPhone(session.phoneE164);
  const clientPackages = record.client
    ? await repo.listClientPackages(record.client.id)
    : [];
  const redeemablePackages = clientPackages
    .filter((pkg) => pkg.status === 'active' && !pkg.isExpired && pkg.remainingSessions >= 1)
    .map((pkg) => ({
      id: pkg.id,
      packageName: pkg.packageName,
      serviceId: pkg.serviceId,
      serviceName: pkg.serviceName,
      remainingSessions: pkg.remainingSessions,
      expiresAt: pkg.expiresAt,
    }));
  const history: ClientPortalHistoryContext | undefined =
    record.client && catalog
      ? {
          bookings: record.latestBooking ? [record.latestBooking] : [],
          services: catalog.services.map((srv) => ({
            id: srv.id,
            slug: srv.slug,
            name: srv.name,
            isActive: true,
            isPrivate: srv.isPrivate,
          })),
          staff: catalog.staff.map((member) => ({
            id: member.id,
            bookingSlug: member.bookingSlug,
            name: member.name,
            isActive: true,
          })),
        }
      : undefined;
  const profile = selectClientPortalProfile(
    record.client ? [record.client] : [],
    session.phoneE164,
    history,
  );
  return {
    ...profile,
    redeemablePackages,
  };
}

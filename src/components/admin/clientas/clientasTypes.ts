import {
  formatInstagramDisplay,
  formatInstagramUrl,
  normalizeSearchText,
} from '@/lib/format';
import type {
  InactiveReactivationCandidate,
  UpcomingBirthdayCandidate,
} from '@/lib/campaigns/retention';
import type { CampaignDispatchLog, ClientPackage } from '@/lib/types';

export interface ClientPackageRow extends ClientPackage {
  clientName: string;
  serviceName: string;
  remainingSessions: number;
  isExpired: boolean;
}

export interface CampaignsPayload {
  todayKey: string;
  birthdayWindowDays: number;
  inactiveDays: number;
  birthdays: UpcomingBirthdayCandidate[];
  reactivation: InactiveReactivationCandidate[];
  recentDispatches: CampaignDispatchLog[];
}

export interface BannerNotice {
  status: 'success' | 'error';
  title: string;
  whatsappUrl?: string;
}

export interface InactiveClientRow {
  clientId: string;
  fullName: string;
  phoneE164: string;
  instagramHandle: string | null;
  lastVisitAt: string | null;
  daysSinceLastVisit: number | null;
  totalVisits: number;
}

export const INACTIVE_DAY_PRESETS = [
  { days: 21, label: '21 días · Retoque' },
  { days: 30, label: '30 días' },
  { days: 45, label: '45 días · Te extrañamos' },
  { days: 60, label: '60 días' },
] as const;

export { formatInstagramDisplay, formatInstagramUrl };

export function formatCampaignPreviewDisplay(message: string): string {
  return message.replace(/https?:\/\/\S+/gi, 'tu página de citas');
}

export function getInitialLetter(fullName: string): string {
  const first = normalizeSearchText(fullName).toUpperCase().charAt(0);
  return /^[A-Z]$/.test(first) ? first : '#';
}

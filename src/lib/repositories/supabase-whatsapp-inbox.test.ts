import { describe, expect, it } from 'vitest';
import { systemClock } from '../clock';
import { createSupabaseRepository } from './supabase-repo';
import { createSupabaseWhatsAppInboxMethods } from './supabase-whatsapp-inbox';
import type { SalonRepository } from './port';

const WHATSAPP_INBOX_METHODS = [
  'listWhatsAppThreads',
  'getWhatsAppThreadDetail',
  'getWhatsAppMessageById',
  'recordWhatsAppMessage',
  'resolveRetriedWhatsAppMessage',
  'updateWhatsAppMessageStatusByProviderId',
  'markWhatsAppThreadRead',
  'getWhatsAppThreadWindow',
  'getWhatsAppUnreadSummary',
] as const satisfies ReadonlyArray<keyof SalonRepository>;

describe('Supabase WhatsApp inbox module', () => {
  it('provides exactly the inbox methods the repository delegates to it', () => {
    const methods = createSupabaseWhatsAppInboxMethods(
      () => {
        throw new Error('client not needed to build the methods');
      },
      systemClock,
    );
    expect(Object.keys(methods).sort()).toEqual([...WHATSAPP_INBOX_METHODS].sort());
  });

  it('keeps every inbox method on the composed Supabase repository', () => {
    const repository = createSupabaseRepository();
    for (const name of WHATSAPP_INBOX_METHODS) {
      expect(typeof repository[name], name).toBe('function');
    }
  });
});

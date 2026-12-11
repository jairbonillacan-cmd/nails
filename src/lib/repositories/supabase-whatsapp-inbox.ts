import type { SupabaseClient } from '@supabase/supabase-js';
import { isActiveBookingStatus } from '../booking/state-machine';
import type { Clock } from '../clock';
import { humanizeError } from '../errors/humanize';
import { normalizePhoneE164, phonesMatchE164 } from '../format';
import {
  canonicalizeWhatsAppPhoneE164,
  computeWhatsAppServiceWindow,
  resolveNextDeliveryStatus,
} from '../notifications/whatsapp-inbox';
import type {
  WhatsAppInboxSummaryDTO,
  WhatsAppServiceWindowDTO,
  WhatsAppThreadBookingContextDTO,
  WhatsAppThreadSummaryDTO,
} from '../contracts/whatsapp';
import type { AdminRole, Booking, WhatsAppMessage, WhatsAppThread } from '../types';
import type { Database } from './database.types';
import {
  PolicyError,
  type GetWhatsAppThreadDetailParams,
  type ListWhatsAppThreadsParams,
  type RecordWhatsAppMessageInput,
  type ResolveRetriedWhatsAppMessageInput,
  type UpdateWhatsAppMessageStatusInput,
  type WhatsAppThreadDetailData,
} from './port';
import {
  mapBookingRow,
  mapClientRow,
  mapWhatsAppMessageRow,
  mapWhatsAppThreadRow,
  toUuidOrNull,
  type Tables,
} from './supabase-mappers';
import { phoneLookupVariants } from './supabase-lookups';

export function createSupabaseWhatsAppInboxMethods(
  getClient: () => SupabaseClient<Database>,
  clock: Clock,
) {
  return {
    async listWhatsAppThreads(
      params?: ListWhatsAppThreadsParams,
    ): Promise<{ threads: WhatsAppThreadSummaryDTO[]; summary: WhatsAppInboxSummaryDTO }> {
      const supabase = getClient();
      const nowMs = params?.nowMs ?? clock.nowMs();
      const role = params?.role;
      const staffMemberId = params?.staffMemberId ?? null;
      const isSpecialist = role === 'specialist';

      const [threadsRes, servicesRes, staffRes, notifsRes] = await Promise.all([
        supabase
          .from('whatsapp_threads')
          .select('*')
          .eq('is_archived', false)
          .order('last_message_at', { ascending: false, nullsFirst: false })
          .limit(150),
        supabase.from('services').select('id, name'),
        supabase.from('staff_members').select('id, name'),
        supabase
          .from('scheduled_notifications')
          .select('id, booking_id, client_id, status')
          .in('status', ['pending', 'failed'])
          .limit(500),
      ]);

      const threads = (threadsRes.data ?? []).map(mapWhatsAppThreadRow);
      const threadIds = threads.map((t) => t.id);
      const threadClientIds = Array.from(
        new Set(
          threads
            .map((t) => t.clientId)
            .filter((id): id is string => Boolean(id)),
        ),
      );
      const unlinkedPhoneVariants = Array.from(
        new Set(
          threads
            .filter((t) => !t.clientId)
            .flatMap((t) => {
              const canonical =
                canonicalizeWhatsAppPhoneE164(t.phoneE164) ||
                normalizePhoneE164(t.phoneE164);
              return canonical ? phoneLookupVariants(canonical) : [];
            }),
        ),
      );

      type ProjectedThreadClientRow = {
        id: string;
        full_name: string;
        phone_e164: string;
        email: string | null;
        instagram_handle?: string | null;
      };

      const [messagesRes, clientsByIdRes, clientsByPhoneRes] = await Promise.all([
        threadIds.length > 0
          ? supabase
              .from('whatsapp_messages')
              .select('thread_id, delivery_status, sender_kind, created_at')
              .in('thread_id', threadIds)
              .order('created_at', { ascending: false })
              .limit(Math.min(1000, threadIds.length * 4))
          : Promise.resolve({
              data: [] as Array<{
                thread_id: string;
                delivery_status: WhatsAppMessage['deliveryStatus'];
                sender_kind: WhatsAppMessage['senderKind'];
                created_at: string;
              }>,
            }),
        threadClientIds.length > 0
          ? supabase
              .from('clients')
              .select('id, full_name, phone_e164, email, instagram_handle')
              .in('id', threadClientIds)
          : Promise.resolve({ data: [] as ProjectedThreadClientRow[] }),
        unlinkedPhoneVariants.length > 0
          ? supabase
              .from('clients')
              .select('id, full_name, phone_e164, email, instagram_handle')
              .in('phone_e164', unlinkedPhoneVariants)
          : Promise.resolve({ data: [] as ProjectedThreadClientRow[] }),
      ]);

      const clientRowById = new Map<string, ProjectedThreadClientRow>();
      for (const row of [...(clientsByIdRes.data ?? []), ...(clientsByPhoneRes.data ?? [])]) {
        clientRowById.set(row.id, row);
      }
      const clients = Array.from(clientRowById.values()).map((row) => ({
        id: row.id,
        fullName: row.full_name,
        phoneE164: row.phone_e164,
        email: row.email,
        instagramHandle: row.instagram_handle ?? null,
      }));

      const allReferencedClientIds = Array.from(
        new Set([...threadClientIds, ...clients.map((c) => c.id)]),
      );
      const notifBookingIds = Array.from(
        new Set(
          (notifsRes.data ?? [])
            .map((n) => n.booking_id)
            .filter((id): id is string => Boolean(id)),
        ),
      );

      type ProjectedThreadBookingRow = {
        id: string;
        booking_code: string;
        client_id: string;
        service_id: string;
        staff_id: string;
        start_at: string;
        end_at: string;
        status: Booking['status'];
        attendance_status?: Booking['attendanceStatus'];
        total_price_cents: number;
        deposit_amount_cents: number;
        manage_token: string;
      };

      const bookingColumns =
        'id, booking_code, client_id, service_id, staff_id, start_at, end_at, status, attendance_status, total_price_cents, deposit_amount_cents, manage_token';
      const bookingQueries: Array<PromiseLike<{ data: ProjectedThreadBookingRow[] | null }>> = [];
      if (allReferencedClientIds.length > 0) {
        bookingQueries.push(
          supabase
            .from('bookings')
            .select(bookingColumns)
            .in('client_id', allReferencedClientIds),
        );
      }
      if (isSpecialist && staffMemberId && notifBookingIds.length > 0) {
        bookingQueries.push(
          supabase
            .from('bookings')
            .select(bookingColumns)
            .eq('staff_id', staffMemberId)
            .in('id', notifBookingIds),
        );
      }
      const bookingQueryResults = await Promise.all(bookingQueries);
      const bookingRowById = new Map<string, ProjectedThreadBookingRow>();
      for (const res of bookingQueryResults) {
        for (const row of res.data ?? []) {
          bookingRowById.set(row.id, row);
        }
      }

      const bookings = Array.from(bookingRowById.values()).map((row) => ({
        id: row.id,
        bookingCode: row.booking_code,
        manageToken: row.manage_token,
        serviceId: row.service_id,
        staffId: row.staff_id,
        clientId: row.client_id,
        startAt: row.start_at,
        endAt: row.end_at,
        status: row.status,
        attendanceStatus: row.attendance_status ?? 'pending',
        totalPriceCents: row.total_price_cents,
        depositAmountCents: row.deposit_amount_cents,
      }));
      const serviceNameById = new Map(
        (servicesRes.data ?? []).map((s) => [s.id, s.name]),
      );
      const staffNameById = new Map(
        (staffRes.data ?? []).map((s) => [s.id, s.name]),
      );

      const latestMsgByThread = new Map<
        string,
        {
          deliveryStatus: WhatsAppMessage['deliveryStatus'];
          senderKind: WhatsAppMessage['senderKind'];
        }
      >();
      const failedThreadIds = new Set<string>();
      for (const m of messagesRes.data ?? []) {
        if (!latestMsgByThread.has(m.thread_id)) {
          latestMsgByThread.set(m.thread_id, {
            deliveryStatus: m.delivery_status,
            senderKind: m.sender_kind,
          });
        }
        if (m.delivery_status === 'failed') {
          failedThreadIds.add(m.thread_id);
        }
      }

      type ProjectedThreadClient = (typeof clients)[number];
      type ProjectedThreadBooking = (typeof bookings)[number];

      const clientsById = new Map<string, ProjectedThreadClient>();
      const clientsByCanonicalPhone = new Map<string, ProjectedThreadClient>();
      for (const client of clients) {
        clientsById.set(client.id, client);
        const canonical = canonicalizeWhatsAppPhoneE164(client.phoneE164);
        if (canonical && !clientsByCanonicalPhone.has(canonical)) {
          clientsByCanonicalPhone.set(canonical, client);
        }
      }

      const bookingsByClientId = new Map<string, ProjectedThreadBooking[]>();
      const specialistClientIds = new Set<string>();
      for (const booking of bookings) {
        const list = bookingsByClientId.get(booking.clientId);
        if (list) list.push(booking);
        else bookingsByClientId.set(booking.clientId, [booking]);
        if (isSpecialist && staffMemberId && booking.staffId === staffMemberId) {
          specialistClientIds.add(booking.clientId);
        }
      }

      const findClientForThread = (thread: WhatsAppThread): ProjectedThreadClient | null => {
        if (thread.clientId) {
          const byId = clientsById.get(thread.clientId);
          if (byId) return byId;
        }
        const canonical = canonicalizeWhatsAppPhoneE164(thread.phoneE164);
        if (canonical) {
          const byCanonical = clientsByCanonicalPhone.get(canonical);
          if (byCanonical) return byCanonical;
        }
        return clients.find((c) => phonesMatchE164(c.phoneE164, thread.phoneE164)) ?? null;
      };

      const isVisibleThread = (
        thread: WhatsAppThread,
        client: ProjectedThreadClient | null,
      ): boolean => {
        if (!isSpecialist) return true;
        if (!staffMemberId) return false;
        if (thread.assignedStaffId === staffMemberId) return true;
        if (!client) return false;
        return specialistClientIds.has(client.id);
      };

      const toContext = (b: ProjectedThreadBooking): WhatsAppThreadBookingContextDTO => ({
        bookingId: b.id,
        bookingCode: b.bookingCode,
        serviceName: serviceNameById.get(b.serviceId) ?? 'Servicio',
        staffId: b.staffId,
        staffName: staffNameById.get(b.staffId) ?? 'Profesional',
        startAt: b.startAt,
        endAt: b.endAt,
        status: b.status,
        attendanceStatus: b.attendanceStatus ?? 'pending',
        totalPriceCents: b.totalPriceCents,
        depositAmountCents: b.depositAmountCents,
        manageToken: b.manageToken,
      });

      const allSummaries: WhatsAppThreadSummaryDTO[] = [];
      for (const thread of threads) {
        const client = findClientForThread(thread);
        if (!isVisibleThread(thread, client)) continue;
        const primaryBookings = client ? (bookingsByClientId.get(client.id) ?? []) : [];
        const linkedBookings =
          thread.clientId && thread.clientId !== client?.id
            ? (bookingsByClientId.get(thread.clientId) ?? [])
            : [];
        const clientBookings =
          linkedBookings.length > 0
            ? [...primaryBookings, ...linkedBookings]
            : primaryBookings;
        const upcomingActive = clientBookings
          .filter((b) => isActiveBookingStatus(b.status) && Date.parse(b.endAt) >= nowMs)
          .toSorted((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
        const otherBookings = clientBookings
          .filter((b) => !(isActiveBookingStatus(b.status) && Date.parse(b.endAt) >= nowMs))
          .toSorted((a, b) => Date.parse(b.startAt) - Date.parse(a.startAt));
        const nextRaw = upcomingActive[0] ?? otherBookings[0] ?? null;
        const latestMsg = latestMsgByThread.get(thread.id) ?? null;

        allSummaries.push({
          id: thread.id,
          phoneE164: thread.phoneE164,
          clientId: client?.id ?? thread.clientId,
          contactName: thread.contactName || client?.fullName || thread.phoneE164,
          clientEmail: client?.email ?? null,
          clientInstagram: client?.instagramHandle ?? null,
          lastMessageAt: thread.lastMessageAt,
          lastMessagePreview: thread.lastMessagePreview,
          lastMessageDirection: thread.lastMessageDirection,
          lastInboundAt: thread.lastInboundAt,
          unreadCount: thread.unreadCount,
          lastReadAt: thread.lastReadAt,
          hasFailedMessages: thread.hasFailedMessages || failedThreadIds.has(thread.id),
          isArchived: thread.isArchived,
          assignedStaffId: thread.assignedStaffId,
          serviceWindow: computeWhatsAppServiceWindow(thread.lastInboundAt, nowMs),
          nextBooking: nextRaw ? toContext(nextRaw) : null,
          lastDeliveryStatus: latestMsg?.deliveryStatus ?? null,
          lastSenderKind: latestMsg?.senderKind ?? null,
        });
      }

      let unreadCount = 0;
      let failedCount = 0;
      let windowOpenCount = 0;
      for (const item of allSummaries) {
        unreadCount += item.unreadCount;
        if (item.hasFailedMessages) failedCount += 1;
        if (item.serviceWindow.isOpen) windowOpenCount += 1;
      }

      const bookingById = new Map(bookings.map((b) => [b.id, b]));
      let failedRemindersCount = 0;
      let pendingRemindersCount = 0;
      for (const n of notifsRes.data ?? []) {
        if (isSpecialist) {
          if (!staffMemberId) continue;
          const b = n.booking_id ? bookingById.get(n.booking_id) : undefined;
          const visible = b
            ? b.staffId === staffMemberId
            : Boolean(n.client_id && specialistClientIds.has(n.client_id));
          if (!visible) continue;
        }
        if (n.status === 'failed') failedRemindersCount += 1;
        if (n.status === 'pending') pendingRemindersCount += 1;
      }

      const summary: WhatsAppInboxSummaryDTO = {
        unreadCount,
        failedCount,
        failedRemindersCount,
        pendingRemindersCount,
        windowOpenCount,
        totalThreads: allSummaries.length,
      };

      const filter = params?.filter ?? 'all';
      const query = params?.q?.trim().toLowerCase() ?? '';
      const phoneFilter = params?.phone?.trim() ?? '';
      const clientIdFilter = params?.clientId?.trim() ?? '';
      const limit = Math.max(1, Math.min(200, params?.limit ?? 50));

      const filtered = allSummaries
        .filter((item) => {
          if (filter === 'unread' && item.unreadCount <= 0) return false;
          if (filter === 'window_open' && !item.serviceWindow.isOpen) return false;
          if (filter === 'failed' && !item.hasFailedMessages) return false;
          if (phoneFilter && !phonesMatchE164(item.phoneE164, phoneFilter)) {
            return false;
          }
          if (clientIdFilter && item.clientId !== clientIdFilter) return false;
          if (query) {
            const haystack = [
              item.contactName,
              item.phoneE164,
              item.lastMessagePreview,
              item.clientEmail ?? '',
              item.clientInstagram ?? '',
              item.nextBooking?.bookingCode ?? '',
              item.nextBooking?.serviceName ?? '',
            ]
              .join(' ')
              .toLowerCase();
            if (!haystack.includes(query)) return false;
          }
          return true;
        })
        .toSorted((a, b) => {
          const aMs = a.lastMessageAt ? Date.parse(a.lastMessageAt) : 0;
          const bMs = b.lastMessageAt ? Date.parse(b.lastMessageAt) : 0;
          return bMs - aMs;
        })
        .slice(0, limit);

      return { threads: filtered, summary };
    },

    async getWhatsAppThreadDetail(
      params: GetWhatsAppThreadDetailParams,
    ): Promise<WhatsAppThreadDetailData | null> {
      const supabase = getClient();
      const nowMs = params.nowMs ?? clock.nowMs();
      let threadRow: Tables['whatsapp_threads']['Row'] | null = null;

      if (params.threadId) {
        const res = await supabase
          .from('whatsapp_threads')
          .select('*')
          .eq('id', params.threadId)
          .maybeSingle();
        threadRow = res.data ?? null;
      } else if (params.phoneE164) {
        const canonical =
          canonicalizeWhatsAppPhoneE164(params.phoneE164) ||
          normalizePhoneE164(params.phoneE164);
        if (canonical) {
          const variants = phoneLookupVariants(canonical);
          const res = await supabase
            .from('whatsapp_threads')
            .select('*')
            .in('phone_e164', variants)
            .limit(1)
            .maybeSingle();
          threadRow = res.data ?? null;
        }
      } else if (params.clientId) {
        const res = await supabase
          .from('whatsapp_threads')
          .select('*')
          .eq('client_id', params.clientId)
          .order('last_message_at', { ascending: false, nullsFirst: false })
          .limit(1)
          .maybeSingle();
        threadRow = res.data ?? null;
      }

      if (!threadRow) return null;
      const thread = mapWhatsAppThreadRow(threadRow);
      const limit = Math.max(1, Math.min(500, params.limit ?? 200));

      const phoneVariants = phoneLookupVariants(thread.phoneE164);
      const [messagesRes, clientByIdRes, clientByPhoneRes, servicesRes, staffRes] =
        await Promise.all([
          supabase
            .from('whatsapp_messages')
            .select('*')
            .eq('thread_id', thread.id)
            .order('created_at', { ascending: false })
            .limit(limit),
          thread.clientId
            ? supabase.from('clients').select('*').eq('id', thread.clientId).maybeSingle()
            : Promise.resolve({ data: null as Tables['clients']['Row'] | null }),
          supabase
            .from('clients')
            .select('*')
            .in('phone_e164', phoneVariants)
            .limit(1)
            .maybeSingle(),
          supabase.from('services').select('id, name'),
          supabase.from('staff_members').select('id, name'),
        ]);

      const clientRow = clientByIdRes.data ?? clientByPhoneRes.data ?? null;
      const client = clientRow ? mapClientRow(clientRow) : null;

      let bookings: Booking[] = [];
      if (client) {
        const bookingsRes = await supabase
          .from('bookings')
          .select('*')
          .eq('client_id', client.id);
        bookings = (bookingsRes.data ?? []).map((row) => mapBookingRow(row, []));
      }

      if (params.role === 'specialist') {
        const staffId = params.staffMemberId ?? null;
        if (!staffId) return null;
        const allowed =
          thread.assignedStaffId === staffId ||
          bookings.some((b) => b.staffId === staffId);
        if (!allowed) return null;
      }

      const serviceNameById = new Map(
        (servicesRes.data ?? []).map((s) => [s.id, s.name]),
      );
      const staffNameById = new Map(
        (staffRes.data ?? []).map((s) => [s.id, s.name]),
      );

      const upcomingActive = bookings
        .filter((b) => isActiveBookingStatus(b.status) && Date.parse(b.endAt) >= nowMs)
        .toSorted((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
      const otherBookings = bookings
        .filter((b) => !(isActiveBookingStatus(b.status) && Date.parse(b.endAt) >= nowMs))
        .toSorted((a, b) => Date.parse(b.startAt) - Date.parse(a.startAt));

      const bookingContexts: WhatsAppThreadBookingContextDTO[] = [
        ...upcomingActive,
        ...otherBookings,
      ].map((b) => ({
        bookingId: b.id,
        bookingCode: b.bookingCode,
        serviceName: serviceNameById.get(b.serviceId) ?? 'Servicio',
        staffId: b.staffId,
        staffName: staffNameById.get(b.staffId) ?? 'Profesional',
        startAt: b.startAt,
        endAt: b.endAt,
        status: b.status,
        attendanceStatus: b.attendanceStatus ?? 'pending',
        totalPriceCents: b.totalPriceCents,
        depositAmountCents: b.depositAmountCents,
        manageToken: b.manageToken,
      }));

      const messagesDesc = (messagesRes.data ?? []).map(mapWhatsAppMessageRow);
      const messagesAsc = messagesDesc.toReversed();
      const latestMsg = messagesDesc[0] ?? null;

      const summary: WhatsAppThreadSummaryDTO = {
        id: thread.id,
        phoneE164: thread.phoneE164,
        clientId: client?.id ?? thread.clientId,
        contactName: thread.contactName || client?.fullName || thread.phoneE164,
        clientEmail: client?.email ?? null,
        clientInstagram: client?.instagramHandle ?? null,
        lastMessageAt: thread.lastMessageAt,
        lastMessagePreview: thread.lastMessagePreview,
        lastMessageDirection: thread.lastMessageDirection,
        lastInboundAt: thread.lastInboundAt,
        unreadCount: thread.unreadCount,
        lastReadAt: thread.lastReadAt,
        hasFailedMessages:
          thread.hasFailedMessages ||
          messagesAsc.some((m) => m.deliveryStatus === 'failed'),
        isArchived: thread.isArchived,
        assignedStaffId: thread.assignedStaffId,
        serviceWindow: computeWhatsAppServiceWindow(thread.lastInboundAt, nowMs),
        nextBooking: bookingContexts[0] ?? null,
        lastDeliveryStatus: latestMsg?.deliveryStatus ?? null,
        lastSenderKind: latestMsg?.senderKind ?? null,
      };

      return {
        thread: summary,
        messages: messagesAsc,
        client,
        bookings: bookingContexts,
      };
    },

    async getWhatsAppMessageById(messageId: string): Promise<WhatsAppMessage | null> {
      const validId = toUuidOrNull(messageId);
      if (!validId) return null;
      const supabase = getClient();
      const { data } = await supabase
        .from('whatsapp_messages')
        .select('*')
        .eq('id', validId)
        .maybeSingle();
      return data ? mapWhatsAppMessageRow(data) : null;
    },

    async recordWhatsAppMessage(
      input: RecordWhatsAppMessageInput,
    ): Promise<{ thread: WhatsAppThread; message: WhatsAppMessage }> {
      const supabase = getClient();
      const canonicalPhone =
        canonicalizeWhatsAppPhoneE164(input.phoneE164) ||
        normalizePhoneE164(input.phoneE164);
      if (!canonicalPhone) {
        throw new PolicyError('INVALID_PHONE', 'Número de WhatsApp inválido.');
      }
      const nowIso = input.createdAt ?? clock.now().toISOString();
      const cleanProviderId = input.providerMessageId?.trim() || null;
      const validInputClientId = toUuidOrNull(input.clientId);
      const validBookingId = toUuidOrNull(input.bookingId);
      const validNotificationId = toUuidOrNull(input.notificationId);
      const validAssignedStaffId = toUuidOrNull(input.assignedStaffId);

      if (cleanProviderId) {
        const existingMsgRes = await supabase
          .from('whatsapp_messages')
          .select('*')
          .eq('provider_message_id', cleanProviderId)
          .maybeSingle();
        if (existingMsgRes.data) {
          const existingThreadRes = await supabase
            .from('whatsapp_threads')
            .select('*')
            .eq('id', existingMsgRes.data.thread_id)
            .single();
          if (existingThreadRes.data) {
            return {
              thread: mapWhatsAppThreadRow(existingThreadRes.data),
              message: mapWhatsAppMessageRow(existingMsgRes.data),
            };
          }
        }
      }

      const phoneVariants = phoneLookupVariants(canonicalPhone);
      const [existingThreadRes, matchedClientRes] = await Promise.all([
        supabase
          .from('whatsapp_threads')
          .select('*')
          .in('phone_e164', phoneVariants)
          .limit(1)
          .maybeSingle(),
        validInputClientId
          ? supabase.from('clients').select('*').eq('id', validInputClientId).maybeSingle()
          : supabase
              .from('clients')
              .select('*')
              .in('phone_e164', phoneVariants)
              .limit(1)
              .maybeSingle(),
      ]);

      const matchedClient = matchedClientRes.data
        ? mapClientRow(matchedClientRes.data)
        : null;
      const resolvedClientId = matchedClient?.id ?? validInputClientId;
      let threadRow = existingThreadRes.data ?? null;

      if (!threadRow) {
        const insertThreadRes = await supabase
          .from('whatsapp_threads')
          .insert({
            phone_e164: canonicalPhone,
            client_id: resolvedClientId,
            contact_name:
              input.contactName?.trim() || matchedClient?.fullName || canonicalPhone,
            assigned_staff_id: validAssignedStaffId,
            created_at: nowIso,
            updated_at: nowIso,
          })
          .select('*')
          .single();

        if (insertThreadRes.error) {
          if (insertThreadRes.error.code === '23505') {
            const retryRes = await supabase
              .from('whatsapp_threads')
              .select('*')
              .eq('phone_e164', canonicalPhone)
              .single();
            threadRow = retryRes.data ?? null;
          }
          if (!threadRow) {
            throw new PolicyError(
              'WHATSAPP_THREAD_CREATE_FAILED',
              humanizeError(insertThreadRes.error.message, 'No se pudo crear la conversación.'),
            );
          }
        } else {
          threadRow = insertThreadRes.data;
        }
      }

      const isSentOrBeyond =
        input.deliveryStatus === 'sent' ||
        input.deliveryStatus === 'delivered' ||
        input.deliveryStatus === 'read';
      const isDeliveredOrRead =
        input.deliveryStatus === 'delivered' || input.deliveryStatus === 'read';

      const insertMsgRes = await supabase
        .from('whatsapp_messages')
        .insert({
          thread_id: threadRow.id,
          phone_e164: canonicalPhone,
          client_id: threadRow.client_id ?? resolvedClientId,
          booking_id: validBookingId,
          notification_id: validNotificationId,
          direction: input.direction,
          sender_kind: input.senderKind,
          sender_name: input.senderName?.trim() || null,
          message_type: input.messageType ?? 'text',
          body_text: input.bodyText,
          template_name: input.templateName ?? null,
          template_trigger_key: input.templateTriggerKey ?? null,
          template_params: [...(input.templateParams ?? [])],
          delivery_status: input.deliveryStatus,
          delivery_mode: input.deliveryMode,
          provider_message_id: cleanProviderId,
          error_code: input.errorCode ?? null,
          error_message: input.errorMessage ?? null,
          sent_at: isSentOrBeyond ? nowIso : null,
          delivered_at: isDeliveredOrRead ? nowIso : null,
          read_at: input.deliveryStatus === 'read' ? nowIso : null,
          failed_at: input.deliveryStatus === 'failed' ? nowIso : null,
          created_at: nowIso,
        })
        .select('*')
        .single();

      if (insertMsgRes.error || !insertMsgRes.data) {
        if (insertMsgRes.error?.code === '23505' && cleanProviderId) {
          const dupMsgRes = await supabase
            .from('whatsapp_messages')
            .select('*')
            .eq('provider_message_id', cleanProviderId)
            .single();
          if (dupMsgRes.data) {
            return {
              thread: mapWhatsAppThreadRow(threadRow),
              message: mapWhatsAppMessageRow(dupMsgRes.data),
            };
          }
        }
        throw new PolicyError(
          'WHATSAPP_MESSAGE_RECORD_FAILED',
          humanizeError(
            insertMsgRes.error?.message,
            'No se pudo registrar el mensaje de WhatsApp.',
          ),
        );
      }

      const msgMs = Date.parse(nowIso);
      const currentLastMs = threadRow.last_message_at
        ? Date.parse(threadRow.last_message_at)
        : -Infinity;
      const threadPatch: Tables['whatsapp_threads']['Update'] = {
        updated_at: nowIso,
      };
      if (threadRow.phone_e164 !== canonicalPhone) {
        threadPatch.phone_e164 = canonicalPhone;
      }
      if (!threadRow.client_id && resolvedClientId) {
        threadPatch.client_id = resolvedClientId;
      }
      if (
        input.contactName?.trim() &&
        (!threadRow.contact_name || threadRow.contact_name === threadRow.phone_e164)
      ) {
        threadPatch.contact_name = input.contactName.trim();
      }
      if (validAssignedStaffId) {
        threadPatch.assigned_staff_id = validAssignedStaffId;
      }
      if (!threadRow.last_message_at || msgMs >= currentLastMs) {
        threadPatch.last_message_at = nowIso;
        threadPatch.last_message_preview = input.bodyText.trim().slice(0, 180);
        threadPatch.last_message_direction = input.direction;
      }
      if (input.direction === 'inbound') {
        const currentInboundMs = threadRow.last_inbound_at
          ? Date.parse(threadRow.last_inbound_at)
          : -Infinity;
        if (!threadRow.last_inbound_at || msgMs >= currentInboundMs) {
          threadPatch.last_inbound_at = nowIso;
        }
        threadPatch.unread_count = threadRow.unread_count + 1;
        threadPatch.is_archived = false;
      }
      if (input.deliveryStatus === 'failed') {
        threadPatch.has_failed_messages = true;
      }

      const updatedThreadRes = await supabase
        .from('whatsapp_threads')
        .update(threadPatch)
        .eq('id', threadRow.id)
        .select('*')
        .single();

      return {
        thread: mapWhatsAppThreadRow(updatedThreadRes.data ?? threadRow),
        message: mapWhatsAppMessageRow(insertMsgRes.data),
      };
    },

    async resolveRetriedWhatsAppMessage(
      input: ResolveRetriedWhatsAppMessageInput,
    ): Promise<{ thread: WhatsAppThread; message: WhatsAppMessage } | null> {
      const validId = toUuidOrNull(input.messageId);
      if (!validId) return null;
      const supabase = getClient();
      const atIso = input.atIso ?? clock.now().toISOString();
      const cleanProviderId = input.providerMessageId?.trim() || null;

      const msgPatch: Tables['whatsapp_messages']['Update'] = {
        delivery_status: input.deliveryStatus,
        delivery_mode: input.deliveryMode,
        sender_kind: 'staff',
        ...(input.senderName?.trim() ? { sender_name: input.senderName.trim() } : {}),
        ...(cleanProviderId ? { provider_message_id: cleanProviderId } : {}),
        ...(input.deliveryStatus === 'sent'
          ? {
              sent_at: atIso,
              error_code: null,
              error_message: null,
              failed_at: null,
            }
          : {
              failed_at: atIso,
              error_code: input.errorCode ?? null,
              error_message: input.errorMessage ?? null,
            }),
      };

      const updatedMsgRes = await supabase
        .from('whatsapp_messages')
        .update(msgPatch)
        .eq('id', validId)
        .select('*')
        .maybeSingle();

      if (!updatedMsgRes.data) return null;

      const failedCheckRes = await supabase
        .from('whatsapp_messages')
        .select('id')
        .eq('thread_id', updatedMsgRes.data.thread_id)
        .eq('delivery_status', 'failed')
        .limit(1);

      const updatedThreadRes = await supabase
        .from('whatsapp_threads')
        .update({
          has_failed_messages: Boolean(
            failedCheckRes.data && failedCheckRes.data.length > 0,
          ),
          updated_at: atIso,
        })
        .eq('id', updatedMsgRes.data.thread_id)
        .select('*')
        .single();

      if (!updatedThreadRes.data) return null;

      return {
        thread: mapWhatsAppThreadRow(updatedThreadRes.data),
        message: mapWhatsAppMessageRow(updatedMsgRes.data),
      };
    },

    async updateWhatsAppMessageStatusByProviderId(
      params: UpdateWhatsAppMessageStatusInput,
    ): Promise<{ updated: boolean; message: WhatsAppMessage | null; threadId: string | null }> {
      const supabase = getClient();
      const cleanProviderId = params.providerMessageId?.trim() || null;
      const validMessageId = toUuidOrNull(params.messageId);
      if (!cleanProviderId && !validMessageId) {
        return { updated: false, message: null, threadId: null };
      }
      const atIso = params.atIso ?? clock.now().toISOString();

      let msgRow: Tables['whatsapp_messages']['Row'] | null = null;
      if (cleanProviderId) {
        const res = await supabase
          .from('whatsapp_messages')
          .select('*')
          .eq('provider_message_id', cleanProviderId)
          .maybeSingle();
        msgRow = res.data ?? null;
      }
      if (!msgRow && validMessageId) {
        const res = await supabase
          .from('whatsapp_messages')
          .select('*')
          .eq('id', validMessageId)
          .maybeSingle();
        msgRow = res.data ?? null;
      }

      if (!msgRow) {
        if (!cleanProviderId) {
          return { updated: false, message: null, threadId: null };
        }
        const notifRes = await supabase
          .from('scheduled_notifications')
          .select('id, status, delivery_status, sent_at')
          .eq('provider_message_id', cleanProviderId);
        let updatedNotif = false;
        for (const n of notifRes.data ?? []) {
          const cur =
            n.delivery_status ??
            (n.status === 'sent'
              ? 'sent'
              : n.status === 'failed'
                ? 'failed'
                : 'queued');
          const nextStatus = resolveNextDeliveryStatus(cur, params.status);
          if (nextStatus === 'failed') {
            await supabase
              .from('scheduled_notifications')
              .update({
                status: 'failed',
                delivery_status: 'failed',
                error_message: params.errorMessage ?? null,
              })
              .eq('id', n.id);
            updatedNotif = true;
          } else if (
            nextStatus === 'sent' ||
            nextStatus === 'delivered' ||
            nextStatus === 'read'
          ) {
            await supabase
              .from('scheduled_notifications')
              .update({
                status: 'sent',
                delivery_status: nextStatus,
                sent_at: n.sent_at ?? atIso,
                error_message: null,
                next_retry_at: null,
              })
              .eq('id', n.id);
            updatedNotif = true;
          }
        }
        return { updated: updatedNotif, message: null, threadId: null };
      }

      const nextStatus = resolveNextDeliveryStatus(
        msgRow.delivery_status,
        params.status,
      );
      const changed =
        nextStatus !== msgRow.delivery_status ||
        (nextStatus === 'failed' &&
          (Boolean(params.errorCode && params.errorCode !== msgRow.error_code) ||
            Boolean(params.errorMessage && params.errorMessage !== msgRow.error_message)));

      if (!changed) {
        return {
          updated: false,
          message: mapWhatsAppMessageRow(msgRow),
          threadId: msgRow.thread_id,
        };
      }

      const msgPatch: Tables['whatsapp_messages']['Update'] = {
        delivery_status: nextStatus,
      };
      if (nextStatus === 'sent') {
        if (!msgRow.sent_at) msgPatch.sent_at = atIso;
      } else if (nextStatus === 'delivered') {
        if (!msgRow.sent_at) msgPatch.sent_at = atIso;
        if (!msgRow.delivered_at) msgPatch.delivered_at = atIso;
        msgPatch.error_code = null;
        msgPatch.error_message = null;
        msgPatch.failed_at = null;
      } else if (nextStatus === 'read') {
        if (!msgRow.sent_at) msgPatch.sent_at = atIso;
        if (!msgRow.delivered_at) msgPatch.delivered_at = atIso;
        if (!msgRow.read_at) msgPatch.read_at = atIso;
        msgPatch.error_code = null;
        msgPatch.error_message = null;
        msgPatch.failed_at = null;
      } else if (nextStatus === 'failed') {
        msgPatch.failed_at = atIso;
        msgPatch.error_code = params.errorCode ?? msgRow.error_code;
        msgPatch.error_message = params.errorMessage ?? msgRow.error_message;
      }

      const updatedMsgRes = await supabase
        .from('whatsapp_messages')
        .update(msgPatch)
        .eq('id', msgRow.id)
        .select('*')
        .single();

      const failedCheckRes = await supabase
        .from('whatsapp_messages')
        .select('id')
        .eq('thread_id', msgRow.thread_id)
        .eq('delivery_status', 'failed')
        .limit(1);

      await supabase
        .from('whatsapp_threads')
        .update({
          has_failed_messages: Boolean(
            failedCheckRes.data && failedCheckRes.data.length > 0,
          ),
          updated_at: atIso,
        })
        .eq('id', msgRow.thread_id);

      const notifPatch: Tables['scheduled_notifications']['Update'] | null =
        nextStatus === 'failed'
          ? {
              status: 'failed',
              delivery_status: 'failed',
              error_message: params.errorMessage ?? msgRow.error_message ?? null,
            }
          : nextStatus === 'sent' || nextStatus === 'delivered' || nextStatus === 'read'
            ? {
                status: 'sent',
                delivery_status: nextStatus,
                error_message: null,
                next_retry_at: null,
              }
            : null;

      if (notifPatch) {
        if (msgRow.notification_id) {
          await supabase
            .from('scheduled_notifications')
            .update(notifPatch)
            .eq('id', msgRow.notification_id);
        } else if (msgRow.provider_message_id) {
          await supabase
            .from('scheduled_notifications')
            .update(notifPatch)
            .eq('provider_message_id', msgRow.provider_message_id);
        }
      }

      return {
        updated: true,
        message: mapWhatsAppMessageRow(updatedMsgRes.data ?? msgRow),
        threadId: msgRow.thread_id,
      };
    },

    async markWhatsAppThreadRead(
      threadId: string,
      atIso?: string,
    ): Promise<WhatsAppThread | null> {
      const supabase = getClient();
      const readAt = atIso ?? clock.now().toISOString();
      const { data } = await supabase
        .from('whatsapp_threads')
        .update({
          unread_count: 0,
          last_read_at: readAt,
          updated_at: readAt,
        })
        .eq('id', threadId)
        .select('*')
        .maybeSingle();
      return data ? mapWhatsAppThreadRow(data) : null;
    },

    async getWhatsAppThreadWindow(
      lookup: { threadId?: string; phoneE164?: string },
      nowMs = clock.nowMs(),
    ): Promise<WhatsAppServiceWindowDTO> {
      const supabase = getClient();
      let lastInboundAt: string | null = null;
      if (lookup.threadId) {
        const { data } = await supabase
          .from('whatsapp_threads')
          .select('last_inbound_at')
          .eq('id', lookup.threadId)
          .maybeSingle();
        lastInboundAt = data?.last_inbound_at ?? null;
      } else if (lookup.phoneE164) {
        const canonical =
          canonicalizeWhatsAppPhoneE164(lookup.phoneE164) ||
          normalizePhoneE164(lookup.phoneE164);
        if (canonical) {
          const { data } = await supabase
            .from('whatsapp_threads')
            .select('last_inbound_at')
            .in('phone_e164', phoneLookupVariants(canonical))
            .limit(1)
            .maybeSingle();
          lastInboundAt = data?.last_inbound_at ?? null;
        }
      }
      return computeWhatsAppServiceWindow(lastInboundAt, nowMs);
    },

    async getWhatsAppUnreadSummary(params?: {
      role?: AdminRole;
      staffMemberId?: string | null;
      nowMs?: number;
    }): Promise<WhatsAppInboxSummaryDTO> {
      const supabase = getClient();
      const nowMs = params?.nowMs ?? clock.nowMs();
      const isSpecialist = params?.role === 'specialist';
      const staffId = params?.staffMemberId ?? null;

      const [threadsRes, notifsRes, clientsRes, bookingsRes] = await Promise.all([
        supabase
          .from('whatsapp_threads')
          .select('id, client_id, phone_e164, unread_count, has_failed_messages, last_inbound_at, assigned_staff_id')
          .eq('is_archived', false),
        supabase
          .from('scheduled_notifications')
          .select('booking_id, client_id, status')
          .in('status', ['pending', 'failed']),
        isSpecialist
          ? supabase.from('clients').select('id, phone_e164')
          : Promise.resolve({ data: [] as Array<{ id: string; phone_e164: string }> }),
        isSpecialist && staffId
          ? supabase.from('bookings').select('id, client_id, staff_id').eq('staff_id', staffId)
          : Promise.resolve({
              data: [] as Array<{ id: string; client_id: string; staff_id: string }>,
            }),
      ]);

      const staffBookingIds = new Set((bookingsRes.data ?? []).map((b) => b.id));
      const staffClientIds = new Set((bookingsRes.data ?? []).map((b) => b.client_id));
      const staffPhones = (clientsRes.data ?? [])
        .filter((c) => staffClientIds.has(c.id))
        .map((c) => c.phone_e164);

      let unreadCount = 0;
      let failedCount = 0;
      let windowOpenCount = 0;
      let totalThreads = 0;

      for (const t of threadsRes.data ?? []) {
        if (isSpecialist) {
          if (!staffId) continue;
          const visible =
            t.assigned_staff_id === staffId ||
            (t.client_id !== null && staffClientIds.has(t.client_id)) ||
            staffPhones.some((p) => phonesMatchE164(p, t.phone_e164));
          if (!visible) continue;
        }
        totalThreads += 1;
        unreadCount += t.unread_count;
        if (t.has_failed_messages) failedCount += 1;
        if (computeWhatsAppServiceWindow(t.last_inbound_at, nowMs).isOpen) {
          windowOpenCount += 1;
        }
      }

      let failedRemindersCount = 0;
      let pendingRemindersCount = 0;
      for (const n of notifsRes.data ?? []) {
        if (isSpecialist) {
          if (!staffId) continue;
          const visible =
            n.booking_id !== null
              ? staffBookingIds.has(n.booking_id)
              : n.client_id !== null && staffClientIds.has(n.client_id);
          if (!visible) continue;
        }
        if (n.status === 'failed') failedRemindersCount += 1;
        if (n.status === 'pending') pendingRemindersCount += 1;
      }

      return {
        unreadCount,
        failedCount,
        failedRemindersCount,
        pendingRemindersCount,
        windowOpenCount,
        totalThreads,
      };
    },
  };
}

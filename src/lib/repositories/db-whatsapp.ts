import { isActiveBookingStatus } from '../booking/state-machine';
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
import { generateId } from '../clock';
import {
  phonesMatchE164,
  normalizePhoneE164,
} from '../format';
import { isSupabaseEnabled } from './supabase-client';
import { createSupabaseRepository } from './supabase-repo';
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
  withWriteLock,
  getSnapshot,
  ensurePhase3Collections,
} from './demo-store';
import type {
  AdminRole,
  Booking,
  ClientProfile,
  DemoDatabase,
  ScheduledNotification,
  WhatsAppMessage,
  WhatsAppThread,
} from '../types';
function toThreadBookingContext(
  db: Readonly<DemoDatabase>,
  booking: Booking,
): WhatsAppThreadBookingContextDTO {
  const service = db.services.find((s) => s.id === booking.serviceId);
  const staff = db.staff.find((s) => s.id === booking.staffId);
  return {
    bookingId: booking.id,
    bookingCode: booking.bookingCode,
    serviceName: service?.name ?? 'Servicio',
    staffId: booking.staffId,
    staffName: staff?.name ?? 'Profesional',
    startAt: booking.startAt,
    endAt: booking.endAt,
    status: booking.status,
    attendanceStatus: booking.attendanceStatus ?? 'pending',
    totalPriceCents: booking.totalPriceCents,
    depositAmountCents: booking.depositAmountCents,
    manageToken: booking.manageToken,
  };
}

function resolveClientForThread(
  db: Readonly<DemoDatabase>,
  thread: WhatsAppThread,
): ClientProfile | null {
  if (thread.clientId) {
    const byId = db.clients.find((c) => c.id === thread.clientId);
    if (byId) return byId;
  }
  return db.clients.find((c) => phonesMatchE164(c.phoneE164, thread.phoneE164)) ?? null;
}

function resolveBookingsForThread(
  db: Readonly<DemoDatabase>,
  thread: WhatsAppThread,
  nowMs: number,
): {
  bookings: WhatsAppThreadBookingContextDTO[];
  nextBooking: WhatsAppThreadBookingContextDTO | null;
} {
  const matchedClientIds = new Set<string>();
  if (thread.clientId) matchedClientIds.add(thread.clientId);
  for (const client of db.clients) {
    if (phonesMatchE164(client.phoneE164, thread.phoneE164)) {
      matchedClientIds.add(client.id);
    }
  }
  if (matchedClientIds.size === 0) {
    return { bookings: [], nextBooking: null };
  }

  const rawBookings = db.bookings.filter((b) => matchedClientIds.has(b.clientId));
  const upcomingActive = rawBookings
    .filter((b) => isActiveBookingStatus(b.status) && Date.parse(b.endAt) >= nowMs)
    .toSorted((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
  const otherBookings = rawBookings
    .filter((b) => !(isActiveBookingStatus(b.status) && Date.parse(b.endAt) >= nowMs))
    .toSorted((a, b) => Date.parse(b.startAt) - Date.parse(a.startAt));

  const ordered = [...upcomingActive, ...otherBookings];
  const contexts = ordered.map((b) => toThreadBookingContext(db, b));
  return {
    bookings: contexts,
    nextBooking: contexts[0] ?? null,
  };
}

function isThreadVisibleToActor(
  db: Readonly<DemoDatabase>,
  thread: WhatsAppThread,
  role?: AdminRole,
  staffMemberId?: string | null,
): boolean {
  if (!role || role === 'owner' || role === 'admin') {
    return true;
  }
  if (!staffMemberId) {
    return false;
  }
  if (thread.assignedStaffId === staffMemberId) {
    return true;
  }
  const client = resolveClientForThread(db, thread);
  if (!client) return false;
  return db.bookings.some(
    (b) => b.clientId === client.id && b.staffId === staffMemberId,
  );
}

export function isNotificationVisibleToActor(
  db: Readonly<DemoDatabase>,
  notification: ScheduledNotification,
  role?: AdminRole,
  staffMemberId?: string | null,
): boolean {
  if (!role || role === 'owner' || role === 'admin') {
    return true;
  }
  if (!staffMemberId) {
    return false;
  }
  if (notification.bookingId) {
    const booking = db.bookings.find((b) => b.id === notification.bookingId);
    return booking?.staffId === staffMemberId;
  }
  if (notification.clientId) {
    return db.bookings.some(
      (b) => b.clientId === notification.clientId && b.staffId === staffMemberId,
    );
  }
  return false;
}

function buildThreadSummaryDTOFromDb(
  db: Readonly<DemoDatabase>,
  thread: WhatsAppThread,
  nowMs: number,
): WhatsAppThreadSummaryDTO {
  const client = resolveClientForThread(db, thread);
  const { nextBooking } = resolveBookingsForThread(db, thread, nowMs);
  const threadMessages = (db.whatsappMessages ?? []).filter(
    (m) => m.threadId === thread.id,
  );
  let latestMsg: WhatsAppMessage | null = null;
  let latestMs = -Infinity;
  for (const msg of threadMessages) {
    const ms = Date.parse(msg.createdAt);
    if (ms >= latestMs) {
      latestMs = ms;
      latestMsg = msg;
    }
  }
  const hasFailed =
    thread.hasFailedMessages ||
    threadMessages.some((m) => m.deliveryStatus === 'failed');

  return {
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
    hasFailedMessages: hasFailed,
    isArchived: thread.isArchived,
    assignedStaffId: thread.assignedStaffId,
    serviceWindow: computeWhatsAppServiceWindow(thread.lastInboundAt, nowMs),
    nextBooking,
    lastDeliveryStatus: latestMsg?.deliveryStatus ?? null,
    lastSenderKind: latestMsg?.senderKind ?? null,
  };
}

function computeDemoInboxSummary(
  db: Readonly<DemoDatabase>,
  visibleSummaries: readonly WhatsAppThreadSummaryDTO[],
  role?: AdminRole,
  staffMemberId?: string | null,
): WhatsAppInboxSummaryDTO {
  let unreadCount = 0;
  let failedCount = 0;
  let windowOpenCount = 0;
  for (const summary of visibleSummaries) {
    unreadCount += summary.unreadCount;
    if (summary.hasFailedMessages) failedCount += 1;
    if (summary.serviceWindow.isOpen) windowOpenCount += 1;
  }
  let failedRemindersCount = 0;
  let pendingRemindersCount = 0;
  for (const notif of db.notifications) {
    if (!isNotificationVisibleToActor(db, notif, role, staffMemberId)) continue;
    if (notif.status === 'failed') failedRemindersCount += 1;
    if (notif.status === 'pending') pendingRemindersCount += 1;
  }
  return {
    unreadCount,
    failedCount,
    failedRemindersCount,
    pendingRemindersCount,
    windowOpenCount,
    totalThreads: visibleSummaries.length,
  };
}

export async function listWhatsAppThreads(
  params?: ListWhatsAppThreadsParams,
): Promise<{ threads: WhatsAppThreadSummaryDTO[]; summary: WhatsAppInboxSummaryDTO }> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().listWhatsAppThreads(params);
  }
  const db = getSnapshot();
  const nowMs = params?.nowMs ?? Date.now();
  const visibleThreads = (db.whatsappThreads ?? []).filter(
    (t) =>
      !t.isArchived &&
      isThreadVisibleToActor(db, t, params?.role, params?.staffMemberId),
  );
  const allSummaries = visibleThreads.map((t) =>
    buildThreadSummaryDTOFromDb(db, t, nowMs),
  );
  const summary = computeDemoInboxSummary(
    db,
    allSummaries,
    params?.role,
    params?.staffMemberId,
  );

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
      if (clientIdFilter && item.clientId !== clientIdFilter) {
        return false;
      }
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
}

export async function getWhatsAppThreadDetail(
  params: GetWhatsAppThreadDetailParams,
): Promise<WhatsAppThreadDetailData | null> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().getWhatsAppThreadDetail(params);
  }
  const db = getSnapshot();
  const nowMs = params.nowMs ?? Date.now();
  const threads = db.whatsappThreads ?? [];
  let thread: WhatsAppThread | undefined;

  if (params.threadId) {
    thread = threads.find((t) => t.id === params.threadId);
  } else if (params.phoneE164) {
    const canonical = canonicalizeWhatsAppPhoneE164(params.phoneE164);
    thread = threads.find(
      (t) =>
        (canonical && canonicalizeWhatsAppPhoneE164(t.phoneE164) === canonical) ||
        phonesMatchE164(t.phoneE164, params.phoneE164 ?? ''),
    );
  } else if (params.clientId) {
    thread = threads.find((t) => t.clientId === params.clientId);
  }

  if (!thread || !isThreadVisibleToActor(db, thread, params.role, params.staffMemberId)) {
    return null;
  }

  const limit = Math.max(1, Math.min(500, params.limit ?? 200));
  const messages = (db.whatsappMessages ?? [])
    .filter((m) => m.threadId === thread.id)
    .toSorted((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
    .slice(-limit)
    .map((m) => ({ ...m, templateParams: [...m.templateParams] }));

  const client = resolveClientForThread(db, thread);
  const { bookings } = resolveBookingsForThread(db, thread, nowMs);

  return {
    thread: buildThreadSummaryDTOFromDb(db, thread, nowMs),
    messages,
    client: client ? { ...client } : null,
    bookings,
  };
}

export async function getWhatsAppMessageById(
  messageId: string,
): Promise<WhatsAppMessage | null> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().getWhatsAppMessageById(messageId);
  }
  const db = getSnapshot();
  const found = (db.whatsappMessages ?? []).find((m) => m.id === messageId);
  return found ? { ...found, templateParams: [...found.templateParams] } : null;
}

export async function recordWhatsAppMessage(
  input: RecordWhatsAppMessageInput,
): Promise<{ thread: WhatsAppThread; message: WhatsAppMessage }> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().recordWhatsAppMessage(input);
  }
  const canonicalPhone =
    canonicalizeWhatsAppPhoneE164(input.phoneE164) ||
    normalizePhoneE164(input.phoneE164);
  if (!canonicalPhone) {
    throw new PolicyError('INVALID_PHONE', 'Número de WhatsApp inválido.');
  }
  const nowIso = input.createdAt ?? new Date().toISOString();
  const cleanProviderId = input.providerMessageId?.trim() || null;

  return withWriteLock((db) => {
    const cols = ensurePhase3Collections(db);
    if (cleanProviderId) {
      const existingMessage = cols.whatsappMessages.find(
        (m) => m.providerMessageId === cleanProviderId,
      );
      if (existingMessage) {
        const existingThread = cols.whatsappThreads.find(
          (t) => t.id === existingMessage.threadId,
        );
        if (existingThread) {
          return {
            thread: { ...existingThread },
            message: {
              ...existingMessage,
              templateParams: [...existingMessage.templateParams],
            },
          };
        }
      }
    }

    const matchedClient =
      (input.clientId ? db.clients.find((c) => c.id === input.clientId) : undefined) ??
      db.clients.find((c) => phonesMatchE164(c.phoneE164, canonicalPhone)) ??
      null;

    let thread = cols.whatsappThreads.find(
      (t) =>
        canonicalizeWhatsAppPhoneE164(t.phoneE164) === canonicalPhone ||
        phonesMatchE164(t.phoneE164, canonicalPhone),
    );

    if (!thread) {
      thread = {
        id: generateId('wth'),
        phoneE164: canonicalPhone,
        clientId: matchedClient?.id ?? input.clientId ?? null,
        contactName:
          input.contactName?.trim() || matchedClient?.fullName || canonicalPhone,
        lastMessageAt: null,
        lastMessagePreview: '',
        lastMessageDirection: null,
        lastInboundAt: null,
        unreadCount: 0,
        lastReadAt: null,
        hasFailedMessages: false,
        isArchived: false,
        assignedStaffId: input.assignedStaffId ?? null,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      cols.whatsappThreads.unshift(thread);
    } else {
      thread.phoneE164 = canonicalPhone;
      if (!thread.clientId && (matchedClient?.id || input.clientId)) {
        thread.clientId = matchedClient?.id ?? input.clientId ?? null;
      }
      if (
        input.contactName?.trim() &&
        (!thread.contactName || thread.contactName === thread.phoneE164)
      ) {
        thread.contactName = input.contactName.trim();
      }
      if (input.assignedStaffId) {
        thread.assignedStaffId = input.assignedStaffId;
      }
    }

    const isSentOrBeyond =
      input.deliveryStatus === 'sent' ||
      input.deliveryStatus === 'delivered' ||
      input.deliveryStatus === 'read';
    const isDeliveredOrRead =
      input.deliveryStatus === 'delivered' || input.deliveryStatus === 'read';

    const message: WhatsAppMessage = {
      id: generateId('wmsg'),
      threadId: thread.id,
      phoneE164: canonicalPhone,
      clientId: thread.clientId ?? input.clientId ?? null,
      bookingId: input.bookingId ?? null,
      notificationId: input.notificationId ?? null,
      direction: input.direction,
      senderKind: input.senderKind,
      senderName: input.senderName?.trim() || null,
      messageType: input.messageType ?? 'text',
      bodyText: input.bodyText,
      templateName: input.templateName ?? null,
      templateTriggerKey: input.templateTriggerKey ?? null,
      templateParams: [...(input.templateParams ?? [])],
      deliveryStatus: input.deliveryStatus,
      deliveryMode: input.deliveryMode,
      providerMessageId: cleanProviderId,
      errorCode: input.errorCode ?? null,
      errorMessage: input.errorMessage ?? null,
      sentAt: isSentOrBeyond ? nowIso : null,
      deliveredAt: isDeliveredOrRead ? nowIso : null,
      readAt: input.deliveryStatus === 'read' ? nowIso : null,
      failedAt: input.deliveryStatus === 'failed' ? nowIso : null,
      createdAt: nowIso,
    };

    cols.whatsappMessages.push(message);

    const msgMs = Date.parse(nowIso);
    const currentLastMs = thread.lastMessageAt ? Date.parse(thread.lastMessageAt) : -Infinity;
    if (!thread.lastMessageAt || msgMs >= currentLastMs) {
      thread.lastMessageAt = nowIso;
      thread.lastMessagePreview = input.bodyText.trim().slice(0, 180);
      thread.lastMessageDirection = input.direction;
    }

    if (input.direction === 'inbound') {
      const currentInboundMs = thread.lastInboundAt
        ? Date.parse(thread.lastInboundAt)
        : -Infinity;
      if (!thread.lastInboundAt || msgMs >= currentInboundMs) {
        thread.lastInboundAt = nowIso;
      }
      thread.unreadCount += 1;
      thread.isArchived = false;
    }

    thread.hasFailedMessages = cols.whatsappMessages.some(
      (m) => m.threadId === thread.id && m.deliveryStatus === 'failed',
    );
    thread.updatedAt = nowIso;

    return {
      thread: { ...thread },
      message: { ...message, templateParams: [...message.templateParams] },
    };
  });
}

export async function resolveRetriedWhatsAppMessage(
  input: ResolveRetriedWhatsAppMessageInput,
): Promise<{ thread: WhatsAppThread; message: WhatsAppMessage } | null> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().resolveRetriedWhatsAppMessage(input);
  }
  const atIso = input.atIso ?? new Date().toISOString();
  const cleanProviderId = input.providerMessageId?.trim() || null;

  return withWriteLock((db) => {
    const cols = ensurePhase3Collections(db);
    const msg = cols.whatsappMessages.find((m) => m.id === input.messageId);
    if (!msg) return null;
    const thread = cols.whatsappThreads.find((t) => t.id === msg.threadId);
    if (!thread) return null;

    msg.deliveryStatus = input.deliveryStatus;
    msg.deliveryMode = input.deliveryMode;
    msg.senderKind = 'staff';
    if (input.senderName?.trim()) {
      msg.senderName = input.senderName.trim();
    }
    if (cleanProviderId) {
      msg.providerMessageId = cleanProviderId;
    }

    if (input.deliveryStatus === 'sent') {
      msg.sentAt = atIso;
      msg.errorCode = null;
      msg.errorMessage = null;
      msg.failedAt = null;
    } else {
      msg.failedAt = atIso;
      msg.errorCode = input.errorCode ?? null;
      msg.errorMessage = input.errorMessage ?? null;
    }

    thread.hasFailedMessages = cols.whatsappMessages.some(
      (m) => m.threadId === thread.id && m.deliveryStatus === 'failed',
    );
    thread.updatedAt = atIso;

    return {
      thread: { ...thread },
      message: { ...msg, templateParams: [...msg.templateParams] },
    };
  });
}

export async function updateWhatsAppMessageStatusByProviderId(
  params: UpdateWhatsAppMessageStatusInput,
): Promise<{ updated: boolean; message: WhatsAppMessage | null; threadId: string | null }> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().updateWhatsAppMessageStatusByProviderId(params);
  }
  const cleanProviderId = params.providerMessageId?.trim() || null;
  const cleanMessageId = params.messageId?.trim() || null;
  if (!cleanProviderId && !cleanMessageId) {
    return { updated: false, message: null, threadId: null };
  }
  const atIso = params.atIso ?? new Date().toISOString();

  return withWriteLock((db) => {
    const cols = ensurePhase3Collections(db);
    const msg = cols.whatsappMessages.find(
      (m) =>
        (cleanProviderId && m.providerMessageId === cleanProviderId) ||
        (cleanMessageId && m.id === cleanMessageId),
    );

    if (!msg) {
      let notifMatched = false;
      if (cleanProviderId) {
        for (const notif of db.notifications) {
          if (notif.providerMessageId === cleanProviderId) {
            const currentAsDelivery = notif.deliveryStatus ?? (notif.status === 'sent' ? 'sent' : notif.status === 'failed' ? 'failed' : 'queued');
            const nextStatus = resolveNextDeliveryStatus(currentAsDelivery, params.status);
            if (nextStatus === 'failed') {
              notif.status = 'failed';
              notif.deliveryStatus = 'failed';
              notif.errorMessage = params.errorMessage ?? notif.errorMessage;
              notifMatched = true;
            } else if (nextStatus === 'sent' || nextStatus === 'delivered' || nextStatus === 'read') {
              notif.status = 'sent';
              notif.deliveryStatus = nextStatus;
              if (!notif.sentAt) notif.sentAt = atIso;
              notif.errorMessage = null;
              notif.nextRetryAt = null;
              notifMatched = true;
            }
          }
        }
      }
      return { updated: notifMatched, message: null, threadId: null };
    }

    const nextStatus = resolveNextDeliveryStatus(msg.deliveryStatus, params.status);
    const changed =
      nextStatus !== msg.deliveryStatus ||
      (nextStatus === 'failed' &&
        (Boolean(params.errorCode && params.errorCode !== msg.errorCode) ||
          Boolean(params.errorMessage && params.errorMessage !== msg.errorMessage)));

    if (!changed) {
      return {
        updated: false,
        message: { ...msg, templateParams: [...msg.templateParams] },
        threadId: msg.threadId,
      };
    }

    msg.deliveryStatus = nextStatus;
    if (nextStatus === 'sent') {
      if (!msg.sentAt) msg.sentAt = atIso;
    } else if (nextStatus === 'delivered') {
      if (!msg.sentAt) msg.sentAt = atIso;
      if (!msg.deliveredAt) msg.deliveredAt = atIso;
      msg.errorCode = null;
      msg.errorMessage = null;
      msg.failedAt = null;
    } else if (nextStatus === 'read') {
      if (!msg.sentAt) msg.sentAt = atIso;
      if (!msg.deliveredAt) msg.deliveredAt = atIso;
      if (!msg.readAt) msg.readAt = atIso;
      msg.errorCode = null;
      msg.errorMessage = null;
      msg.failedAt = null;
    } else if (nextStatus === 'failed') {
      msg.failedAt = atIso;
      msg.errorCode = params.errorCode ?? msg.errorCode;
      msg.errorMessage = params.errorMessage ?? msg.errorMessage;
    }

    const thread = cols.whatsappThreads.find((t) => t.id === msg.threadId);
    if (thread) {
      thread.hasFailedMessages = cols.whatsappMessages.some(
        (m) => m.threadId === thread.id && m.deliveryStatus === 'failed',
      );
      thread.updatedAt = atIso;
    }

    for (const notif of db.notifications) {
      const matchesNotif =
        (msg.notificationId && notif.id === msg.notificationId) ||
        (msg.providerMessageId && notif.providerMessageId === msg.providerMessageId);
      if (!matchesNotif) continue;
      if (nextStatus === 'failed') {
        notif.status = 'failed';
        notif.deliveryStatus = 'failed';
        notif.errorMessage = params.errorMessage ?? msg.errorMessage ?? notif.errorMessage;
      } else if (nextStatus === 'sent' || nextStatus === 'delivered' || nextStatus === 'read') {
        notif.status = 'sent';
        notif.deliveryStatus = nextStatus;
        if (!notif.sentAt) notif.sentAt = atIso;
        notif.errorMessage = null;
        notif.nextRetryAt = null;
      }
    }

    return {
      updated: true,
      message: { ...msg, templateParams: [...msg.templateParams] },
      threadId: msg.threadId,
    };
  });
}

export async function markWhatsAppThreadRead(
  threadId: string,
  atIso?: string,
): Promise<WhatsAppThread | null> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().markWhatsAppThreadRead(threadId, atIso);
  }
  const readAt = atIso ?? new Date().toISOString();
  return withWriteLock((db) => {
    const cols = ensurePhase3Collections(db);
    const thread = cols.whatsappThreads.find((t) => t.id === threadId);
    if (!thread) return null;
    thread.unreadCount = 0;
    thread.lastReadAt = readAt;
    thread.updatedAt = readAt;
    return { ...thread };
  });
}

export async function getWhatsAppThreadWindow(
  lookup: { threadId?: string; phoneE164?: string },
  nowMs = Date.now(),
): Promise<WhatsAppServiceWindowDTO> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().getWhatsAppThreadWindow(lookup, nowMs);
  }
  const db = getSnapshot();
  const threads = db.whatsappThreads ?? [];
  let thread: WhatsAppThread | undefined;
  if (lookup.threadId) {
    thread = threads.find((t) => t.id === lookup.threadId);
  } else if (lookup.phoneE164) {
    const canonical = canonicalizeWhatsAppPhoneE164(lookup.phoneE164);
    thread = threads.find(
      (t) =>
        (canonical && canonicalizeWhatsAppPhoneE164(t.phoneE164) === canonical) ||
        phonesMatchE164(t.phoneE164, lookup.phoneE164 ?? ''),
    );
  }
  return computeWhatsAppServiceWindow(thread?.lastInboundAt ?? null, nowMs);
}

export async function getWhatsAppUnreadSummary(params?: {
  role?: AdminRole;
  staffMemberId?: string | null;
  nowMs?: number;
}): Promise<WhatsAppInboxSummaryDTO> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().getWhatsAppUnreadSummary(params);
  }
  const db = getSnapshot();
  const nowMs = params?.nowMs ?? Date.now();
  const visibleSummaries = (db.whatsappThreads ?? [])
    .filter(
      (t) =>
        !t.isArchived &&
        isThreadVisibleToActor(db, t, params?.role, params?.staffMemberId),
    )
    .map((t) => buildThreadSummaryDTOFromDb(db, t, nowMs));
  return computeDemoInboxSummary(
    db,
    visibleSummaries,
    params?.role,
    params?.staffMemberId,
  );
}


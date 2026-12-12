'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { shallowReplaceUrl } from './useShallowUrlSync';
import type { z } from 'zod';
import type {
  WhatsAppInboxSummaryDTO,
  WhatsAppRemindersActionSchema,
  WhatsAppRemindersResponseDTO,
  WhatsAppSendMessageSchema,
  WhatsAppSendResponseDTO,
  WhatsAppSettingsActionSchema,
  WhatsAppSettingsResponseDTO,
  WhatsAppSimulateEventSchema,
  WhatsAppSimulateResponseDTO,
  WhatsAppThreadDetailResponseDTO,
  WhatsAppThreadFilterSchema,
  WhatsAppThreadsListResponseDTO,
  WhatsAppThreadSummaryDTO,
} from '@/lib/contracts';
import { parseWhatsAppParams, whatsappHref, type WhatsAppFilterParam } from '@/lib/admin-links';
import type { AdminOverviewPayload } from '@/lib/admin/overview-types';
import { fetchJsonWithTimeout } from '@/lib/http/client-fetch';
import { canonicalizeWhatsAppPhoneE164 } from '@/lib/notifications/whatsapp-inbox';
import {
  ADMIN_CACHE_KEYS,
  fetchAdminJson,
  invalidateAdminDomain,
  mutateAdminCache,
  useAdminCachedQuery,
} from './useAdminCache';

export type WhatsAppTabId = 'mensajes' | 'recordatorios' | 'conexion';
type WhatsAppThreadFilter = z.infer<typeof WhatsAppThreadFilterSchema>;
type WhatsAppReminderFilter = 'pending' | 'sent' | 'failed' | 'canceled';
type WhatsAppSendMessageInput = z.input<typeof WhatsAppSendMessageSchema>;
type WhatsAppRemindersActionInput = z.input<typeof WhatsAppRemindersActionSchema>;
type WhatsAppSettingsActionInput = z.input<typeof WhatsAppSettingsActionSchema>;
type WhatsAppSimulateEventInput = z.input<typeof WhatsAppSimulateEventSchema>;

interface WhatsAppBannerState {
  status: 'success' | 'error' | 'warning';
  title: string;
  description?: string;
  fallbackWaMeUrl?: string;
}

interface WhatsAppNewChatPrefill {
  phoneE164: string;
  clientName?: string;
  bookingId?: string | null;
}

interface WhatsAppSendActionResult {
  ok: boolean;
  error?: string;
  code?: string;
  fallbackWaMeUrl?: string;
  threadId?: string;
}

interface UseWhatsAppWorkspaceOptions {
  enabled: boolean;
  clients?: ReadonlyArray<{ id: string; fullName: string; phoneE164: string }>;
  onRefreshOverview?: () => Promise<void>;
  pollIntervalMs?: number;
}

export interface UseWhatsAppWorkspaceReturn {
  activeTab: WhatsAppTabId;
  setActiveTab: (tab: WhatsAppTabId) => void;
  filter: WhatsAppThreadFilter;
  setFilter: (filter: WhatsAppThreadFilter) => void;
  openInboxWithFilter: (filter: WhatsAppThreadFilter) => void;
  initialReminderFilter: WhatsAppReminderFilter | undefined;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  selectedThreadId: string | null;
  setSelectedThreadId: (threadId: string | null) => void;
  contextBookingId: string | null;
  newChatPrefill: WhatsAppNewChatPrefill | null;
  clearNewChatPrefill: () => void;
  threadsData: WhatsAppThreadsListResponseDTO | null;
  threads: WhatsAppThreadSummaryDTO[];
  summary: WhatsAppInboxSummaryDTO;
  threadDetail: WhatsAppThreadDetailResponseDTO | null;
  remindersData: WhatsAppRemindersResponseDTO | null;
  settingsData: WhatsAppSettingsResponseDTO | null;
  simulationResult: WhatsAppSimulateResponseDTO | null;
  isLoadingThreads: boolean;
  isLoadingDetail: boolean;
  isLoadingReminders: boolean;
  isLoadingSettings: boolean;
  threadsError: string | null;
  detailError: string | null;
  remindersError: string | null;
  settingsError: string | null;
  isSending: boolean;
  retryingMessageId: string | null;
  isSubmittingReminder: boolean;
  isSubmittingSettings: boolean;
  isCheckingLive: boolean;
  isSimulating: boolean;
  banner: WhatsAppBannerState | null;
  dismissBanner: () => void;
  sendMessage: (input: WhatsAppSendMessageInput) => Promise<WhatsAppSendActionResult>;
  retryMessage: (messageId: string) => Promise<boolean>;
  runReminderAction: (action: WhatsAppRemindersActionInput) => Promise<boolean>;
  runSettingsAction: (action: WhatsAppSettingsActionInput) => Promise<boolean>;
  runSimulation: (input: WhatsAppSimulateEventInput) => Promise<boolean>;
  refreshLiveMeta: () => Promise<void>;
  refreshThreads: () => void;
  refreshReminders: () => void;
  refreshSettings: () => void;
  refreshAll: () => void;
  openThreadByPhone: (
    phone: string,
    options?: { clientName?: string | null; bookingId?: string | null },
  ) => void;
}

const EMPTY_SUMMARY: WhatsAppInboxSummaryDTO = {
  unreadCount: 0,
  failedCount: 0,
  failedRemindersCount: 0,
  pendingRemindersCount: 0,
  windowOpenCount: 0,
  totalThreads: 0,
};

const DEFAULT_POLL_MS = 15_000;
const SEARCH_DEBOUNCE_MS = 220;

export function parseWhatsAppTabParam(raw: string | null | undefined): WhatsAppTabId {
  const normalized = (raw ?? '').trim().toLowerCase();
  if (normalized === 'recordatorios' || normalized === 'reminders') return 'recordatorios';
  if (normalized === 'conexion' || normalized === 'settings' || normalized === 'plantillas') {
    return 'conexion';
  }
  return 'mensajes';
}

export function parseWhatsAppThreadFilterParam(
  raw: string | null | undefined,
): WhatsAppThreadFilter {
  const normalized = (raw ?? '').trim().toLowerCase();
  if (normalized === 'unread') return 'unread';
  if (normalized === 'window_open' || normalized === 'window') return 'window_open';
  if (normalized === 'failed') return 'failed';
  return 'all';
}

export function parseWhatsAppReminderFilterParam(
  raw: string | null | undefined,
): WhatsAppReminderFilter | undefined {
  const normalized = (raw ?? '').trim().toLowerCase();
  if (
    normalized === 'pending' ||
    normalized === 'sent' ||
    normalized === 'failed' ||
    normalized === 'canceled'
  ) {
    return normalized;
  }
  return undefined;
}

export function findMatchingThreadByTarget(
  threads: readonly WhatsAppThreadSummaryDTO[],
  target: { phone?: string | null; clientId?: string | null },
): WhatsAppThreadSummaryDTO | null {
  if (target.clientId) {
    const byClient = threads.find((thread) => thread.clientId === target.clientId);
    if (byClient) return byClient;
  }
  if (target.phone) {
    const canonical = canonicalizeWhatsAppPhoneE164(target.phone);
    if (canonical) {
      const byPhone = threads.find(
        (thread) => canonicalizeWhatsAppPhoneE164(thread.phoneE164) === canonical,
      );
      if (byPhone) return byPhone;
    }
  }
  return null;
}

function describeReminderActionSuccess(action: WhatsAppRemindersActionInput): string {
  switch (action.action) {
    case 'toggle_workflow':
      return action.isEnabled ? 'Aviso automático activado.' : 'Aviso automático pausado.';
    case 'update_workflow':
      return 'Mensaje y programación actualizados.';
    case 'retry_notification':
      return 'Recordatorio reprogramado en cola para envío inmediato.';
    case 'cancel_notification':
      return 'Recordatorio cancelado.';
    case 'trigger_now':
      return 'Recordatorio enviado ahora.';
    case 'run_due_now':
      return 'Cola de recordatorios ejecutada.';
    case 'send_test_reminder':
      return 'Recordatorio de prueba enviado.';
  }
}

function describeSettingsActionSuccess(action: WhatsAppSettingsActionInput): string {
  switch (action.action) {
    case 'update_settings':
      return 'Ajustes de WhatsApp guardados.';
    case 'update_template':
      return 'Plantilla oficial actualizada.';
    case 'sync_meta_templates':
      return 'Plantillas sincronizadas con Meta.';
    case 'send_test':
      return 'Mensaje de prueba enviado.';
  }
}

export function useWhatsAppWorkspace({
  enabled,
  clients,
  onRefreshOverview,
  pollIntervalMs = DEFAULT_POLL_MS,
}: UseWhatsAppWorkspaceOptions): UseWhatsAppWorkspaceReturn {
  const searchParams = useSearchParams();

  const linkParams = parseWhatsAppParams(searchParams);
  const paramTab = searchParams.get('tab');
  const paramPhone = linkParams.phone ?? '';
  const paramClientId = linkParams.clientId ?? '';
  const paramBookingId = linkParams.bookingId ?? '';
  const paramFilter = searchParams.get('filter')?.trim() ?? '';
  const paramQ = linkParams.q ?? '';

  const [activeTab, setActiveTabState] = useState<WhatsAppTabId>(() =>
    parseWhatsAppTabParam(paramTab),
  );
  const [filter, setFilterState] = useState<WhatsAppThreadFilter>(() =>
    parseWhatsAppTabParam(paramTab) === 'mensajes'
      ? parseWhatsAppThreadFilterParam(paramFilter)
      : 'all',
  );
  const [initialReminderFilter, setInitialReminderFilter] = useState<
    WhatsAppReminderFilter | undefined
  >(() =>
    parseWhatsAppTabParam(paramTab) === 'recordatorios'
      ? parseWhatsAppReminderFilterParam(paramFilter)
      : undefined,
  );
  const [searchQuery, setSearchQuery] = useState(paramQ);
  const [debouncedSearch, setDebouncedSearch] = useState(paramQ);
  const [selectedThreadId, setSelectedThreadIdState] = useState<string | null>(null);
  const [contextBookingId, setContextBookingId] = useState<string | null>(
    paramBookingId || null,
  );
  const [newChatPrefill, setNewChatPrefill] = useState<WhatsAppNewChatPrefill | null>(null);
  const [pendingTarget, setPendingTarget] = useState<{
    phone: string;
    clientId: string;
    clientName?: string;
    bookingId: string | null;
  } | null>(() =>
    paramPhone || paramClientId
      ? {
          phone: paramPhone,
          clientId: paramClientId,
          bookingId: paramBookingId || null,
        }
      : null,
  );
  const [banner, setBanner] = useState<WhatsAppBannerState | null>(null);
  const [isSending, setIsSending] = useState(false);
  const sendLockRef = useRef(false);
  const retryLockRef = useRef(false);
  const [retryingMessageId, setRetryingMessageId] = useState<string | null>(null);
  const [isSubmittingReminder, setIsSubmittingReminder] = useState(false);
  const [isSubmittingSettings, setIsSubmittingSettings] = useState(false);
  const [isCheckingLive, setIsCheckingLive] = useState(false);
  const [isSimulating, setIsSimulating] = useState(false);
  const [simulationResult, setSimulationResult] = useState<WhatsAppSimulateResponseDTO | null>(
    null,
  );

  const urlSignature = `${paramTab ?? ''}|${paramPhone}|${paramClientId}|${paramBookingId}|${paramFilter}|${paramQ}`;
  const [appliedUrlSignature, setAppliedUrlSignature] = useState<string>(urlSignature);
  const [expectedUrlSignature, setExpectedUrlSignature] = useState<string | null>(null);

  const lastMarkedReadKeyRef = useRef<string>('');
  const refreshOverviewRef = useRef(onRefreshOverview);

  if (urlSignature !== appliedUrlSignature) {
    setAppliedUrlSignature(urlSignature);
    if (urlSignature === expectedUrlSignature) {
      setExpectedUrlSignature(null);
    } else {
      setExpectedUrlSignature(null);
      const nextTab = paramPhone || paramClientId ? 'mensajes' : parseWhatsAppTabParam(paramTab);
      setActiveTabState(nextTab);
      if (paramPhone || paramClientId) {
        setFilterState('all');
        setSearchQuery('');
        setDebouncedSearch('');
        setPendingTarget({
          phone: paramPhone,
          clientId: paramClientId,
          bookingId: paramBookingId || null,
        });
      } else if (nextTab === 'mensajes') {
        setFilterState(parseWhatsAppThreadFilterParam(paramFilter));
        setSearchQuery(paramQ);
        setDebouncedSearch(paramQ);
      } else if (nextTab === 'recordatorios') {
        setInitialReminderFilter(parseWhatsAppReminderFilterParam(paramFilter));
      }
      if (paramBookingId) {
        setContextBookingId(paramBookingId);
      }
    }
  }

  useEffect(() => {
    refreshOverviewRef.current = onRefreshOverview;
  }, [onRefreshOverview]);

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (trimmed === debouncedSearch) return;
    const timer = window.setTimeout(() => {
      setDebouncedSearch(trimmed);
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [debouncedSearch, searchQuery]);

  const threadsKey = enabled ? ADMIN_CACHE_KEYS.whatsappThreads(filter, debouncedSearch) : null;
  const threadsQuery = useAdminCachedQuery<WhatsAppThreadsListResponseDTO>(
    threadsKey,
    (signal) => fetchAdminJson<WhatsAppThreadsListResponseDTO>(threadsKey ?? '', signal),
    { enabled: Boolean(threadsKey), staleTimeMs: 10_000 },
  );

  const detailKey =
    enabled && selectedThreadId
      ? ADMIN_CACHE_KEYS.whatsappThreadDetail(selectedThreadId)
      : null;
  const detailQuery = useAdminCachedQuery<WhatsAppThreadDetailResponseDTO>(
    detailKey,
    (signal) => fetchAdminJson<WhatsAppThreadDetailResponseDTO>(detailKey ?? '', signal),
    { enabled: Boolean(detailKey), staleTimeMs: 5_000 },
  );

  const remindersKey =
    enabled && activeTab === 'recordatorios' ? ADMIN_CACHE_KEYS.whatsappReminders : null;
  const remindersQuery = useAdminCachedQuery<WhatsAppRemindersResponseDTO>(
    remindersKey,
    (signal) => fetchAdminJson<WhatsAppRemindersResponseDTO>(ADMIN_CACHE_KEYS.whatsappReminders, signal),
    { enabled: Boolean(remindersKey), staleTimeMs: 10_000 },
  );

  const settingsKey =
    enabled && activeTab === 'conexion' ? ADMIN_CACHE_KEYS.whatsappSettings : null;
  const settingsQuery = useAdminCachedQuery<WhatsAppSettingsResponseDTO>(
    settingsKey,
    (signal) => fetchAdminJson<WhatsAppSettingsResponseDTO>(ADMIN_CACHE_KEYS.whatsappSettings, signal),
    { enabled: Boolean(settingsKey), staleTimeMs: 15_000 },
  );

  const threads = useMemo(() => threadsQuery.data?.threads ?? [], [threadsQuery.data]);
  const summary = threadsQuery.data?.summary ?? EMPTY_SUMMARY;

  if (enabled && pendingTarget && threadsQuery.data) {
    const matched = findMatchingThreadByTarget(threadsQuery.data.threads, {
      phone: pendingTarget.phone,
      clientId: pendingTarget.clientId,
    });
    if (matched) {
      setSelectedThreadIdState(matched.id);
      setNewChatPrefill(null);
      setPendingTarget(null);
    } else if (filter !== 'all' || debouncedSearch !== '') {
      setFilterState('all');
      setSearchQuery('');
      setDebouncedSearch('');
    } else {
      const matchedClient = pendingTarget.clientId
        ? clients?.find((client) => client.id === pendingTarget.clientId)
        : undefined;
      const canonical = canonicalizeWhatsAppPhoneE164(
        pendingTarget.phone || matchedClient?.phoneE164 || '',
      );
      if (canonical) {
        setNewChatPrefill({
          phoneE164: canonical,
          clientName: pendingTarget.clientName ?? matchedClient?.fullName,
          bookingId: pendingTarget.bookingId,
        });
      }
      setPendingTarget(null);
    }
  }

  const markThreadReadOptimistic = useCallback(
    async (thread: WhatsAppThreadSummaryDTO) => {
      if (thread.unreadCount <= 0) return;
      const readKey = `${thread.id}:${thread.lastMessageAt ?? ''}:${thread.unreadCount}`;
      if (lastMarkedReadKeyRef.current === readKey) return;
      lastMarkedReadKeyRef.current = readKey;

      const delta = thread.unreadCount;
      if (threadsKey) {
        mutateAdminCache<WhatsAppThreadsListResponseDTO>(threadsKey, (prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            summary: {
              ...prev.summary,
              unreadCount: Math.max(0, prev.summary.unreadCount - delta),
            },
            threads: prev.threads.map((item) =>
              item.id === thread.id ? { ...item, unreadCount: 0 } : item,
            ),
          };
        });
      }
      const updateUnread = (prev: AdminOverviewPayload | undefined) => {
        if (!prev?.whatsappInboxSummary) return prev;
        return {
          ...prev,
          whatsappInboxSummary: {
            ...prev.whatsappInboxSummary,
            unreadCount: Math.max(0, prev.whatsappInboxSummary.unreadCount - delta),
          },
        };
      };
      mutateAdminCache<AdminOverviewPayload>(ADMIN_CACHE_KEYS.overviewLite, updateUnread);
      mutateAdminCache<AdminOverviewPayload>(ADMIN_CACHE_KEYS.overview, updateUnread);

      const res = await fetchJsonWithTimeout<{ ok?: boolean }>(
        `/api/admin/whatsapp/threads/${encodeURIComponent(thread.id)}/read`,
        { method: 'POST', timeoutMs: 10_000 },
      );
      if (!res.ok) {
        lastMarkedReadKeyRef.current = '';
        void refreshOverviewRef.current?.();
      }
    },
    [threadsKey],
  );

  useEffect(() => {
    if (!enabled || activeTab !== 'mensajes' || !selectedThreadId) return;
    const selected = threads.find((item) => item.id === selectedThreadId);
    if (selected && selected.unreadCount > 0) {
      void markThreadReadOptimistic(selected);
    }
  }, [activeTab, enabled, markThreadReadOptimistic, selectedThreadId, threads]);

  const revalidateThreadsRef = useRef(threadsQuery.revalidate);
  const revalidateDetailRef = useRef(detailQuery.revalidate);
  const revalidateRemindersRef = useRef(remindersQuery.revalidate);

  useEffect(() => {
    revalidateThreadsRef.current = threadsQuery.revalidate;
    revalidateDetailRef.current = detailQuery.revalidate;
    revalidateRemindersRef.current = remindersQuery.revalidate;
  }, [detailQuery.revalidate, remindersQuery.revalidate, threadsQuery.revalidate]);

  useEffect(() => {
    if (
      !enabled ||
      pollIntervalMs <= 0 ||
      activeTab === 'conexion' ||
      typeof window === 'undefined'
    ) {
      return;
    }

    const triggerRefresh = () => {
      if (document.visibilityState !== 'visible') return;
      if (activeTab === 'mensajes') {
        void revalidateThreadsRef.current();
        if (selectedThreadId) {
          void revalidateDetailRef.current();
        }
      } else if (activeTab === 'recordatorios') {
        void revalidateRemindersRef.current();
      }
    };

    const intervalId = window.setInterval(triggerRefresh, pollIntervalMs);
    document.addEventListener('visibilitychange', triggerRefresh);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', triggerRefresh);
    };
  }, [activeTab, enabled, pollIntervalMs, selectedThreadId]);

  const syncUrlParams = useCallback(
    (next: { tab?: WhatsAppTabId; filter?: string | null; q?: string | null }) => {
      const targetTab = next.tab ?? activeTab;
      const targetFilter: WhatsAppFilterParam | undefined =
        next.filter === 'unread' ||
        next.filter === 'window_open' ||
        next.filter === 'failed'
          ? next.filter
          : undefined;
      const targetQ =
        targetTab === 'mensajes'
          ? (next.q !== undefined ? (next.q ?? '').trim() : searchQuery.trim())
          : '';
      const nextUrl = whatsappHref({
        tab: targetTab !== 'mensajes' ? targetTab : undefined,
        filter: targetFilter,
        q: targetQ || undefined,
      });
      const nextSig = `${targetTab === 'mensajes' ? '' : targetTab}||||${
        targetFilter ?? ''
      }|${targetQ}`;
      setExpectedUrlSignature(nextSig);
      shallowReplaceUrl(nextUrl);
    },
    [activeTab, searchQuery],
  );

  const setActiveTab = useCallback(
    (nextTab: WhatsAppTabId) => {
      setActiveTabState(nextTab);
      syncUrlParams({ tab: nextTab, filter: nextTab === 'mensajes' ? filter : null });
    },
    [filter, syncUrlParams],
  );

  const setFilter = useCallback(
    (nextFilter: WhatsAppThreadFilter) => {
      setFilterState(nextFilter);
      if (activeTab === 'mensajes') {
        syncUrlParams({ tab: 'mensajes', filter: nextFilter });
      }
    },
    [activeTab, syncUrlParams],
  );

  const openInboxWithFilter = useCallback(
    (nextFilter: WhatsAppThreadFilter) => {
      setActiveTabState('mensajes');
      setFilterState(nextFilter);
      syncUrlParams({ tab: 'mensajes', filter: nextFilter });
    },
    [syncUrlParams],
  );

  const setSelectedThreadId = useCallback((threadId: string | null) => {
    setSelectedThreadIdState(threadId);
    if (!threadId) {
      setContextBookingId(null);
    }
  }, []);

  const clearNewChatPrefill = useCallback(() => {
    setNewChatPrefill(null);
  }, []);

  const dismissBanner = useCallback(() => {
    setBanner(null);
  }, []);

  const openThreadByPhone = useCallback(
    (phone: string, options?: { clientName?: string | null; bookingId?: string | null }) => {
      const canonical = canonicalizeWhatsAppPhoneE164(phone) || phone.trim();
      setActiveTabState('mensajes');
      setContextBookingId(options?.bookingId ?? null);

      const matched = findMatchingThreadByTarget(threads, { phone: canonical });
      if (matched) {
        setSelectedThreadIdState(matched.id);
        setNewChatPrefill(null);
        setPendingTarget(null);
        syncUrlParams({ tab: 'mensajes', filter });
        return;
      }

      setFilterState('all');
      setSearchQuery('');
      setDebouncedSearch('');
      setPendingTarget({
        phone: canonical,
        clientId: '',
        clientName: options?.clientName ?? undefined,
        bookingId: options?.bookingId ?? null,
      });
      syncUrlParams({ tab: 'mensajes', filter: 'all' });
    },
    [filter, syncUrlParams, threads],
  );

  const refreshThreads = useCallback(() => {
    void threadsQuery.revalidate();
    if (selectedThreadId) {
      void detailQuery.revalidate();
    }
  }, [detailQuery, selectedThreadId, threadsQuery]);

  const refreshReminders = useCallback(() => {
    void remindersQuery.revalidate();
  }, [remindersQuery]);

  const refreshSettings = useCallback(() => {
    void settingsQuery.revalidate();
  }, [settingsQuery]);

  const refreshAll = useCallback(() => {
    void threadsQuery.revalidate();
    if (selectedThreadId) void detailQuery.revalidate();
    if (activeTab === 'recordatorios') void remindersQuery.revalidate();
    if (activeTab === 'conexion') void settingsQuery.revalidate();
    void refreshOverviewRef.current?.();
  }, [activeTab, detailQuery, remindersQuery, selectedThreadId, settingsQuery, threadsQuery]);

  const refreshLiveMeta = useCallback(async () => {
    if (isCheckingLive) return;
    setIsCheckingLive(true);
    setBanner(null);
    try {
      const json = await fetchAdminJson<WhatsAppSettingsResponseDTO>(
        `${ADMIN_CACHE_KEYS.whatsappSettings}?live=1`,
      );
      settingsQuery.mutate(json);
      if (json.liveMeta?.ok) {
        setBanner({
          status: 'success',
          title: 'Conexión con WhatsApp Business verificada.',
        });
      } else if (json.liveMeta?.error) {
        setBanner({
          status: 'warning',
          title: 'No se pudo verificar el estado en vivo de Meta.',
          description: json.liveMeta.error,
        });
      }
    } catch (err: unknown) {
      setBanner({
        status: 'error',
        title:
          err instanceof Error
            ? err.message
            : 'No se pudo consultar la conexión con Meta.',
      });
    } finally {
      setIsCheckingLive(false);
    }
  }, [isCheckingLive, settingsQuery]);

  const sendMessage = useCallback(
    async (input: WhatsAppSendMessageInput): Promise<WhatsAppSendActionResult> => {
      if (sendLockRef.current || isSending) {
        return { ok: false, error: 'Ya hay un envío en curso.' };
      }
      sendLockRef.current = true;
      setIsSending(true);
      setBanner(null);
      try {
        const res = await fetchJsonWithTimeout<
          Partial<WhatsAppSendResponseDTO> & { error?: string; code?: string }
        >('/api/admin/whatsapp/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
          timeoutMs: 20_000,
        });
        const json = res.data;

        if (!res.ok || !json?.ok) {
          const errorText = res.ok
            ? json?.error || 'No se pudo enviar el mensaje por WhatsApp.'
            : res.error || 'No se pudo enviar el mensaje por WhatsApp.';
          setBanner({
            status: res.status === 422 || res.status === 429 ? 'warning' : 'error',
            title: errorText,
            fallbackWaMeUrl: json?.fallbackWaMeUrl,
          });
          invalidateAdminDomain('whatsapp');
          void refreshOverviewRef.current?.();
          return {
            ok: false,
            error: errorText,
            code: json?.code,
            fallbackWaMeUrl: json?.fallbackWaMeUrl,
          };
        }

        const nextThreadId = json.thread?.id ?? selectedThreadId;
        if (nextThreadId) {
          setSelectedThreadIdState(nextThreadId);
        }
        setNewChatPrefill(null);

        if (json.message && nextThreadId) {
          const sentMsg = json.message;
          const updatedThread = json.thread;
          mutateAdminCache<WhatsAppThreadDetailResponseDTO>(
            ADMIN_CACHE_KEYS.whatsappThreadDetail(nextThreadId),
            (prev) => {
              if (!prev) return prev;
              const alreadyExists = prev.messages.some((m) => m.id === sentMsg.id);
              return {
                ...prev,
                thread: updatedThread ?? prev.thread,
                messages: alreadyExists ? prev.messages : [...prev.messages, sentMsg],
                quota: json.quota ?? prev.quota,
              };
            },
          );
        }

        if (json.quota) {
          const nextQuota = json.quota;
          const syncQuota = (prev: AdminOverviewPayload | undefined) =>
            prev ? { ...prev, whatsappUsage: nextQuota } : prev;
          mutateAdminCache<AdminOverviewPayload>(ADMIN_CACHE_KEYS.overviewLite, syncQuota);
          mutateAdminCache<AdminOverviewPayload>(ADMIN_CACHE_KEYS.overview, syncQuota);
        }

        invalidateAdminDomain('whatsapp');
        void refreshOverviewRef.current?.();

        if (json.deliveryMode === 'fallback_email_wame') {
          setBanner({
            status: 'warning',
            title: 'Mensaje registrado en modo respaldo.',
            description: 'Puedes abrir el chat directo en WhatsApp para entregarlo.',
            fallbackWaMeUrl: json.fallbackWaMeUrl,
          });
        }

        return {
          ok: true,
          threadId: nextThreadId ?? undefined,
          fallbackWaMeUrl: json.fallbackWaMeUrl,
        };
      } finally {
        sendLockRef.current = false;
        setIsSending(false);
      }
    },
    [isSending, selectedThreadId],
  );

  const retryMessage = useCallback(
    async (messageId: string): Promise<boolean> => {
      if (retryLockRef.current || retryingMessageId) return false;
      retryLockRef.current = true;
      setRetryingMessageId(messageId);
      setBanner(null);
      try {
        const res = await fetchJsonWithTimeout<
          Partial<WhatsAppSendResponseDTO> & { error?: string; code?: string }
        >(`/api/admin/whatsapp/messages/${encodeURIComponent(messageId)}/retry`, {
          method: 'POST',
          timeoutMs: 20_000,
        });
        const json = res.data;
        if (!res.ok || !json?.ok) {
          setBanner({
            status: res.status === 422 || res.status === 429 ? 'warning' : 'error',
            title: res.ok
              ? json?.error || 'No se pudo reintentar el envío.'
              : res.error || 'No se pudo reintentar el envío.',
            fallbackWaMeUrl: json?.fallbackWaMeUrl,
          });
          return false;
        }
        setBanner({ status: 'success', title: 'Mensaje reenviado correctamente.' });
        invalidateAdminDomain('whatsapp');
        void refreshOverviewRef.current?.();
        return true;
      } finally {
        retryLockRef.current = false;
        setRetryingMessageId(null);
      }
    },
    [retryingMessageId],
  );

  const runReminderAction = useCallback(
    async (action: WhatsAppRemindersActionInput): Promise<boolean> => {
      if (isSubmittingReminder) return false;
      setIsSubmittingReminder(true);
      setBanner(null);
      try {
        const res = await fetchJsonWithTimeout<{
          ok?: boolean;
          error?: string;
          message?: string;
          fallbackWaMeUrl?: string;
        }>('/api/admin/whatsapp/reminders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(action),
          timeoutMs: 20_000,
        });
        const json = res.data;
        if (!res.ok || json?.ok === false) {
          setBanner({
            status: 'error',
            title: res.ok
              ? json?.error || 'No se pudo completar la acción de recordatorios.'
              : res.error || 'No se pudo completar la acción de recordatorios.',
            fallbackWaMeUrl: json?.fallbackWaMeUrl,
          });
          return false;
        }
        setBanner({
          status: 'success',
          title: json?.message || describeReminderActionSuccess(action),
          fallbackWaMeUrl: json?.fallbackWaMeUrl,
        });
        invalidateAdminDomain('whatsapp');
        if (
          action.action === 'retry_notification' ||
          action.action === 'cancel_notification' ||
          action.action === 'trigger_now' ||
          action.action === 'run_due_now'
        ) {
          void refreshOverviewRef.current?.();
        }
        return true;
      } finally {
        setIsSubmittingReminder(false);
      }
    },
    [isSubmittingReminder],
  );

  const runSettingsAction = useCallback(
    async (action: WhatsAppSettingsActionInput): Promise<boolean> => {
      if (isSubmittingSettings) return false;
      setIsSubmittingSettings(true);
      setBanner(null);
      try {
        const res = await fetchJsonWithTimeout<{
          ok?: boolean;
          error?: string;
          message?: string;
          fallbackWaMeUrl?: string;
        }>('/api/admin/whatsapp/settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(action),
          timeoutMs: 20_000,
        });
        const json = res.data;
        if (!res.ok || json?.ok === false) {
          setBanner({
            status: 'error',
            title: res.ok
              ? json?.error || 'No se pudo guardar la configuración de WhatsApp.'
              : res.error || 'No se pudo guardar la configuración de WhatsApp.',
            fallbackWaMeUrl: json?.fallbackWaMeUrl,
          });
          return false;
        }
        setBanner({
          status: 'success',
          title: json?.message || describeSettingsActionSuccess(action),
          fallbackWaMeUrl: json?.fallbackWaMeUrl,
        });
        invalidateAdminDomain('whatsapp');
        if (action.action === 'update_settings' || action.action === 'send_test') {
          void refreshOverviewRef.current?.();
        }
        if (action.action === 'sync_meta_templates') {
          void refreshLiveMeta();
        }
        return true;
      } finally {
        setIsSubmittingSettings(false);
      }
    },
    [isSubmittingSettings, refreshLiveMeta],
  );

  const runSimulation = useCallback(
    async (input: WhatsAppSimulateEventInput): Promise<boolean> => {
      if (isSimulating) return false;
      setIsSimulating(true);
      setBanner(null);
      try {
        const res = await fetchJsonWithTimeout<WhatsAppSimulateResponseDTO & { error?: string }>(
          '/api/admin/whatsapp/simulate',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(input),
            timeoutMs: 20_000,
          },
        );
        const json = res.data;
        if (!res.ok || !json?.ok) {
          setBanner({
            status: 'error',
            title: res.ok
              ? json?.error || 'No se pudo ejecutar la simulación.'
              : res.error || 'No se pudo ejecutar la simulación.',
          });
          return false;
        }
        setSimulationResult(json);
        setBanner({
          status: 'success',
          title: json.sideEffectSummary || 'Evento de WhatsApp simulado correctamente.',
        });
        invalidateAdminDomain('whatsapp', 'bookings');
        if (json.threadId) {
          void fetchAdminJson<WhatsAppThreadDetailResponseDTO>(
            ADMIN_CACHE_KEYS.whatsappThreadDetail(json.threadId),
          )
            .then((fresh) => {
              mutateAdminCache(ADMIN_CACHE_KEYS.whatsappThreadDetail(json.threadId!), fresh);
            })
            .catch(() => undefined);
        }
        void refreshOverviewRef.current?.();
        return true;
      } finally {
        setIsSimulating(false);
      }
    },
    [isSimulating],
  );

  return {
    activeTab,
    setActiveTab,
    filter,
    setFilter,
    openInboxWithFilter,
    initialReminderFilter,
    searchQuery,
    setSearchQuery,
    selectedThreadId,
    setSelectedThreadId,
    contextBookingId,
    newChatPrefill,
    clearNewChatPrefill,
    threadsData: threadsQuery.data ?? null,
    threads,
    summary,
    threadDetail: detailQuery.data ?? null,
    remindersData: remindersQuery.data ?? null,
    settingsData: settingsQuery.data ?? null,
    simulationResult,
    isLoadingThreads: threadsQuery.isLoading,
    isLoadingDetail: detailQuery.isLoading,
    isLoadingReminders: remindersQuery.isLoading,
    isLoadingSettings: settingsQuery.isLoading,
    threadsError: threadsQuery.error ? threadsQuery.error.message : null,
    detailError: detailQuery.error ? detailQuery.error.message : null,
    remindersError: remindersQuery.error ? remindersQuery.error.message : null,
    settingsError: settingsQuery.error ? settingsQuery.error.message : null,
    isSending,
    retryingMessageId,
    isSubmittingReminder,
    isSubmittingSettings,
    isCheckingLive,
    isSimulating,
    banner,
    dismissBanner,
    sendMessage,
    retryMessage,
    runReminderAction,
    runSettingsAction,
    runSimulation,
    refreshLiveMeta,
    refreshThreads,
    refreshReminders,
    refreshSettings,
    refreshAll,
    openThreadByPhone,
  };
}

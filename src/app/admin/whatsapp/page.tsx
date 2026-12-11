'use client';

import './whatsapp.css';
import { useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { Grid } from '@astryxdesign/core/Grid';
import { ClickableCard } from '@astryxdesign/core/ClickableCard';
import { TabList, Tab } from '@astryxdesign/core/TabList';
import { ExternalLink, RefreshCw } from 'lucide-react';
import { useAdminData } from '@/components/admin/AdminProvider';
import { AdminAccessGuard } from '@/components/admin/AdminAccessGuard';
import { WhatsAppInboxTab } from '@/components/admin/whatsapp/WhatsAppInboxTab';
import type {
  WhatsAppSendMessageInput,
  WhatsAppStartNewChatInput,
} from '@/components/admin/whatsapp/whatsappUiHelpers';
import { PageHeader, PageSkeleton, SkeletonBlock } from '@/components/ui';
import { useIsNarrowScreen } from '@/lib/hooks/useIsNarrowScreen';
import { useWhatsAppAutoScroll } from '@/lib/hooks/useWhatsAppAutoScroll';
import { useWhatsAppWorkspace } from '@/lib/hooks/useWhatsAppWorkspace';
import { roleCanAccess } from '@/lib/rbac';

function WhatsAppTabFallback() {
  return (
    <VStack
      gap={4}
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-label="Cargando sección de WhatsApp"
    >
      <SkeletonBlock width="100%" height="5.5rem" radius={3} index={0} />
      <SkeletonBlock width="100%" height="14rem" radius={3} index={1} />
      <SkeletonBlock width="100%" height="12rem" radius={3} index={2} />
    </VStack>
  );
}

const WhatsAppRemindersTab = dynamic(
  () =>
    import('@/components/admin/whatsapp/WhatsAppRemindersTab').then(
      (mod) => mod.WhatsAppRemindersTab,
    ),
  { ssr: false, loading: WhatsAppTabFallback },
);

const WhatsAppConnectionTab = dynamic(
  () =>
    import('@/components/admin/whatsapp/WhatsAppConnectionTab').then(
      (mod) => mod.WhatsAppConnectionTab,
    ),
  { ssr: false, loading: WhatsAppTabFallback },
);

export default function AdminWhatsAppPage() {
  const { data, loading, refresh } = useAdminData();
  const canAccessWhatsApp = Boolean(
    data && roleCanAccess(data.session.user.role, 'whatsapp'),
  );
  const workspace = useWhatsAppWorkspace({
    enabled: canAccessWhatsApp,
    clients: data?.clients,
    onRefreshOverview: refresh,
  });
  const isNarrowScreen = useIsNarrowScreen('(max-width: 56rem)');
  const [manualNewChatOpen, setManualNewChatOpen] = useState(false);
  const timelineRef = useRef<HTMLElement | null>(null);

  const threadMessages = workspace.threadDetail?.messages;
  const lastMessageId =
    threadMessages && threadMessages.length > 0
      ? (threadMessages[threadMessages.length - 1]?.id ?? '')
      : '';
  const scrollKey = threadMessages
    ? `${threadMessages.length}:${lastMessageId}`
    : null;

  useWhatsAppAutoScroll(timelineRef, scrollKey, {
    enabled:
      canAccessWhatsApp &&
      workspace.activeTab === 'mensajes' &&
      Boolean(workspace.selectedThreadId),
    threadKey: workspace.selectedThreadId,
  });

  const clientOptions = useMemo(
    () =>
      (data?.clients ?? []).map((client) => ({
        id: client.id,
        fullName: client.fullName,
        phoneE164: client.phoneE164,
      })),
    [data],
  );

  if (loading || !data) {
    return (
      <PageSkeleton
        kpiCount={4}
        withSplit
        ariaLabel="Cargando panel de WhatsApp"
      />
    );
  }

  const role = data.session.user.role;
  const settings = data.settings;
  const timezone = settings.timezone || 'America/Mexico_City';
  const summary = workspace.summary;
  const quota =
    (workspace.activeTab === 'conexion'
      ? (workspace.settingsData?.usage ??
        workspace.threadsData?.quota ??
        data.whatsappUsage)
      : (workspace.threadDetail?.quota ??
        workspace.threadsData?.quota ??
        workspace.settingsData?.usage ??
        data.whatsappUsage)) ?? {
      monthKey: data.serverTodayKey.slice(0, 7),
      sentCount: 0,
      quotaLimit: settings.whatsappMonthlyQuota ?? 500,
      percentUsed: 0,
      alertLevel: 'ok' as const,
      warned80At: null,
      warned100At: null,
    };

  const pendingRemindersCount =
    workspace.remindersData?.metrics.pendingCount ??
    summary.pendingRemindersCount;
  const failedItemsCount =
    summary.failedCount +
    (workspace.remindersData?.metrics.failedCount ??
      summary.failedRemindersCount);
  const isNewChatOpen = manualNewChatOpen || Boolean(workspace.newChatPrefill);
  const isRefreshing =
    workspace.isLoadingThreads ||
    workspace.isLoadingReminders ||
    workspace.isLoadingSettings;

  const handleTabChange = (nextValue: string) => {
    if (
      nextValue === 'mensajes' ||
      nextValue === 'recordatorios' ||
      nextValue === 'conexion'
    ) {
      workspace.setActiveTab(nextValue);
    }
  };

  const handleNewChatOpenChange = (open: boolean) => {
    setManualNewChatOpen(open);
    if (!open) {
      workspace.clearNewChatPrefill();
    }
  };

  const handleSendMessage = (input: WhatsAppSendMessageInput) =>
    workspace.sendMessage({
      ...input,
      bookingId: input.bookingId ?? workspace.contextBookingId ?? undefined,
    });

  const handleStartNewChat = async (input: WhatsAppStartNewChatInput) => {
    const result = await workspace.sendMessage({
      mode: 'template',
      phoneE164: input.phoneE164,
      contactName: input.contactName,
      bookingId:
        workspace.newChatPrefill?.bookingId ??
        workspace.contextBookingId ??
        undefined,
      triggerKey: input.triggerKey,
      templateName: input.templateName,
      parameters: input.parameters,
    });
    if (result.ok) {
      setManualNewChatOpen(false);
      workspace.clearNewChatPrefill();
    }
    return result;
  };

  const handleOpenChatFromTab = (phoneE164: string) => {
    workspace.openThreadByPhone(phoneE164);
  };

  const isMobileChatFocused =
    isNarrowScreen &&
    workspace.activeTab === 'mensajes' &&
    Boolean(workspace.selectedThreadId);

  return (
    <AdminAccessGuard
      role={role}
      section="whatsapp"
      sectionLabel="WhatsApp"
    >
      <VStack
        gap={isMobileChatFocused ? 2 : 4}
        className={isMobileChatFocused ? 'ad-page ad-wa-page-focused' : 'ad-page'}
      >
        {!isMobileChatFocused ? (
          <>
            <PageHeader
              title="WhatsApp"
              actions={
                <Button
                  type="button"
                  label="Actualizar"
                  variant="secondary"
                  size="sm"
                  icon={<RefreshCw size={14} aria-hidden="true" />}
                  isLoading={isRefreshing}
                  isDisabled={isRefreshing}
                  onClick={workspace.refreshAll}
                />
              }
            />

            <VStack as="section" aria-label="Resumen de WhatsApp" gap={0}>
              <Grid columns={{ minWidth: 150, max: 4 }} gap={2}>
              {[
                {
                  key: 'unread',
                  value: String(summary.unreadCount),
                  label: 'Sin leer',
                  isAlert: summary.unreadCount > 0,
                  onClick: () => {
                    workspace.openInboxWithFilter(
                      workspace.filter === 'unread' ? 'all' : 'unread',
                    );
                  },
                },
                {
                  key: 'window',
                  value: String(summary.windowOpenCount),
                  label: 'Listos para responder',
                  isAlert: false,
                  onClick: () => {
                    workspace.openInboxWithFilter(
                      workspace.filter === 'window_open' ? 'all' : 'window_open',
                    );
                  },
                },
                {
                  key: 'reminders',
                  value: `${pendingRemindersCount} / ${failedItemsCount}`,
                  label: 'Programados / sin enviar',
                  isAlert: failedItemsCount > 0,
                  onClick: () => workspace.setActiveTab('recordatorios'),
                },
                {
                  key: 'quota',
                  value: `${quota.sentCount}/${quota.quotaLimit}`,
                  label: 'Usados este mes',
                  isAlert: quota.alertLevel !== 'ok',
                  onClick: () => workspace.setActiveTab('conexion'),
                },
              ].map((stat) => (
                <ClickableCard
                  key={stat.key}
                  label={`${stat.label}: ${stat.value}`}
                  variant="transparent"
                  padding={2}
                  onClick={stat.onClick}
                >
                  <HStack gap={1.5} align="center" wrap="wrap">
                    <Text
                      size="lg"
                      weight="bold"
                      color={stat.isAlert ? 'accent' : 'primary'}
                      hasTabularNumbers
                    >
                      {stat.value}
                    </Text>
                    <Text type="supporting" color="secondary">
                      {stat.label}
                    </Text>
                  </HStack>
                </ClickableCard>
              ))}
              </Grid>
            </VStack>
          </>
        ) : null}

        {workspace.banner ? (
          <Banner
            status={workspace.banner.status}
            role={workspace.banner.status === 'error' ? 'alert' : 'status'}
            title={workspace.banner.title}
            description={workspace.banner.description}
            endContent={
              workspace.banner.fallbackWaMeUrl ? (
                <Button
                  label="Abrir en WhatsApp"
                  variant="secondary"
                  size="sm"
                  icon={<ExternalLink size={14} aria-hidden="true" />}
                  href={workspace.banner.fallbackWaMeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                />
              ) : undefined
            }
            isDismissable
            onDismiss={workspace.dismissBanner}
          />
        ) : null}

        {!isMobileChatFocused ? (
          <TabList
            value={workspace.activeTab}
            onChange={handleTabChange}
            hasDivider
          >
            <Tab value="mensajes" label="Mensajes" />
            <Tab value="recordatorios" label="Recordatorios" />
            <Tab value="conexion" label="Conexión" />
          </TabList>
        ) : null}

        {workspace.activeTab === 'mensajes' ? (
          <WhatsAppInboxTab
            threads={workspace.threads}
            summary={summary}
            selectedThreadId={workspace.selectedThreadId}
            threadDetail={workspace.threadDetail}
            contextBookingId={workspace.contextBookingId}
            overviewBookings={data.bookings}
            filter={workspace.filter}
            searchQuery={workspace.searchQuery}
            isLoadingThreads={workspace.isLoadingThreads}
            isLoadingDetail={workspace.isLoadingDetail}
            threadsError={workspace.threadsError}
            detailError={workspace.detailError}
            isSending={workspace.isSending}
            retryingMessageId={workspace.retryingMessageId}
            quotaPercent={quota.percentUsed}
            quotaReached={quota.alertLevel === 'limit_100'}
            studioName={settings.name}
            studioAddress={settings.address ?? undefined}
            timezone={timezone}
            currency={settings.currency}
            appUrl={data.integration.appUrl}
            serverNowIso={
              workspace.threadsData?.serverNowIso ??
              workspace.threadDetail?.serverNowIso ??
              data.serverNowIso
            }
            clients={clientOptions}
            newChatOpen={isNewChatOpen}
            initialNewChatPhone={workspace.newChatPrefill?.phoneE164 ?? null}
            initialNewChatName={workspace.newChatPrefill?.clientName ?? null}
            onNewChatOpenChange={handleNewChatOpenChange}
            timelineContainerRef={timelineRef}
            onFilterChange={workspace.setFilter}
            onSearchChange={workspace.setSearchQuery}
            onSelectThread={workspace.setSelectedThreadId}
            onSendMessage={handleSendMessage}
            onRetryMessage={workspace.retryMessage}
            onStartNewChat={handleStartNewChat}
            onRefresh={workspace.refreshThreads}
          />
        ) : workspace.activeTab === 'recordatorios' ? (
          <WhatsAppRemindersTab
            data={workspace.remindersData}
            isLoading={workspace.isLoadingReminders}
            errorMessage={workspace.remindersError}
            isSubmitting={workspace.isSubmittingReminder}
            role={role}
            studioName={settings.name}
            timezone={timezone}
            initialFilter={workspace.initialReminderFilter}
            onRunAction={workspace.runReminderAction}
            onOpenChat={handleOpenChatFromTab}
            onRefresh={workspace.refreshReminders}
          />
        ) : (
          <WhatsAppConnectionTab
            data={workspace.settingsData}
            isLoading={workspace.isLoadingSettings}
            errorMessage={workspace.settingsError}
            isSubmitting={workspace.isSubmittingSettings}
            isCheckingLive={workspace.isCheckingLive}
            isSimulating={workspace.isSimulating}
            simulationResult={workspace.simulationResult}
            role={role}
            onRefresh={workspace.refreshSettings}
            onRefreshLive={() => void workspace.refreshLiveMeta()}
            onRunSettingsAction={workspace.runSettingsAction}
            onRunSimulation={workspace.runSimulation}
            onOpenChat={handleOpenChatFromTab}
          />
        )}
      </VStack>
    </AdminAccessGuard>
  );
}
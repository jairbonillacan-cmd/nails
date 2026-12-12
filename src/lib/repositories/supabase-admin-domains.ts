import type {
  SupabaseClient,
} from '@supabase/supabase-js';
import {
  isActiveBookingStatus,
} from '../booking/state-machine';
import {
  type Clock,
} from '../clock';
import {
  createDefaultWhatsAppTemplates,
} from '../demo-seed';
import {
  getConfiguredWhatsAppMonthlyQuota,
  getWhatsAppTemplateNameOverrides,
} from '../env';
import {
  getWhatsAppMonthKey,
} from '../integrations/whatsapp-templates';
import {
  phonesMatchE164,
} from '../format';
import {
  clientIdsWhoDeclinedMarketing,
} from '../marketing-consent';
import {
  logError,
} from '../logger';
import {
  shiftMetricDateKey,
} from '../metrics';
import {
  computeWhatsAppServiceWindow,
  inferReminderTriggerKey,
} from '../notifications/whatsapp-inbox';
import type {
  WhatsAppReminderItemDTO,
} from '../contracts/whatsapp';
import type {
  AdminRole,
  BookingReview,
  BookingWithRelations,
  CashRegisterEntry,
  ClientProfile,
  SalonSettings,
  ScheduledNotification,
  Service,
  StaffMember,
  WhatsAppMonthlyUsageSummary,
  WhatsAppTemplateConfig,
  WhatsAppTemplateTriggerKey,
} from '../types';
import type {
  Database,
} from './database.types';
import {
  PolicyError,
  type AdminBrandDomainData,
  type AdminCashDomainData,
  type AdminIntegrationsDomainData,
  type AdminInventoryDomainData,
  type AdminLoyaltyDomainData,
  type AdminOverviewData,
  type AdminOverviewDataParams,
  type AdminSettingsDomainData,
  type CampaignAudienceData,
  type ExecutiveReportData,
  type WhatsAppRemindersSnapshotData,
} from './port';
import {
  countOutboxEventsByStatus,
} from './supabase-outbox';
import {
  isRecord,
  indexBookingAddonsByBookingId,
  mapSettingsRow,
  mapStaffRow,
  mapAdminUserRow,
  mapCategoryRow,
  mapServiceRow,
  mapAddonRow,
  mapScheduleRow,
  mapDateOverrideRow,
  mapCalendarConnectionRow,
  mapClientRow,
  mapBookingRow,
  mapWorkflowRow,
  mapNotificationRow,
  mapGalleryRow,
  mapCouponRow,
  mapWaitlistRow,
  mapReviewRow,
  mapInventoryItemRow,
  mapInventoryMovementRow,
  mapCashEntryRow,
  mapPaymentSplitRow,
  mapRecurringBlockRow,
  mapLoyaltyProgramRow,
  mapLoyaltyStampRow,
  mapAuditLogRow,
  mapWhatsAppTemplateRow,
  isTypedRow,
  asBundleRows,
  type Tables,
  normalizeRpcUuid,
} from './supabase-mappers';
import {
  type ExecutiveReportBookingRow,
  assembleExecutiveReportData,
  buildFallbackServiceForBooking,
  buildFallbackStaffForBooking,
  buildFallbackClientForBooking,
} from './supabase-assemblers';
import {
  buildWhatsAppUsageSummary,
} from './supabase-whatsapp-messaging';

export function createSupabaseAdminDomainMethods(
  getClient: () => SupabaseClient<Database>,
  clock: Clock,
  deps: { usePublicRpcBundles: boolean },
) {
  const { usePublicRpcBundles } = deps;
  return {
    async getAdminOverviewData(
      params: AdminOverviewDataParams,
    ): Promise<AdminOverviewData> {
      const supabase = getClient();
      const isSpecialist = params.role === 'specialist';
      const isOwner = params.role === 'owner';
      const ownStaffId = isSpecialist ? params.staffMemberId : null;
      const isLite = params.scope === 'lite';

      const buildUsage = (
        settings: SalonSettings,
        monthKey: string,
        row: Tables['whatsapp_monthly_usage']['Row'] | null | undefined,
      ): WhatsAppMonthlyUsageSummary => {
        const envQuota = getConfiguredWhatsAppMonthlyQuota();
        const dbQuota =
          typeof settings.whatsappMonthlyQuota === 'number' &&
          settings.whatsappMonthlyQuota >= 1
            ? Math.floor(settings.whatsappMonthlyQuota)
            : 500;
        const quotaLimit = envQuota !== undefined && envQuota >= 1 ? envQuota : dbQuota;
        return buildWhatsAppUsageSummary({
          monthKey,
          sentCount: row?.sent_count ?? 0,
          quotaLimit: row?.quota_limit ?? quotaLimit,
          warned80At: row?.warned_80_at ?? null,
          warned100At: row?.warned_100_at ?? null,
        });
      };

      const hydrateOverviewBookings = (paramsHydrate: {
        bookingRows: Tables['bookings']['Row'][];
        bookingAddonRows: Tables['booking_addons']['Row'][];
        services: Service[];
        staff: StaffMember[];
        clients: ClientProfile[];
        reviews: BookingReview[];
        defaultCommissionPercent: number;
      }): BookingWithRelations[] => {
        const servicesById = new Map(paramsHydrate.services.map((s) => [s.id, s]));
        const staffById = new Map(paramsHydrate.staff.map((s) => [s.id, s]));
        const clientsById = new Map(paramsHydrate.clients.map((c) => [c.id, c]));
        const reviewByBookingId = new Map(
          paramsHydrate.reviews.map((r) => [r.bookingId, r]),
        );
        const addonsByBookingId = indexBookingAddonsByBookingId(
          paramsHydrate.bookingAddonRows,
        );

        return paramsHydrate.bookingRows
          .map((row) => {
            const mapped = mapBookingRow(row, addonsByBookingId);
            const service =
              servicesById.get(mapped.serviceId) ?? buildFallbackServiceForBooking(mapped);
            const staffMember =
              staffById.get(mapped.staffId) ??
              buildFallbackStaffForBooking(mapped, paramsHydrate.defaultCommissionPercent);
            const client =
              clientsById.get(mapped.clientId) ?? buildFallbackClientForBooking(mapped);
            const review = reviewByBookingId.get(mapped.id) ?? null;
            return { ...mapped, service, staff: staffMember, client, review };
          })
          .toSorted(
            (a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime(),
          );
      };

      if (isSpecialist && !ownStaffId) {
        const initialLiteMonthKey =
          params.whatsappMonthKey?.trim() ||
          getWhatsAppMonthKey(new Date(params.nowMs), 'America/Mexico_City');
        const [
          settingsRes,
          categoriesRes,
          servicesRes,
          addonsRes,
          galleryRes,
          loyaltyProgramsRes,
          usageRes,
        ] = await Promise.all([
          supabase.from('salon_settings').select('*').eq('id', 'default').maybeSingle(),
          supabase.from('service_categories').select('*'),
          supabase.from('services').select('*'),
          supabase.from('service_addons').select('*'),
          isLite
            ? Promise.resolve({ data: [] as Tables['gallery_items']['Row'][] })
            : supabase.from('gallery_items').select('*'),
          supabase.from('loyalty_programs').select('*'),
          supabase
            .from('whatsapp_monthly_usage')
            .select('*')
            .eq('month_key', initialLiteMonthKey)
            .maybeSingle(),
        ]);

        if (!settingsRes.data) {
          throw new PolicyError('SETTINGS_NOT_FOUND', 'Configuración del salón no encontrada.');
        }

        const settings = mapSettingsRow(settingsRes.data);
        const tz = settings.timezone || 'America/Mexico_City';
        const monthKey =
          params.whatsappMonthKey?.trim() ||
          getWhatsAppMonthKey(new Date(params.nowMs), tz);
        const effectiveLiteUsage =
          monthKey === initialLiteMonthKey
            ? usageRes.data
            : (
                await supabase
                  .from('whatsapp_monthly_usage')
                  .select('*')
                  .eq('month_key', monthKey)
                  .maybeSingle()
              ).data;

        return {
          settings,
          bookings: [],
          services: (servicesRes.data ?? []).map(mapServiceRow),
          categories: (categoriesRes.data ?? []).map(mapCategoryRow),
          addons: (addonsRes.data ?? []).map(mapAddonRow),
          staff: [],
          adminUsers: [],
          schedules: [],
          dateOverrides: [],
          calendarConnections: [],
          clients: [],
          workflows: [],
          notifications: [],
          gallery: (galleryRes.data ?? []).map(mapGalleryRow),
          coupons: [],
          waitlist: [],
          reviews: [],
          inventory: [],
          inventoryMovements: [],
          cashEntries: [],
          paymentSplits: [],
          recurringBlocks: [],
          loyaltyPrograms: (loyaltyProgramsRes.data ?? []).map(mapLoyaltyProgramRow),
          loyaltyStamps: [],
          recentAuditLogs: [],
          whatsappUsage: buildUsage(settings, monthKey, effectiveLiteUsage),
          whatsappTemplates: [],
        };
      }

      const initialMonthKey =
        params.whatsappMonthKey?.trim() ||
        getWhatsAppMonthKey(new Date(params.nowMs), 'America/Mexico_City');
      const bookingsSinceIso = new Date(params.nowMs - 180 * 86_400_000).toISOString();
      const cashSinceIso = new Date(params.nowMs - 120 * 86_400_000).toISOString();

      try {
        const rpcRes = await supabase.rpc('get_admin_overview_bundle', {
          p_role: params.role,
          p_staff_id: ownStaffId ?? null,
          p_bookings_since: bookingsSinceIso,
          p_cash_since: cashSinceIso,
          p_month_key: initialMonthKey,
        });
        const rpcData = rpcRes.data;
        const rawSettings = isRecord(rpcData) ? rpcData.settings : undefined;
        if (
          !rpcRes.error &&
          isRecord(rpcData) &&
          isTypedRow<Tables['salon_settings']['Row']>(rawSettings)
        ) {
          const bundle = rpcData;
          const settings = mapSettingsRow(rawSettings);
          const monthKey =
            params.whatsappMonthKey?.trim() ||
            getWhatsAppMonthKey(
              new Date(params.nowMs),
              settings.timezone || 'America/Mexico_City',
            );
          const staffLinks = asBundleRows<Tables['staff_services']['Row']>(
            bundle.staff_services,
          );
          const staff = asBundleRows<Tables['staff_members']['Row']>(bundle.staff).map(
            (row) => mapStaffRow(row, staffLinks),
          );
          const services = asBundleRows<Tables['services']['Row']>(bundle.services).map(
            mapServiceRow,
          );
          const clients = asBundleRows<Tables['clients']['Row']>(bundle.clients).map(
            mapClientRow,
          );
          const reviews = asBundleRows<Tables['booking_reviews']['Row']>(
            bundle.reviews,
          ).map(mapReviewRow);
          const bookings = hydrateOverviewBookings({
            bookingRows: asBundleRows<Tables['bookings']['Row']>(bundle.bookings),
            bookingAddonRows: asBundleRows<Tables['booking_addons']['Row']>(
              bundle.booking_addons,
            ),
            services,
            staff,
            clients,
            reviews,
            defaultCommissionPercent: settings.defaultCommissionPercent,
          });
          const scheduleRules = asBundleRows<Tables['availability_rules']['Row']>(
            bundle.rules,
          );
          const allNotifications = asBundleRows<
            Tables['scheduled_notifications']['Row']
          >(bundle.notifications).map(mapNotificationRow);

          let unreadCount = 0;
          let failedCount = 0;
          let windowOpenCount = 0;
          let totalThreads = 0;
          for (const t of asBundleRows<{
            unread_count?: number;
            has_failed_messages?: boolean;
            last_inbound_at?: string | null;
          }>(bundle.whatsapp_threads)) {
            totalThreads += 1;
            unreadCount += Number(t.unread_count ?? 0);
            if (t.has_failed_messages) failedCount += 1;
            if (computeWhatsAppServiceWindow(t.last_inbound_at ?? null, params.nowMs).isOpen) {
              windowOpenCount += 1;
            }
          }
          let failedRemindersCount = 0;
          let pendingRemindersCount = 0;
          for (const n of allNotifications) {
            if (n.status === 'failed') failedRemindersCount += 1;
            if (n.status === 'pending') pendingRemindersCount += 1;
          }

          const mappedTemplates = asBundleRows<Tables['whatsapp_templates']['Row']>(
            bundle.whatsapp_templates,
          )
            .map(mapWhatsAppTemplateRow)
            .filter((tpl): tpl is WhatsAppTemplateConfig => tpl !== null);
          const defaultTemplates = createDefaultWhatsAppTemplates(
            clock.now().toISOString(),
          );
          const tplByTrigger = new Map<
            WhatsAppTemplateTriggerKey,
            WhatsAppTemplateConfig
          >();
          for (const tpl of defaultTemplates) tplByTrigger.set(tpl.triggerKey, tpl);
          for (const tpl of mappedTemplates) tplByTrigger.set(tpl.triggerKey, tpl);
          const tplOverrides = getWhatsAppTemplateNameOverrides();
          const whatsappTemplates = Array.from(tplByTrigger.values()).map((tpl) => ({
            ...tpl,
            templateName: tplOverrides[tpl.triggerKey] ?? tpl.templateName,
          }));
          const usageRow =
            monthKey === initialMonthKey
              ? isTypedRow<Tables['whatsapp_monthly_usage']['Row']>(bundle.whatsapp_usage)
                ? bundle.whatsapp_usage
                : null
              : (
                  await supabase
                    .from('whatsapp_monthly_usage')
                    .select('*')
                    .eq('month_key', monthKey)
                    .maybeSingle()
                ).data;

          return {
            settings,
            bookings,
            services,
            categories: asBundleRows<Tables['service_categories']['Row']>(
              bundle.categories,
            ).map(mapCategoryRow),
            addons: asBundleRows<Tables['service_addons']['Row']>(bundle.addons).map(
              mapAddonRow,
            ),
            staff,
            adminUsers: isSpecialist
              ? []
              : asBundleRows<Tables['admin_users']['Row']>(bundle.admin_users).map(
                  mapAdminUserRow,
                ),
            schedules: asBundleRows<Tables['availability_schedules']['Row']>(
              bundle.schedules,
            ).map((row) => mapScheduleRow(row, scheduleRules)),
            dateOverrides: asBundleRows<Tables['date_overrides']['Row']>(
              bundle.date_overrides,
            ).map(mapDateOverrideRow),
            calendarConnections: asBundleRows<Tables['calendar_connections']['Row']>(
              bundle.calendar_connections,
            ).map(mapCalendarConnectionRow),
            clients,
            workflows: isSpecialist
              ? []
              : asBundleRows<Tables['notification_workflows']['Row']>(
                  bundle.workflows,
                ).map(mapWorkflowRow),
            notifications: allNotifications.slice(0, 30),
            gallery: asBundleRows<Tables['gallery_items']['Row']>(bundle.gallery).map(
              mapGalleryRow,
            ),
            coupons: isSpecialist
              ? []
              : asBundleRows<Tables['coupons']['Row']>(bundle.coupons).map(
                  mapCouponRow,
                ),
            waitlist: isSpecialist
              ? []
              : asBundleRows<Tables['waitlist_entries']['Row']>(bundle.waitlist).map(
                  mapWaitlistRow,
                ),
            reviews,
            inventory: isSpecialist
              ? []
              : asBundleRows<Tables['inventory_items']['Row']>(bundle.inventory).map(
                  mapInventoryItemRow,
                ),
            inventoryMovements: isSpecialist
              ? []
              : asBundleRows<Tables['inventory_movements']['Row']>(
                  bundle.inventory_movements,
                )
                  .map(mapInventoryMovementRow)
                  .slice(0, 30),
            cashEntries: asBundleRows<Tables['cash_register_entries']['Row']>(
              bundle.cash_entries,
            ).map(mapCashEntryRow),
            paymentSplits: asBundleRows<Tables['payment_splits']['Row']>(
              bundle.payment_splits,
            ).map(mapPaymentSplitRow),
            recurringBlocks: asBundleRows<Tables['recurring_blocks']['Row']>(
              bundle.recurring_blocks,
            ).map(mapRecurringBlockRow),
            loyaltyPrograms: asBundleRows<Tables['loyalty_programs']['Row']>(
              bundle.loyalty_programs,
            ).map(mapLoyaltyProgramRow),
            loyaltyStamps: asBundleRows<Tables['loyalty_stamps']['Row']>(
              bundle.loyalty_stamps,
            ).map(mapLoyaltyStampRow),
            recentAuditLogs: isOwner
              ? asBundleRows<Tables['audit_logs']['Row']>(bundle.audit_logs)
                  .map(mapAuditLogRow)
                  .slice(0, 40)
              : [],
            whatsappUsage: buildUsage(settings, monthKey, usageRow),
            whatsappTemplates: isSpecialist ? [] : whatsappTemplates,
            ...(isSpecialist
              ? {}
              : {
                  whatsappInboxSummary: {
                    unreadCount,
                    failedCount,
                    failedRemindersCount,
                    pendingRemindersCount,
                    windowOpenCount,
                    totalThreads,
                  },
                }),
          };
        }
      } catch {
        logError('admin_overview_rpc_fallback');
      }

      if (isSpecialist && ownStaffId) {
        const [
          settingsRes,
          staffRes,
          staffServicesRes,
          categoriesRes,
          servicesRes,
          addonsRes,
          galleryRes,
          schedulesRes,
          overridesRes,
          recurringBlocksRes,
          calendarsRes,
          bookingsRes,
          cashRes,
          loyaltyProgramsRes,
        ] = await Promise.all([
          supabase.from('salon_settings').select('*').eq('id', 'default').maybeSingle(),
          supabase.from('staff_members').select('*').eq('id', ownStaffId),
          supabase.from('staff_services').select('*').eq('staff_id', ownStaffId),
          supabase.from('service_categories').select('*'),
          supabase.from('services').select('*'),
          supabase.from('service_addons').select('*'),
          isLite
            ? Promise.resolve({ data: [] as Tables['gallery_items']['Row'][] })
            : supabase.from('gallery_items').select('*'),
          supabase.from('availability_schedules').select('*').eq('staff_id', ownStaffId),
          supabase.from('date_overrides').select('*').eq('staff_id', ownStaffId),
          supabase.from('recurring_blocks').select('*').eq('staff_id', ownStaffId),
          supabase.from('calendar_connections').select('*').eq('staff_id', ownStaffId),
          supabase.from('bookings').select('*').eq('staff_id', ownStaffId),
          supabase.from('cash_register_entries').select('*').eq('staff_id', ownStaffId),
          supabase.from('loyalty_programs').select('*'),
        ]);

        if (!settingsRes.data) {
          throw new PolicyError('SETTINGS_NOT_FOUND', 'Configuración del salón no encontrada.');
        }

        const settings = mapSettingsRow(settingsRes.data);
        const tz = settings.timezone || 'America/Mexico_City';
        const monthKey =
          params.whatsappMonthKey?.trim() ||
          getWhatsAppMonthKey(new Date(params.nowMs), tz);

        const scopedBookingRows = (bookingsRes.data ?? []).filter(
          (row) => row.staff_id === ownStaffId,
        );
        const scopedScheduleRows = (schedulesRes.data ?? []).filter(
          (row) => row.staff_id === ownStaffId,
        );
        const scheduleIds = scopedScheduleRows.map((row) => row.id);
        const bookingIds = scopedBookingRows.map((row) => row.id);
        const bookingIdSet = new Set(bookingIds);
        const clientIds = Array.from(new Set(scopedBookingRows.map((row) => row.client_id)));
        const clientIdSet = new Set(clientIds);
        const loyaltyPrograms = (loyaltyProgramsRes.data ?? []).map(mapLoyaltyProgramRow);

        const [
          usageRes,
          rulesRes,
          bookingAddonsRes,
          clientsRes,
          paymentSplitsRes,
          bookingCashRes,
          reviewsRes,
          loyaltyStampsRes,
          notificationsRes,
        ] = await Promise.all([
          supabase
            .from('whatsapp_monthly_usage')
            .select('*')
            .eq('month_key', monthKey)
            .maybeSingle(),
          scheduleIds.length > 0
            ? supabase
                .from('availability_rules')
                .select('*')
                .in('schedule_id', scheduleIds)
            : Promise.resolve({ data: [] as Tables['availability_rules']['Row'][] }),
          bookingIds.length > 0
            ? supabase.from('booking_addons').select('*').in('booking_id', bookingIds)
            : Promise.resolve({ data: [] as Tables['booking_addons']['Row'][] }),
          clientIds.length > 0
            ? supabase.from('clients').select('*').in('id', clientIds)
            : Promise.resolve({ data: [] as Tables['clients']['Row'][] }),
          bookingIds.length > 0
            ? supabase.from('payment_splits').select('*').in('booking_id', bookingIds)
            : Promise.resolve({ data: [] as Tables['payment_splits']['Row'][] }),
          bookingIds.length > 0
            ? supabase.from('cash_register_entries').select('*').in('booking_id', bookingIds)
            : Promise.resolve({ data: [] as Tables['cash_register_entries']['Row'][] }),
          bookingIds.length > 0
            ? supabase.from('booking_reviews').select('*').in('booking_id', bookingIds)
            : Promise.resolve({ data: [] as Tables['booking_reviews']['Row'][] }),
          loyaltyPrograms.length > 0 && clientIds.length > 0
            ? supabase.from('loyalty_stamps').select('*').in('client_id', clientIds)
            : Promise.resolve({ data: [] as Tables['loyalty_stamps']['Row'][] }),
          !isLite && bookingIds.length > 0
            ? supabase
                .from('scheduled_notifications')
                .select('*')
                .in('booking_id', bookingIds)
                .order('created_at', { ascending: false })
                .limit(30)
            : Promise.resolve({
                data: [] as Tables['scheduled_notifications']['Row'][],
              }),
        ]);

        const cashById = new Map<string, CashRegisterEntry>();
        for (const row of cashRes.data ?? []) {
          if (row.staff_id === ownStaffId) {
            cashById.set(row.id, mapCashEntryRow(row));
          }
        }
        for (const row of bookingCashRes.data ?? []) {
          if (row.booking_id && bookingIdSet.has(row.booking_id) && !cashById.has(row.id)) {
            cashById.set(row.id, mapCashEntryRow(row));
          }
        }

        const staffLinks = staffServicesRes.data ?? [];
        const staff = (staffRes.data ?? [])
          .filter((row) => row.id === ownStaffId)
          .map((row) => mapStaffRow(row, staffLinks));
        const services = (servicesRes.data ?? []).map(mapServiceRow);
        const clients = (clientsRes.data ?? [])
          .filter((row) => clientIdSet.has(row.id))
          .map(mapClientRow);
        const reviews = (reviewsRes.data ?? [])
          .map(mapReviewRow)
          .filter(
            (r) =>
              r.staffId === ownStaffId ||
              (r.staffId === null && bookingIdSet.has(r.bookingId)),
          );
        const bookings = hydrateOverviewBookings({
          bookingRows: scopedBookingRows,
          bookingAddonRows: bookingAddonsRes.data ?? [],
          services,
          staff,
          clients,
          reviews,
          defaultCommissionPercent: settings.defaultCommissionPercent,
        });

        return {
          settings,
          bookings,
          services,
          categories: (categoriesRes.data ?? []).map(mapCategoryRow),
          addons: (addonsRes.data ?? []).map(mapAddonRow),
          staff,
          adminUsers: [],
          schedules: scopedScheduleRows.map((row) =>
            mapScheduleRow(row, rulesRes.data ?? []),
          ),
          dateOverrides: (overridesRes.data ?? [])
            .filter((row) => row.staff_id === ownStaffId)
            .map(mapDateOverrideRow),
          calendarConnections: (calendarsRes.data ?? [])
            .filter((row) => row.staff_id === ownStaffId)
            .map(mapCalendarConnectionRow),
          clients,
          workflows: [],
          notifications: (notificationsRes.data ?? [])
            .map(mapNotificationRow)
            .filter((n) => n.bookingId !== null && bookingIdSet.has(n.bookingId))
            .slice(0, 30),
          gallery: (galleryRes.data ?? []).map(mapGalleryRow),
          coupons: [],
          waitlist: [],
          reviews,
          inventory: [],
          inventoryMovements: [],
          cashEntries: Array.from(cashById.values()),
          paymentSplits: (paymentSplitsRes.data ?? [])
            .map(mapPaymentSplitRow)
            .filter((s) => bookingIdSet.has(s.bookingId)),
          recurringBlocks: (recurringBlocksRes.data ?? [])
            .filter((row) => row.staff_id === ownStaffId)
            .map(mapRecurringBlockRow),
          loyaltyPrograms,
          loyaltyStamps: (loyaltyStampsRes.data ?? [])
            .map(mapLoyaltyStampRow)
            .filter((st) => clientIdSet.has(st.clientId)),
          recentAuditLogs: [],
          whatsappUsage: buildUsage(settings, monthKey, usageRes.data),
          whatsappTemplates: [],
        };
      }

      const [
        settingsRes,
        staffRes,
        staffServicesRes,
        categoriesRes,
        servicesRes,
        addonsRes,
        galleryRes,
        schedulesRes,
        rulesRes,
        overridesRes,
        recurringBlocksRes,
        calendarsRes,
        bookingsRes,
        clientsRes,
        loyaltyProgramsRes,
        inventoryRes,
      ] = await Promise.all([
        supabase.from('salon_settings').select('*').eq('id', 'default').maybeSingle(),
        supabase.from('staff_members').select('*'),
        supabase.from('staff_services').select('*'),
        supabase.from('service_categories').select('*'),
        supabase.from('services').select('*'),
        supabase.from('service_addons').select('*'),
        isLite
          ? Promise.resolve({ data: [] as Tables['gallery_items']['Row'][] })
          : supabase.from('gallery_items').select('*'),
        supabase.from('availability_schedules').select('*'),
        supabase.from('availability_rules').select('*'),
        supabase.from('date_overrides').select('*'),
        supabase.from('recurring_blocks').select('*'),
        supabase.from('calendar_connections').select('*'),
        supabase.from('bookings').select('*'),
        supabase.from('clients').select('*'),
        supabase.from('loyalty_programs').select('*'),
        supabase.from('inventory_items').select('*'),
      ]);

      if (!settingsRes.data) {
        throw new PolicyError('SETTINGS_NOT_FOUND', 'Configuración del salón no encontrada.');
      }

      const settings = mapSettingsRow(settingsRes.data);
      const tz = settings.timezone || 'America/Mexico_City';
      const monthKey =
        params.whatsappMonthKey?.trim() ||
        getWhatsAppMonthKey(new Date(params.nowMs), tz);

      const bookingRows = bookingsRes.data ?? [];
      const loyaltyPrograms = (loyaltyProgramsRes.data ?? []).map(mapLoyaltyProgramRow);
      const inventoryRows = inventoryRes.data ?? [];

      const [
        cashRes,
        paymentSplitsRes,
        reviewsRes,
        notificationsRes,
        waitlistRes,
        couponsRes,
        workflowsRes,
        adminUsersRes,
        usageRes,
        templatesRes,
        threadsRes,
        auditLogsRes,
        bookingAddonsRes,
        loyaltyStampsRes,
        movementsRes,
      ] = await Promise.all([
        supabase.from('cash_register_entries').select('*'),
        supabase.from('payment_splits').select('*'),
        supabase.from('booking_reviews').select('*'),
        supabase
          .from('scheduled_notifications')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(60),
        supabase.from('waitlist_entries').select('*'),
        isLite
          ? Promise.resolve({ data: [] as Tables['coupons']['Row'][] })
          : supabase.from('coupons').select('*'),
        isLite
          ? Promise.resolve({ data: [] as Tables['notification_workflows']['Row'][] })
          : supabase.from('notification_workflows').select('*'),
        supabase.from('admin_users').select('*'),
        supabase
          .from('whatsapp_monthly_usage')
          .select('*')
          .eq('month_key', monthKey)
          .maybeSingle(),
        supabase.from('whatsapp_templates').select('*'),
        supabase
          .from('whatsapp_threads')
          .select(
            'id, client_id, phone_e164, unread_count, has_failed_messages, last_inbound_at, assigned_staff_id',
          )
          .eq('is_archived', false),
        !isLite && isOwner
          ? supabase
              .from('audit_logs')
              .select('*')
              .order('created_at', { ascending: false })
              .limit(40)
          : Promise.resolve({ data: [] as Tables['audit_logs']['Row'][] }),
        bookingRows.length > 0
          ? supabase.from('booking_addons').select('*')
          : Promise.resolve({ data: [] as Tables['booking_addons']['Row'][] }),
        loyaltyPrograms.length > 0
          ? supabase.from('loyalty_stamps').select('*')
          : Promise.resolve({ data: [] as Tables['loyalty_stamps']['Row'][] }),
        !isLite && inventoryRows.length > 0
          ? supabase
              .from('inventory_movements')
              .select('*')
              .order('created_at', { ascending: false })
              .limit(30)
          : Promise.resolve({ data: [] as Tables['inventory_movements']['Row'][] }),
      ]);

      const staffLinks = staffServicesRes.data ?? [];
      const staff = (staffRes.data ?? []).map((row) => mapStaffRow(row, staffLinks));
      const services = (servicesRes.data ?? []).map(mapServiceRow);
      const clients = (clientsRes.data ?? []).map(mapClientRow);
      const reviews = (reviewsRes.data ?? []).map(mapReviewRow);
      const bookings = hydrateOverviewBookings({
        bookingRows,
        bookingAddonRows: bookingAddonsRes.data ?? [],
        services,
        staff,
        clients,
        reviews,
        defaultCommissionPercent: settings.defaultCommissionPercent,
      });

      const allNotifications = (notificationsRes.data ?? []).map(mapNotificationRow);

      let unreadCount = 0;
      let failedCount = 0;
      let windowOpenCount = 0;
      let totalThreads = 0;
      for (const t of threadsRes.data ?? []) {
        totalThreads += 1;
        unreadCount += t.unread_count;
        if (t.has_failed_messages) failedCount += 1;
        if (computeWhatsAppServiceWindow(t.last_inbound_at, params.nowMs).isOpen) {
          windowOpenCount += 1;
        }
      }
      let failedRemindersCount = 0;
      let pendingRemindersCount = 0;
      for (const n of allNotifications) {
        if (n.status === 'failed') failedRemindersCount += 1;
        if (n.status === 'pending') pendingRemindersCount += 1;
      }

      const mappedTemplates = (templatesRes.data ?? [])
        .map(mapWhatsAppTemplateRow)
        .filter((tpl): tpl is WhatsAppTemplateConfig => tpl !== null);
      const defaultTemplates = createDefaultWhatsAppTemplates(clock.now().toISOString());
      const tplByTrigger = new Map<WhatsAppTemplateTriggerKey, WhatsAppTemplateConfig>();
      for (const tpl of defaultTemplates) tplByTrigger.set(tpl.triggerKey, tpl);
      for (const tpl of mappedTemplates) tplByTrigger.set(tpl.triggerKey, tpl);
      const tplOverrides = getWhatsAppTemplateNameOverrides();
      const whatsappTemplates = Array.from(tplByTrigger.values()).map((tpl) => ({
        ...tpl,
        templateName: tplOverrides[tpl.triggerKey] ?? tpl.templateName,
      }));

      return {
        settings,
        bookings,
        services,
        categories: (categoriesRes.data ?? []).map(mapCategoryRow),
        addons: (addonsRes.data ?? []).map(mapAddonRow),
        staff,
        adminUsers: (adminUsersRes.data ?? []).map(mapAdminUserRow),
        schedules: (schedulesRes.data ?? []).map((row) =>
          mapScheduleRow(row, rulesRes.data ?? []),
        ),
        dateOverrides: (overridesRes.data ?? []).map(mapDateOverrideRow),
        calendarConnections: (calendarsRes.data ?? []).map(mapCalendarConnectionRow),
        clients,
        workflows: (workflowsRes.data ?? []).map(mapWorkflowRow),
        notifications: allNotifications.slice(0, 30),
        gallery: (galleryRes.data ?? []).map(mapGalleryRow),
        coupons: (couponsRes.data ?? []).map(mapCouponRow),
        waitlist: (waitlistRes.data ?? []).map(mapWaitlistRow),
        reviews,
        inventory: inventoryRows.map(mapInventoryItemRow),
        inventoryMovements: (movementsRes.data ?? [])
          .map(mapInventoryMovementRow)
          .slice(0, 30),
        cashEntries: (cashRes.data ?? []).map(mapCashEntryRow),
        paymentSplits: (paymentSplitsRes.data ?? []).map(mapPaymentSplitRow),
        recurringBlocks: (recurringBlocksRes.data ?? []).map(mapRecurringBlockRow),
        loyaltyPrograms,
        loyaltyStamps: (loyaltyStampsRes.data ?? []).map(mapLoyaltyStampRow),
        recentAuditLogs: isOwner
          ? (auditLogsRes.data ?? []).map(mapAuditLogRow).slice(0, 40)
          : [],
        whatsappUsage: buildUsage(settings, monthKey, usageRes.data),
        whatsappTemplates,
        whatsappInboxSummary: {
          unreadCount,
          failedCount,
          failedRemindersCount,
          pendingRemindersCount,
          windowOpenCount,
          totalThreads,
        },
      };
    },

    async getAdminCashDomainData(params: {
      role: AdminRole;
      staffMemberId: string | null;
    }): Promise<AdminCashDomainData> {
      const supabase = getClient();
      const isSpecialist = params.role === 'specialist';
      const ownStaffId = isSpecialist ? params.staffMemberId : null;
      if (isSpecialist && !ownStaffId) {
        return { cashEntries: [], paymentSplits: [] };
      }
      const cashSinceIso = new Date(clock.nowMs() - 180 * 86_400_000).toISOString();
      if (isSpecialist && ownStaffId) {
        const [cashRes, bookingsRes] = await Promise.all([
          supabase
            .from('cash_register_entries')
            .select('*')
            .eq('staff_id', ownStaffId)
            .gte('occurred_at', cashSinceIso)
            .order('occurred_at', { ascending: false }),
          supabase
            .from('bookings')
            .select('id')
            .eq('staff_id', ownStaffId)
            .gte('start_at', cashSinceIso),
        ]);
        const bookingIds = (bookingsRes.data ?? []).map((row) => row.id);
        const [splitsRes, bookingCashRes] =
          bookingIds.length > 0
            ? await Promise.all([
                supabase
                  .from('payment_splits')
                  .select('*')
                  .in('booking_id', bookingIds)
                  .order('created_at', { ascending: false }),
                supabase
                  .from('cash_register_entries')
                  .select('*')
                  .in('booking_id', bookingIds)
                  .gte('occurred_at', cashSinceIso)
                  .order('occurred_at', { ascending: false }),
              ])
            : [
                { data: [] as Tables['payment_splits']['Row'][] },
                { data: [] as Tables['cash_register_entries']['Row'][] },
              ];
        const cashById = new Map<string, CashRegisterEntry>();
        for (const row of cashRes.data ?? []) {
          cashById.set(row.id, mapCashEntryRow(row));
        }
        for (const row of bookingCashRes.data ?? []) {
          if (!cashById.has(row.id)) {
            cashById.set(row.id, mapCashEntryRow(row));
          }
        }
        const mergedCash = Array.from(cashById.values()).toSorted(
          (a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt),
        );
        return {
          cashEntries: mergedCash,
          paymentSplits: (splitsRes.data ?? []).map(mapPaymentSplitRow),
        };
      }
      const [cashRes, splitsRes] = await Promise.all([
        supabase
          .from('cash_register_entries')
          .select('*')
          .gte('occurred_at', cashSinceIso)
          .order('occurred_at', { ascending: false }),
        supabase
          .from('payment_splits')
          .select('*')
          .gte('created_at', cashSinceIso)
          .order('created_at', { ascending: false }),
      ]);
      return {
        cashEntries: (cashRes.data ?? []).map(mapCashEntryRow),
        paymentSplits: (splitsRes.data ?? []).map(mapPaymentSplitRow),
      };
    },

    async getAdminInventoryDomainData(): Promise<AdminInventoryDomainData> {
      const supabase = getClient();
      const [inventoryRes, movementsRes] = await Promise.all([
        supabase.from('inventory_items').select('*'),
        supabase
          .from('inventory_movements')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(50),
      ]);
      return {
        inventory: (inventoryRes.data ?? []).map(mapInventoryItemRow),
        inventoryMovements: (movementsRes.data ?? []).map(mapInventoryMovementRow),
      };
    },

    async getAdminLoyaltyDomainData(): Promise<AdminLoyaltyDomainData> {
      const supabase = getClient();
      const [programsRes, stampsRes, couponsRes] = await Promise.all([
        supabase.from('loyalty_programs').select('*'),
        supabase.from('loyalty_stamps').select('*'),
        supabase.from('coupons').select('*'),
      ]);
      const programs = (programsRes.data ?? []).map(mapLoyaltyProgramRow);
      const activeProgram = programs.find((p) => p.isActive) ?? programs[0] ?? null;
      return {
        loyaltyProgram: activeProgram,
        loyaltyStamps: (stampsRes.data ?? []).map(mapLoyaltyStampRow),
        coupons: (couponsRes.data ?? []).map(mapCouponRow),
      };
    },

    async getAdminBrandDomainData(): Promise<AdminBrandDomainData> {
      const supabase = getClient();
      const galleryRes = await supabase.from('gallery_items').select('*');
      return {
        gallery: (galleryRes.data ?? []).map(mapGalleryRow),
      };
    },

    async getAdminSettingsDomainData(params: {
      role: AdminRole;
    }): Promise<AdminSettingsDomainData> {
      const supabase = getClient();
      const [auditRes, adminUsersRes] = await Promise.all([
        params.role === 'owner'
          ? supabase
              .from('audit_logs')
              .select('*')
              .order('created_at', { ascending: false })
              .limit(40)
          : Promise.resolve({ data: [] as Tables['audit_logs']['Row'][] }),
        params.role === 'specialist'
          ? Promise.resolve({ data: [] as Tables['admin_users']['Row'][] })
          : supabase.from('admin_users').select('*'),
      ]);
      return {
        recentAuditLogs: (auditRes.data ?? []).map(mapAuditLogRow),
        adminUsers: (adminUsersRes.data ?? []).map(mapAdminUserRow),
      };
    },

    async getAdminIntegrationsDomainData(params: {
      role: AdminRole;
      staffMemberId: string | null;
    }): Promise<AdminIntegrationsDomainData> {
      const supabase = getClient();
      const isSpecialist = params.role === 'specialist';
      const ownStaffId = isSpecialist ? params.staffMemberId : null;
      const [workflowsRes, notificationsRes, calendarsRes] = await Promise.all([
        isSpecialist
          ? Promise.resolve({ data: [] as Tables['notification_workflows']['Row'][] })
          : supabase.from('notification_workflows').select('*'),
        isSpecialist
          ? Promise.resolve({ data: [] as Tables['scheduled_notifications']['Row'][] })
          : supabase
              .from('scheduled_notifications')
              .select('*')
              .order('scheduled_for', { ascending: false })
              .limit(30),
        isSpecialist && ownStaffId
          ? supabase.from('calendar_connections').select('*').eq('staff_id', ownStaffId)
          : isSpecialist
            ? Promise.resolve({ data: [] as Tables['calendar_connections']['Row'][] })
            : supabase.from('calendar_connections').select('*'),
      ]);
      return {
        workflows: (workflowsRes.data ?? []).map(mapWorkflowRow),
        notifications: (notificationsRes.data ?? []).map(mapNotificationRow),
        calendarConnections: (calendarsRes.data ?? []).map(mapCalendarConnectionRow),
      };
    },

    async getCampaignAudienceData(): Promise<CampaignAudienceData> {
      const supabase = getClient();
      const [settingsRes, clientsRes, bookingsRes, servicesRes, consentsRes] = await Promise.all([
        supabase.from('salon_settings').select('name, timezone').eq('id', 'default').maybeSingle(),
        supabase.from('clients').select('*'),
        supabase
          .from('bookings')
          .select('id, client_id, service_id, staff_id, start_at, end_at, status'),
        supabase.from('services').select('id, name'),
        supabase.from('consents').select('client_id, accepted_at, marketing_opt_in'),
      ]);

      if (!settingsRes.data) {
        throw new PolicyError('SETTINGS_NOT_FOUND', 'Configuración del salón no encontrada.');
      }

      return {
        settings: {
          name: settingsRes.data.name,
          timezone: settingsRes.data.timezone,
        },
        clients: (clientsRes.data ?? []).map(mapClientRow),
        bookings: (bookingsRes.data ?? []).map((row) => ({
          id: row.id,
          bookingCode: '',
          manageToken: '',
          idempotencyKey: null,
          serviceId: row.service_id,
          extraServiceIds: [],
          staffId: row.staff_id,
          clientId: row.client_id,
          startAt: row.start_at,
          endAt: row.end_at,
          occupiedStartAt: row.start_at,
          occupiedEndAt: row.end_at,
          totalDurationMinutes: 0,
          subtotalCents: 0,
          discountCents: 0,
          totalPriceCents: 0,
          depositAmountCents: 0,
          couponCode: null,
          status: row.status,
          source: 'web',
          clientNotes: '',
          internalNotes: '',
          inspoPhotoUrl: null,
          paymentProofUrl: null,
          googleEventId: null,
          cancellationReason: null,
          rescheduledFromId: null,
          addons: [],
          createdAt: row.start_at,
          updatedAt: row.start_at,
        })),
        services: (servicesRes.data ?? []).map((row) => ({
          id: row.id,
          name: row.name,
        })),
        marketingDeclinedClientIds: [
          ...clientIdsWhoDeclinedMarketing(
            (consentsRes.data ?? []).map((row) => ({
              clientId: row.client_id,
              acceptedAt: row.accepted_at,
              marketingOptIn: row.marketing_opt_in,
            })),
          ),
        ],
      };
    },

    async getWhatsAppRemindersSnapshot(params?: {
      role?: AdminRole;
      staffMemberId?: string | null;
      nowMs?: number;
    }): Promise<WhatsAppRemindersSnapshotData> {
      const supabase = getClient();
      const nowMs = params?.nowMs ?? clock.nowMs();
      const nowIso = new Date(nowMs).toISOString();
      const isSpecialist = params?.role === 'specialist';
      const staffMemberId = params?.staffMemberId ?? null;
      if (isSpecialist && !staffMemberId) {
        return {
          workflows: [],
          queue: [],
          history: [],
          outboxSummary: {
            pendingCount: 0,
            processingCount: 0,
            failedCount: 0,
            processedCount: 0,
          },
          metrics: {
            pendingCount: 0,
            sentCount: 0,
            deliveredCount: 0,
            readCount: 0,
            failedCount: 0,
            canceledCount: 0,
            skippedCascadeCount: 0,
            bookingsWithoutRemindersCount: 0,
          },
        };
      }

      const [workflowsRes, notifsRes, servicesRes, staffRes, outboxSummary] =
        await Promise.all([
          supabase.from('notification_workflows').select('*'),
          supabase
            .from('scheduled_notifications')
            .select('*')
            .order('created_at', { ascending: false })
            .limit(500),
          supabase.from('services').select('id, name'),
          supabase.from('staff_members').select('id, name'),
          countOutboxEventsByStatus(supabase),
        ]);

      const workflows = (workflowsRes.data ?? []).map(mapWorkflowRow);
      const notifications = (notifsRes.data ?? []).map(mapNotificationRow);

      const referencedBookingIds = Array.from(
        new Set(
          notifications
            .map((item) => item.bookingId)
            .filter((id): id is string => Boolean(id)),
        ),
      );
      const referencedClientIds = Array.from(
        new Set(
          notifications
            .map((item) => item.clientId)
            .filter((id): id is string => Boolean(id)),
        ),
      );
      const activeStatusList = 'pending_payment,pending_confirmation,confirmed';
      const bookingFilter =
        referencedBookingIds.length > 0
          ? `id.in.(${referencedBookingIds.join(',')}),and(start_at.gt.${nowIso},status.in.(${activeStatusList}))`
          : `and(start_at.gt.${nowIso},status.in.(${activeStatusList}))`;

      let bookingsQuery = supabase
        .from('bookings')
        .select('id, booking_code, client_id, service_id, staff_id, start_at, end_at, status')
        .or(bookingFilter);
      if (isSpecialist && staffMemberId) {
        bookingsQuery = bookingsQuery.eq('staff_id', staffMemberId);
      }

      const bookingsRes = await bookingsQuery;
      const bookings = (bookingsRes.data ?? []).map((row) => ({
        id: row.id,
        bookingCode: row.booking_code,
        manageToken: '',
        idempotencyKey: null,
        serviceId: row.service_id,
        extraServiceIds: [],
        staffId: row.staff_id,
        clientId: row.client_id,
        startAt: row.start_at,
        endAt: row.end_at,
        occupiedStartAt: row.start_at,
        occupiedEndAt: row.end_at,
        totalDurationMinutes: 0,
        subtotalCents: 0,
        discountCents: 0,
        totalPriceCents: 0,
        depositAmountCents: 0,
        couponCode: null,
        status: row.status,
        source: 'web' as const,
        clientNotes: '',
        internalNotes: '',
        inspoPhotoUrl: null,
        paymentProofUrl: null,
        googleEventId: null,
        cancellationReason: null,
        rescheduledFromId: null,
        addons: [],
        createdAt: row.start_at,
        updatedAt: row.start_at,
      }));

      const allClientIds = Array.from(
        new Set([
          ...referencedClientIds,
          ...bookings.map((b) => b.clientId).filter(Boolean),
        ]),
      );
      const clientsRes =
        allClientIds.length > 0
          ? await supabase
              .from('clients')
              .select('id, full_name, phone_e164')
              .in('id', allClientIds)
          : {
              data: [] as Array<{ id: string; full_name: string; phone_e164: string }>,
            };

      const clients = (clientsRes.data ?? []).map((row) => ({
        id: row.id,
        fullName: row.full_name,
        phoneE164: row.phone_e164,
      }));

      const workflowById = new Map(workflows.map((w) => [w.id, w]));
      const bookingById = new Map(bookings.map((b) => [b.id, b]));
      const clientById = new Map(clients.map((c) => [c.id, c]));
      const serviceNameById = new Map(
        (servicesRes.data ?? []).map((s) => [s.id, s.name]),
      );
      const staffNameById = new Map(
        (staffRes.data ?? []).map((s) => [s.id, s.name]),
      );

      const visible = notifications.filter((item) => {
        if (!isSpecialist) return true;
        if (!staffMemberId) return false;
        if (item.bookingId) {
          return bookingById.get(item.bookingId)?.staffId === staffMemberId;
        }
        if (item.clientId) {
          return bookings.some(
            (b) => b.clientId === item.clientId && b.staffId === staffMemberId,
          );
        }
        return false;
      });

      let pendingCount = 0;
      let sentCount = 0;
      let deliveredCount = 0;
      let readCount = 0;
      let failedCount = 0;
      let canceledCount = 0;
      let skippedCascadeCount = 0;
      const coveredBookingIds = new Set<string>();

      for (const n of visible) {
        if (n.status === 'pending') pendingCount += 1;
        else if (n.status === 'sent') {
          sentCount += 1;
          if (n.deliveryStatus === 'delivered' || n.deliveryStatus === 'read') {
            deliveredCount += 1;
          }
          if (n.deliveryStatus === 'read') {
            readCount += 1;
          }
        } else if (n.status === 'failed') failedCount += 1;
        else if (n.status === 'canceled') {
          canceledCount += 1;
          if (n.errorMessage === 'skipped_cascade') {
            skippedCascadeCount += 1;
          }
        }

        if (n.bookingId && (n.status === 'pending' || n.status === 'sent')) {
          const wf = n.workflowId ? workflowById.get(n.workflowId) : undefined;
          if (
            wf?.triggerEvent === 'before_booking' ||
            n.triggerKey === 'reminder_24h' ||
            n.triggerKey === 'reminder_2h'
          ) {
            coveredBookingIds.add(n.bookingId);
          }
        }
      }

      const bookingsWithoutRemindersCount = bookings.filter(
        (b) =>
          isActiveBookingStatus(b.status) &&
          Date.parse(b.startAt) > nowMs &&
          !coveredBookingIds.has(b.id),
      ).length;

      const toReminderItem = (item: ScheduledNotification): WhatsAppReminderItemDTO => {
        const booking = item.bookingId ? bookingById.get(item.bookingId) : undefined;
        const client =
          (booking ? clientById.get(booking.clientId) : undefined) ??
          (item.clientId ? clientById.get(item.clientId) : undefined) ??
          clients.find((c) => phonesMatchE164(c.phoneE164, item.recipient));
        const workflow = item.workflowId ? workflowById.get(item.workflowId) : undefined;
        const deliveryStatus =
          item.deliveryStatus ??
          (item.status === 'sent'
            ? 'sent'
            : item.status === 'failed'
              ? 'failed'
              : item.status === 'pending'
                ? 'queued'
                : null);

        return {
          id: item.id,
          bookingId: item.bookingId,
          bookingCode: booking?.bookingCode ?? null,
          clientId: client?.id ?? item.clientId ?? null,
          clientName: client?.fullName ?? null,
          staffName: booking ? (staffNameById.get(booking.staffId) ?? null) : null,
          serviceName: booking ? (serviceNameById.get(booking.serviceId) ?? null) : null,
          bookingStartAt: booking?.startAt ?? null,
          workflowId: item.workflowId,
          workflowName: workflow?.name ?? null,
          triggerKey: inferReminderTriggerKey(workflow, item, booking),
          channel: item.channel,
          recipient: item.recipient,
          scheduledFor: item.scheduledFor,
          status: item.status,
          deliveryStatus,
          subject: item.subject,
          previewText: item.previewText,
          bodyText: item.bodyText || item.previewText,
          providerMessageId: item.providerMessageId,
          errorMessage: item.errorMessage,
          attempts: item.attempts ?? (item.status === 'pending' ? 0 : 1),
          maxAttempts: item.maxAttempts ?? 3,
          nextRetryAt: item.nextRetryAt ?? null,
          lastAttemptAt: item.lastAttemptAt ?? null,
          sentAt: item.sentAt,
          createdAt: item.createdAt,
        };
      };

      const queue = visible
        .filter((item) => item.status === 'pending')
        .toSorted((a, b) => Date.parse(a.scheduledFor) - Date.parse(b.scheduledFor))
        .slice(0, 100)
        .map(toReminderItem);

      const history = visible
        .toSorted((a, b) => {
          const aKey = Date.parse(a.sentAt ?? a.scheduledFor ?? a.createdAt);
          const bKey = Date.parse(b.sentAt ?? b.scheduledFor ?? b.createdAt);
          return bKey - aKey;
        })
        .slice(0, 180)
        .filter((item) => item.status !== 'pending')
        .map(toReminderItem);

      return {
        workflows,
        queue,
        history,
        metrics: {
          pendingCount,
          sentCount,
          deliveredCount,
          readCount,
          failedCount,
          canceledCount,
          skippedCascadeCount,
          bookingsWithoutRemindersCount,
        },
        outboxSummary,
      };
    },

    async getExecutiveReportData(options?: {
      scopeStaffId?: string | null;
      fromDate?: string | null;
      toDate?: string | null;
    }): Promise<ExecutiveReportData> {
      const supabase = getClient();
      const scopeStaffId = options?.scopeStaffId?.trim() || null;
      const fromDate =
        options?.fromDate && /^\d{4}-\d{2}-\d{2}$/.test(options.fromDate)
          ? options.fromDate
          : null;
      const toDate =
        options?.toDate && /^\d{4}-\d{2}-\d{2}$/.test(options.toDate)
          ? options.toDate
          : null;

      const bufferedFromIso = fromDate
        ? `${shiftMetricDateKey(fromDate, -2)}T00:00:00.000Z`
        : null;
      const bufferedToIso = toDate
        ? `${shiftMetricDateKey(toDate, 2)}T23:59:59.999Z`
        : null;
      const depositLookbackFromIso = fromDate
        ? `${shiftMetricDateKey(fromDate, -46)}T00:00:00.000Z`
        : null;

      const rpcScopeStaffId = normalizeRpcUuid(scopeStaffId);
      if (usePublicRpcBundles && (!scopeStaffId || rpcScopeStaffId)) {
        const rpcRes = await supabase.rpc('get_executive_report_bundle', {
          p_scope_staff_id: rpcScopeStaffId,
          p_buffered_from: bufferedFromIso,
          p_buffered_to: bufferedToIso,
          p_deposit_lookback_from: depositLookbackFromIso,
        });
        const bundle = rpcRes.data;
        if (!rpcRes.error && isRecord(bundle)) {
          const rawSettings = isRecord(bundle.settings) ? bundle.settings : null;
          return assembleExecutiveReportData({
            settingsRow: rawSettings
              ? {
                  timezone:
                    typeof rawSettings.timezone === 'string'
                      ? rawSettings.timezone
                      : null,
                  currency:
                    typeof rawSettings.currency === 'string'
                      ? rawSettings.currency
                      : null,
                }
              : null,
            bookingRows: asBundleRows<ExecutiveReportBookingRow>(bundle.bookings),
            serviceRows: asBundleRows<Tables['services']['Row']>(bundle.services),
            staffRows: asBundleRows<Tables['staff_members']['Row']>(bundle.staff),
            scheduleRows: asBundleRows<Tables['availability_schedules']['Row']>(
              bundle.schedules,
            ),
            ruleRows: asBundleRows<Tables['availability_rules']['Row']>(bundle.rules),
            reviewRows: asBundleRows<Tables['booking_reviews']['Row']>(bundle.reviews),
            paymentSplitRows: asBundleRows<Tables['payment_splits']['Row']>(
              bundle.payment_splits,
            ),
            cashRows: asBundleRows<Tables['cash_register_entries']['Row']>(
              bundle.cash_entries,
            ),
            funnelEventRows: asBundleRows<Tables['funnel_events']['Row']>(
              bundle.funnel_events,
            ),
            scopeStaffId,
          });
        }
      }

      const staffQuery = scopeStaffId
        ? supabase.from('staff_members').select('*').eq('id', scopeStaffId)
        : supabase.from('staff_members').select('*');
      const schedulesQuery = scopeStaffId
        ? supabase.from('availability_schedules').select('*').eq('staff_id', scopeStaffId)
        : supabase.from('availability_schedules').select('*');

      let bookingsQuery = supabase
        .from('bookings')
        .select(
          'id, booking_code, service_id, extra_service_ids, staff_id, client_id, start_at, end_at, occupied_start_at, occupied_end_at, total_duration_minutes, subtotal_cents, discount_cents, total_price_cents, deposit_amount_cents, status, source, utm_source, utm_medium, utm_campaign, cancellation_reason, created_at, updated_at',
        );
      if (scopeStaffId) bookingsQuery = bookingsQuery.eq('staff_id', scopeStaffId);
      if (bufferedToIso) bookingsQuery = bookingsQuery.lte('start_at', bufferedToIso);

      let reviewsQuery = supabase
        .from('booking_reviews')
        .select('id, booking_id, client_id, staff_id, rating, comment, clicked_google_review, created_at');
      if (bufferedFromIso) reviewsQuery = reviewsQuery.gte('created_at', bufferedFromIso);

      let splitsQuery = supabase
        .from('payment_splits')
        .select('id, booking_id, method, amount_cents, tip_cents, tip_staff_id, reference, created_at');
      if (depositLookbackFromIso) {
        splitsQuery = splitsQuery.gte('created_at', depositLookbackFromIso);
      }
      if (bufferedToIso) splitsQuery = splitsQuery.lte('created_at', bufferedToIso);

      let cashQuery = supabase
        .from('cash_register_entries')
        .select(
          'id, booking_id, staff_id, entry_type, description, amount_cents, tip_cents, commission_cents, payment_method, occurred_at, recorded_by, created_at',
        );
      if (depositLookbackFromIso) {
        cashQuery = cashQuery.gte('occurred_at', depositLookbackFromIso);
      }
      if (bufferedToIso) cashQuery = cashQuery.lte('occurred_at', bufferedToIso);

      let funnelQuery = supabase
        .from('funnel_events')
        .select('id, session_id, event_type, service_slug, staff_slug, created_at')
        .order('created_at', { ascending: false })
        .limit(5000);
      if (bufferedFromIso) funnelQuery = funnelQuery.gte('created_at', bufferedFromIso);
      if (bufferedToIso) funnelQuery = funnelQuery.lte('created_at', bufferedToIso);

      const [
        settingsRes,
        servicesRes,
        staffRes,
        schedulesRes,
        rulesRes,
        bookingsRes,
        reviewsRes,
        paymentSplitsRes,
        cashRes,
        funnelEventsRes,
      ] = await Promise.all([
        supabase
          .from('salon_settings')
          .select('timezone, currency')
          .eq('id', 'default')
          .maybeSingle(),
        supabase.from('services').select('*'),
        staffQuery,
        schedulesQuery,
        supabase.from('availability_rules').select('*'),
        bookingsQuery,
        reviewsQuery,
        splitsQuery,
        cashQuery,
        scopeStaffId
          ? Promise.resolve({ data: [] as Tables['funnel_events']['Row'][] })
          : funnelQuery,
      ]);

      return assembleExecutiveReportData({
        settingsRow: settingsRes.data,
        bookingRows: (bookingsRes.data ?? []) as ExecutiveReportBookingRow[],
        serviceRows: servicesRes.data ?? [],
        staffRows: staffRes.data ?? [],
        scheduleRows: schedulesRes.data ?? [],
        ruleRows: rulesRes.data ?? [],
        reviewRows: reviewsRes.data ?? [],
        paymentSplitRows: paymentSplitsRes.data ?? [],
        cashRows: cashRes.data ?? [],
        funnelEventRows: funnelEventsRes.data ?? [],
        scopeStaffId,
      });
    },

  };
}

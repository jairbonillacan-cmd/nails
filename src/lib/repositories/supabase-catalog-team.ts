import type {
  SupabaseClient,
} from '@supabase/supabase-js';
import {
  resolveCajaConfig,
} from '../caja/caja-config';
import {
  isManageLinkExpired,
} from '../cita/manage-link';
import {
  type Clock,
} from '../clock';
import {
  humanizeError,
} from '../errors/humanize';
import {
  normalizePhoneE164,
  slugify,
} from '../format';
import {
  computeClientLoyaltySummary,
} from '../loyalty/stamps';
import {
  PublicLoyaltySummarySchema,
} from '../public-dto';
import {
  dispatchOutboxEvent,
} from '../use-cases/outbox';
import type {
  AdminUser,
  AvailabilityRule,
  BookingReview,
  ClientProfile,
  Coupon,
  DateOverride,
  InventoryItem,
  SalonSettings,
  Service,
  ServiceAddon,
  ServiceCategory,
  StaffMember,
  WaitlistEntry,
} from '../types';
import type {
  Database,
} from './database.types';
import {
  createSupabaseAdminClient,
} from './supabase-client';
import {
  normalizeInstagramHandle,
  PolicyError,
  type AdjustInventoryInput,
  type ClientArcoExport,
  type InactiveClientRecord,
  type NearRewardClientRecord,
  type SubmitReviewInput,
  type UpdateClientNotesInput,
} from './port';
import {
  isRecord,
  mapLandingContent,
  mapSettingsRow,
  mapStaffRow,
  mapAdminUserRow,
  mapCategoryRow,
  mapServiceRow,
  mapAddonRow,
  mapDateOverrideRow,
  mapClientRow,
  mapCouponRow,
  mapWaitlistRow,
  mapReviewRow,
  mapInventoryItemRow,
  mapPaymentSplitRow,
  mapLoyaltyProgramRow,
  mapLoyaltyStampRow,
  mapConsentRow,
  type Tables,
  isUniqueViolationPgError,
} from './supabase-mappers';

function isAuthUserAlreadyRegisteredError(
  error: { message?: string; code?: string; status?: number } | null | undefined,
): boolean {
  if (!error) return false;
  const code = (error.code ?? '').toLowerCase();
  if (code === 'email_exists' || code === 'user_already_exists') return true;
  const msg = (error.message ?? '').toLowerCase();
  return (
    msg.includes('already been registered') ||
    msg.includes('already registered') ||
    msg.includes('already exists')
  );
}

async function findSupabaseAuthUserIdByEmail(
  authAdmin: SupabaseClient<Database>['auth']['admin'],
  normalizedEmail: string,
): Promise<string | null> {
  const perPage = 1000;
  for (let page = 1; page <= 10; page += 1) {
    const { data, error } = await authAdmin.listUsers({ page, perPage });
    if (error || !data?.users) {
      return null;
    }
    const matched = data.users.find(
      (candidate) => candidate.email?.trim().toLowerCase() === normalizedEmail,
    );
    if (matched?.id) {
      return matched.id;
    }
    if (data.users.length < perPage) {
      return null;
    }
  }
  return null;
}

export function createSupabaseCatalogTeamMethods(
  getClient: () => SupabaseClient<Database>,
  clock: Clock,
  deps: {
    getSalonSettings: () => Promise<SalonSettings>;
    clientOverride?: SupabaseClient<Database>;
  },
) {
  const { getSalonSettings, clientOverride } = deps;
  return {
    async updateSalonSettings(
      patch: Partial<Omit<SalonSettings, 'landingContent'>> & {
        landingContent?: Partial<SalonSettings['landingContent']>;
      },
    ): Promise<SalonSettings> {
      const supabase = getClient();
      const dbPatch: Tables['salon_settings']['Update'] = {
        updated_at: clock.now().toISOString(),
      };
      if (patch.name !== undefined) dbPatch.name = patch.name;
      if (patch.tagline !== undefined) dbPatch.tagline = patch.tagline;
      if (patch.description !== undefined) dbPatch.description = patch.description;
      if (patch.logoUrl !== undefined) dbPatch.logo_url = patch.logoUrl;
      if (patch.coverImageUrl !== undefined) dbPatch.cover_image_url = patch.coverImageUrl;
      if (patch.address !== undefined) dbPatch.address = patch.address;
      if (patch.mapsUrl !== undefined) dbPatch.maps_url = patch.mapsUrl;
      if (patch.instagramHandle !== undefined) {
        dbPatch.instagram_handle = patch.instagramHandle;
      }
      if (patch.sisterStudioHandle !== undefined) {
        dbPatch.sister_studio_handle = patch.sisterStudioHandle;
      }
      if (patch.whatsappNumber !== undefined) {
        dbPatch.whatsapp_number = patch.whatsappNumber;
      }
      if (patch.contactEmail !== undefined) dbPatch.contact_email = patch.contactEmail;
      if (patch.timezone !== undefined) dbPatch.timezone = patch.timezone;
      if (patch.brandAccentLight !== undefined) {
        dbPatch.brand_accent_light = patch.brandAccentLight;
      }
      if (patch.brandAccentDark !== undefined) {
        dbPatch.brand_accent_dark = patch.brandAccentDark;
      }
      if (patch.defaultPublicMode !== undefined) {
        dbPatch.default_public_mode = patch.defaultPublicMode;
      }
      if (patch.defaultAdminMode !== undefined) {
        dbPatch.default_admin_mode = patch.defaultAdminMode;
      }
      if (patch.cornerStyle !== undefined) dbPatch.corner_style = patch.cornerStyle;
      if (patch.publicPalette !== undefined) dbPatch.public_palette = patch.publicPalette;
      if (patch.defaultBookingLayout !== undefined) {
        dbPatch.default_booking_layout = patch.defaultBookingLayout;
      }
      if (patch.enabledBookingLayouts !== undefined) {
        dbPatch.enabled_booking_layouts = patch.enabledBookingLayouts;
      }
      if (patch.lockTimezone !== undefined) dbPatch.lock_timezone = patch.lockTimezone;
      if (patch.slotIntervalMinutes !== undefined) {
        dbPatch.slot_interval_minutes = patch.slotIntervalMinutes;
      }
      if (patch.enableSlotHold !== undefined) {
        dbPatch.enable_slot_hold = patch.enableSlotHold;
      }
      if (patch.slotHoldMinutes !== undefined) {
        dbPatch.slot_hold_minutes = patch.slotHoldMinutes;
      }
      if (patch.unpaidDepositExpireMinutes !== undefined) {
        dbPatch.unpaid_deposit_expire_minutes = patch.unpaidDepositExpireMinutes;
      }
      if (patch.minBookingNoticeMinutes !== undefined) {
        dbPatch.min_booking_notice_minutes = patch.minBookingNoticeMinutes;
      }
      if (patch.maxBookingDaysAhead !== undefined) {
        dbPatch.max_booking_days_ahead = patch.maxBookingDaysAhead;
      }
      if (patch.minCancelHours !== undefined) {
        dbPatch.min_cancel_hours = patch.minCancelHours;
      }
      if (patch.minRescheduleHours !== undefined) {
        dbPatch.min_reschedule_hours = patch.minRescheduleHours;
      }
      if (patch.cancellationPolicyText !== undefined) {
        dbPatch.cancellation_policy_text = patch.cancellationPolicyText;
      }
      if (patch.bookingInstructionsText !== undefined) {
        dbPatch.booking_instructions_text = patch.bookingInstructionsText;
      }
      if (patch.paymentMode !== undefined) dbPatch.payment_mode = patch.paymentMode;
      if (patch.depositBankName !== undefined) {
        dbPatch.deposit_bank_name = patch.depositBankName;
      }
      if (patch.depositAccountHolder !== undefined) {
        dbPatch.deposit_account_holder = patch.depositAccountHolder;
      }
      if (patch.depositBeneficiary !== undefined) {
        dbPatch.deposit_beneficiary = patch.depositBeneficiary;
      }
      if (patch.depositClabe !== undefined) dbPatch.deposit_clabe = patch.depositClabe;
      if (patch.depositAmountCents !== undefined) {
        dbPatch.deposit_amount_cents = patch.depositAmountCents;
      }
      if (patch.depositInstructions !== undefined) {
        dbPatch.deposit_instructions = patch.depositInstructions;
      }
      if (patch.currency !== undefined) dbPatch.currency = patch.currency;
      if (patch.serviceMode !== undefined) dbPatch.service_mode = patch.serviceMode;
      if (patch.businessType !== undefined) dbPatch.business_type = patch.businessType;
      if (patch.teamSizeTier !== undefined) dbPatch.team_size_tier = patch.teamSizeTier;
      if (patch.onboardingCompleted !== undefined) {
        dbPatch.onboarding_completed = patch.onboardingCompleted;
      }
      if (patch.soundAlertsEnabled !== undefined) {
        dbPatch.sound_alerts_enabled = patch.soundAlertsEnabled;
      }
      if (patch.lockPastBookings !== undefined) {
        dbPatch.lock_past_bookings = patch.lockPastBookings;
      }
      if (patch.maxActiveBookingsPerClient !== undefined) {
        dbPatch.max_active_bookings_per_client = patch.maxActiveBookingsPerClient;
      }
      if (patch.privacyPolicyVersion !== undefined) {
        dbPatch.privacy_policy_version = patch.privacyPolicyVersion;
      }
      if (patch.optimizeContinuousSlots !== undefined) {
        dbPatch.optimize_continuous_slots = patch.optimizeContinuousSlots;
      }
      if (patch.noShowDepositThreshold !== undefined) {
        dbPatch.no_show_deposit_threshold = patch.noShowDepositThreshold;
      }
      if (patch.ownerPinEnabled !== undefined) {
        dbPatch.owner_pin_enabled = patch.ownerPinEnabled;
      }
      if (patch.ownerPinHash !== undefined) {
        dbPatch.owner_pin_hash = patch.ownerPinHash;
      }
      if (patch.landingContent !== undefined) {
        const currentRow = await supabase
          .from('salon_settings')
          .select('landing_content')
          .eq('id', 'default')
          .maybeSingle();
        const existingContent = mapLandingContent(currentRow.data?.landing_content);
        const mergedContent: SalonSettings['landingContent'] = {
          ...existingContent,
          ...patch.landingContent,
          ...(patch.landingContent.sections !== undefined
            ? {
                sections: {
                  ...existingContent.sections,
                  ...patch.landingContent.sections,
                },
              }
            : {}),
        };
        const serializedLanding: Record<string, Database['public']['Tables']['salon_settings']['Update']['landing_content']> = {
          heroEyebrow: mergedContent.heroEyebrow,
          heroTitle: mergedContent.heroTitle,
          heroSubtitle: mergedContent.heroSubtitle,
          aboutTitle: mergedContent.aboutTitle,
          aboutBody: mergedContent.aboutBody,
        };
        if (mergedContent.heroPrimaryCta !== undefined) {
          serializedLanding.heroPrimaryCta = mergedContent.heroPrimaryCta;
        }
        if (mergedContent.heroSecondaryCta !== undefined) {
          serializedLanding.heroSecondaryCta = mergedContent.heroSecondaryCta;
        }
        if (mergedContent.heroImageDesktopUrl !== undefined) {
          serializedLanding.heroImageDesktopUrl = mergedContent.heroImageDesktopUrl;
        }
        if (mergedContent.heroImageMobileUrl !== undefined) {
          serializedLanding.heroImageMobileUrl = mergedContent.heroImageMobileUrl;
        }
        if (mergedContent.marqueeItems !== undefined) {
          serializedLanding.marqueeItems = mergedContent.marqueeItems;
        }
        if (mergedContent.menuTitle !== undefined) {
          serializedLanding.menuTitle = mergedContent.menuTitle;
        }
        if (mergedContent.menuBannerText !== undefined) {
          serializedLanding.menuBannerText = mergedContent.menuBannerText;
        }
        if (mergedContent.creationsTitle !== undefined) {
          serializedLanding.creationsTitle = mergedContent.creationsTitle;
        }
        if (mergedContent.creationsSubtitle !== undefined) {
          serializedLanding.creationsSubtitle = mergedContent.creationsSubtitle;
        }
        if (mergedContent.galleryMode !== undefined) {
          serializedLanding.galleryMode = mergedContent.galleryMode;
        }
        if (mergedContent.reviewsTitle !== undefined) {
          serializedLanding.reviewsTitle = mergedContent.reviewsTitle;
        }
        if (mergedContent.reviewsSubtitle !== undefined) {
          serializedLanding.reviewsSubtitle = mergedContent.reviewsSubtitle;
        }
        if (mergedContent.teamTitle !== undefined) {
          serializedLanding.teamTitle = mergedContent.teamTitle;
        }
        if (mergedContent.teamSubtitle !== undefined) {
          serializedLanding.teamSubtitle = mergedContent.teamSubtitle;
        }
        if (mergedContent.connectTitle !== undefined) {
          serializedLanding.connectTitle = mergedContent.connectTitle;
        }
        if (mergedContent.connectSubtitle !== undefined) {
          serializedLanding.connectSubtitle = mergedContent.connectSubtitle;
        }
        if (mergedContent.faqTitle !== undefined) {
          serializedLanding.faqTitle = mergedContent.faqTitle;
        }
        if (mergedContent.faqSubtitle !== undefined) {
          serializedLanding.faqSubtitle = mergedContent.faqSubtitle;
        }
        if (mergedContent.customFaqs !== undefined) {
          serializedLanding.customFaqs = mergedContent.customFaqs.map((faq) => ({
            id: faq.id,
            question: faq.question,
            answer: faq.answer,
          }));
        }
        if (mergedContent.visitTitle !== undefined) {
          serializedLanding.visitTitle = mergedContent.visitTitle;
        }
        if (mergedContent.visitHoursDays !== undefined) {
          serializedLanding.visitHoursDays = mergedContent.visitHoursDays;
        }
        if (mergedContent.visitHoursText !== undefined) {
          serializedLanding.visitHoursText = mergedContent.visitHoursText;
        }
        if (mergedContent.showBookingQr !== undefined) {
          serializedLanding.showBookingQr = mergedContent.showBookingQr;
        }
        if (mergedContent.touchUpDays !== undefined) {
          serializedLanding.touchUpDays = mergedContent.touchUpDays;
        }
        if (mergedContent.cajaConfig !== undefined) {
          serializedLanding.cajaConfig = {
            openingFloatCents: mergedContent.cajaConfig.openingFloatCents,
            expenseCategories: [...mergedContent.cajaConfig.expenseCategories],
            retailCommissionPercent: mergedContent.cajaConfig.retailCommissionPercent,
            defaultPeriod: mergedContent.cajaConfig.defaultPeriod,
            closeSummary: { ...mergedContent.cajaConfig.closeSummary },
          };
        }
        if (mergedContent.sections !== undefined) {
          serializedLanding.sections = { ...mergedContent.sections };
        }
        dbPatch.landing_content = serializedLanding;
      }
      if (patch.whatsappBookingEnabled !== undefined) {
        dbPatch.whatsapp_booking_enabled = patch.whatsappBookingEnabled;
      }
      if (patch.smsRemindersEnabled !== undefined) {
        dbPatch.sms_reminders_enabled = patch.smsRemindersEnabled;
      }
      if (patch.retentionNoticeEmail !== undefined) {
        dbPatch.retention_notice_email = patch.retentionNoticeEmail;
      }
      if (patch.whatsappMonthlyQuota !== undefined) {
        dbPatch.whatsapp_monthly_quota = patch.whatsappMonthlyQuota;
      }
      if (patch.metaPixelId !== undefined) dbPatch.meta_pixel_id = patch.metaPixelId;
      if (patch.ga4MeasurementId !== undefined) {
        dbPatch.ga4_measurement_id = patch.ga4MeasurementId;
      }
      if (patch.googleReviewUrl !== undefined) {
        dbPatch.google_review_url = patch.googleReviewUrl;
      }
      if (patch.defaultCommissionPercent !== undefined) {
        dbPatch.default_commission_percent = patch.defaultCommissionPercent;
      }

      const { data, error } = await supabase
        .from('salon_settings')
        .update(dbPatch)
        .eq('id', 'default')
        .select('*')
        .single();
      if (error || !data) {
        throw new PolicyError(
          'SETTINGS_UPDATE_FAILED',
          humanizeError(error?.message, 'No se pudo actualizar la configuración.'),
        );
      }

      await dispatchOutboxEvent({
        type: 'Realtime',
        eventType: 'schedule_changed',
      });
      return mapSettingsRow(data);
    },

    async upsertServiceCategory(input: {
      id?: string;
      name: string;
      displayOrder?: number;
    }): Promise<ServiceCategory> {
      const supabase = getClient();
      const name = input.name.trim();
      if (input.id) {
        const { data, error } = await supabase
          .from('service_categories')
          .update({
            name,
            ...(input.displayOrder !== undefined ? { display_order: input.displayOrder } : {}),
          })
          .eq('id', input.id)
          .select('*')
          .single();
        if (error || !data) {
          throw new PolicyError(
            'CATEGORY_UPDATE_FAILED',
            humanizeError(error?.message, 'No se pudo guardar la categoría.'),
          );
        }
        return mapCategoryRow(data);
      }
      let displayOrder = input.displayOrder;
      if (displayOrder === undefined) {
        const { count } = await supabase
          .from('service_categories')
          .select('id', { count: 'exact', head: true });
        displayOrder = count ?? 0;
      }
      const baseSlug = slugify(name) || 'categoria';
      const { data, error } = await supabase
        .from('service_categories')
        .insert({
          name,
          slug: `${baseSlug}-${clock.randomCode(4).toLowerCase()}`,
          display_order: displayOrder,
        })
        .select('*')
        .single();
      if (error || !data) {
        throw new PolicyError(
          'CATEGORY_CREATE_FAILED',
          humanizeError(error?.message, 'No se pudo crear la categoría.'),
        );
      }
      return mapCategoryRow(data);
    },

    async upsertService(
      input: Partial<Service> & {
        name: string;
        durationMinutes: number;
        priceCents: number;
      },
    ): Promise<Service> {
      const supabase = getClient();
      const nowIso = clock.now().toISOString();
      if (input.id) {
        const { data, error } = await supabase
          .from('services')
          .update({
            category_id: input.categoryId,
            name: input.name,
            slug: input.slug,
            description: input.description,
            duration_minutes: input.durationMinutes,
            price_cents: input.priceCents,
            ...(input.isStartingPrice !== undefined
              ? { is_starting_price: input.isStartingPrice }
              : {}),
            buffer_before_minutes: input.bufferBeforeMinutes,
            buffer_after_minutes: input.bufferAfterMinutes,
            requires_confirmation: input.requiresConfirmation,
            deposit_required: input.depositRequired,
            deposit_amount_cents: input.depositAmountCents,
            allow_inspo_photo: input.allowInspoPhoto,
            is_active: input.isActive,
            is_featured: input.isFeatured,
            ...(input.isPrivate !== undefined ? { is_private: input.isPrivate } : {}),
            display_order: input.displayOrder,
            image_url: input.imageUrl,
            updated_at: nowIso,
          })
          .eq('id', input.id)
          .select('*')
          .single();
        if (error || !data) {
          throw new PolicyError(
            'SERVICE_UPDATE_FAILED',
            humanizeError(error?.message, 'No se pudo actualizar el servicio.'),
          );
        }
        await dispatchOutboxEvent({ type: 'Realtime', eventType: 'schedule_changed' });
        return mapServiceRow(data);
      }

      const slug = input.slug || `${slugify(input.name)}-${clock.randomCode(4).toLowerCase()}`;
      const { data, error } = await supabase
        .from('services')
        .insert({
          category_id: input.categoryId ?? null,
          name: input.name,
          slug,
          description: input.description ?? '',
          duration_minutes: input.durationMinutes,
          price_cents: input.priceCents,
          is_starting_price: input.isStartingPrice ?? false,
          buffer_before_minutes: input.bufferBeforeMinutes ?? 0,
          buffer_after_minutes: input.bufferAfterMinutes ?? 15,
          requires_confirmation: input.requiresConfirmation ?? false,
          deposit_required: input.depositRequired ?? false,
          deposit_amount_cents: input.depositAmountCents ?? 0,
          allow_inspo_photo: input.allowInspoPhoto ?? true,
          is_active: input.isActive ?? true,
          is_featured: input.isFeatured ?? true,
          is_private: input.isPrivate ?? false,
          display_order: input.displayOrder ?? 0,
          image_url: input.imageUrl ?? null,
        })
        .select('*')
        .single();
      if (error || !data) {
        throw new PolicyError(
          'SERVICE_CREATE_FAILED',
          humanizeError(error?.message, 'No se pudo crear el servicio.'),
        );
      }
      const activeStaffRes = await supabase
        .from('staff_members')
        .select('id')
        .eq('is_active', true);
      const activeStaffIds = (activeStaffRes.data ?? []).map((row) => row.id);
      if (activeStaffIds.length > 0) {
        await supabase.from('staff_services').insert(
          activeStaffIds.map((staffId) => ({
            staff_id: staffId,
            service_id: data.id,
          })),
        );
      }
      await dispatchOutboxEvent({ type: 'Realtime', eventType: 'schedule_changed' });
      return mapServiceRow(data);
    },

    async upsertAddon(
      input: Partial<ServiceAddon> & {
        name: string;
        extraMinutes: number;
        extraPriceCents: number;
      },
    ): Promise<ServiceAddon> {
      const supabase = getClient();
      const rowPayload = {
        name: input.name,
        description: input.description ?? '',
        extra_minutes: input.extraMinutes,
        extra_price_cents: input.extraPriceCents,
        applies_to_all: input.appliesToAll ?? true,
        service_ids: input.serviceIds ?? [],
        is_active: input.isActive ?? true,
        display_order: input.displayOrder ?? 0,
      };
      const query = input.id
        ? supabase
            .from('service_addons')
            .update(rowPayload)
            .eq('id', input.id)
            .select('*')
            .single()
        : supabase.from('service_addons').insert(rowPayload).select('*').single();

      const { data, error } = await query;
      if (error || !data) {
        throw new PolicyError(
          'ADDON_UPSERT_FAILED',
          humanizeError(error?.message, 'No se pudo guardar el extra.'),
        );
      }
      return mapAddonRow(data);
    },

    async saveStaffSchedule(
      staffId: string,
      rules: AvailabilityRule[],
    ): Promise<void> {
      const supabase = getClient();
      const existing = await supabase
        .from('availability_schedules')
        .select('id')
        .eq('staff_id', staffId)
        .eq('is_default', true)
        .maybeSingle();

      let scheduleId = existing.data?.id;
      if (!scheduleId) {
        const created = await supabase
          .from('availability_schedules')
          .insert({ staff_id: staffId, name: 'Horario habitual', is_default: true })
          .select('id')
          .single();
        if (created.error || !created.data) {
          throw new PolicyError(
            'SCHEDULE_CREATE_FAILED',
            humanizeError(created.error?.message, 'No se pudo crear el horario.'),
          );
        }
        scheduleId = created.data.id;
      }

      await supabase.from('availability_rules').delete().eq('schedule_id', scheduleId);
      if (rules.length > 0) {
        await supabase.from('availability_rules').insert(
          rules.map((r) => ({
            schedule_id: scheduleId,
            day_of_week: r.dayOfWeek,
            start_time: r.startTime,
            end_time: r.endTime,
            fixed_start_times:
              r.fixedStartTimes && r.fixedStartTimes.length > 0
                ? r.fixedStartTimes
                : null,
          })),
        );
      }

      await dispatchOutboxEvent({
        type: 'Realtime',
        eventType: 'schedule_changed',
        payload: { staffId },
      });
    },

    async addDateOverride(override: Omit<DateOverride, 'id'>): Promise<DateOverride> {
      const supabase = getClient();
      const redirectStaffId = override.redirectStaffId?.trim() || null;
      if (redirectStaffId) {
        if (redirectStaffId === override.staffId) {
          throw new PolicyError(
            'INVALID_REDIRECT_STAFF',
            'Elige una especialista diferente para redirigir citas en esta ausencia.',
          );
        }
        const redirectStaffRes = await supabase
          .from('staff_members')
          .select('id, is_active')
          .eq('id', redirectStaffId)
          .maybeSingle();
        if (!redirectStaffRes.data || !redirectStaffRes.data.is_active) {
          throw new PolicyError(
            'INVALID_REDIRECT_STAFF',
            'La especialista seleccionada para redirigir citas no está activa.',
          );
        }
      }
      await supabase
        .from('date_overrides')
        .delete()
        .eq('staff_id', override.staffId)
        .eq('override_date', override.overrideDate);

      const { data, error } = await supabase
        .from('date_overrides')
        .insert({
          staff_id: override.staffId,
          override_date: override.overrideDate,
          is_unavailable: override.isUnavailable,
          start_time: override.startTime,
          end_time: override.endTime,
          reason: override.reason,
          public_note: override.publicNote?.trim() || null,
          redirect_staff_id: redirectStaffId,
        })
        .select('*')
        .single();
      if (error || !data) {
        throw new PolicyError(
          'OVERRIDE_CREATE_FAILED',
          humanizeError(error?.message, 'No se pudo guardar la excepción de horario.'),
        );
      }
      await dispatchOutboxEvent({
        type: 'Realtime',
        eventType: 'schedule_changed',
        payload: { staffId: override.staffId, date: override.overrideDate },
      });
      return mapDateOverrideRow(data);
    },

    async deleteDateOverride(id: string): Promise<void> {
      const supabase = getClient();
      await supabase.from('date_overrides').delete().eq('id', id);
      await dispatchOutboxEvent({ type: 'Realtime', eventType: 'schedule_changed' });
    },

    async upsertStaffMember(
      input: Partial<StaffMember> & { name: string },
    ): Promise<StaffMember> {
      const supabase = getClient();
      const nowIso = clock.now().toISOString();
      const normalizedNotificationEmail =
        input.notificationEmail === undefined
          ? undefined
          : (input.notificationEmail ?? '').trim().toLowerCase() || null;
      const defaultCommissionPct =
        !input.id && input.commissionPercent === undefined
          ? (await getSalonSettings()).defaultCommissionPercent
          : input.commissionPercent;
      const query = input.id
        ? supabase
            .from('staff_members')
            .update({
              name: input.name,
              role_title:
                input.roleTitle === undefined
                  ? undefined
                  : input.roleTitle.trim() || 'Nail Artist',
              bio: input.bio === undefined ? undefined : input.bio.trim(),
              avatar_url: input.avatarUrl,
              booking_slug: input.bookingSlug,
              ...(normalizedNotificationEmail !== undefined
                ? { notification_email: normalizedNotificationEmail }
                : {}),
              commission_percent: input.commissionPercent,
              is_active: input.isActive,
              display_order: input.displayOrder,
              updated_at: nowIso,
            })
            .eq('id', input.id)
            .select('*')
            .single()
        : supabase
            .from('staff_members')
            .insert({
              name: input.name,
              role_title: input.roleTitle?.trim() || 'Nail Artist',
              bio: input.bio?.trim() || '',
              avatar_url: input.avatarUrl ?? null,
              booking_slug: input.bookingSlug || slugify(input.name),
              ...(normalizedNotificationEmail !== undefined
                ? { notification_email: normalizedNotificationEmail }
                : {}),
              commission_percent: defaultCommissionPct ?? 35,
              is_active: input.isActive ?? true,
              display_order: input.displayOrder ?? 0,
            })
            .select('*')
            .single();

      const { data, error } = await query;
      if (error || !data) {
        if (input.id && error?.code === 'PGRST116') {
          throw new PolicyError('STAFF_NOT_FOUND', 'Profesional no encontrada.');
        }
        throw new PolicyError(
          'STAFF_UPSERT_FAILED',
          humanizeError(error?.message, 'No se pudo guardar la profesional.'),
        );
      }

      if (input.serviceIds) {
        await supabase.from('staff_services').delete().eq('staff_id', data.id);
        if (input.serviceIds.length > 0) {
          await supabase.from('staff_services').insert(
            input.serviceIds.map((serviceId) => ({
              staff_id: data.id,
              service_id: serviceId,
            })),
          );
        }
      } else if (!input.id) {
        const activeServicesRes = await supabase
          .from('services')
          .select('id')
          .eq('is_active', true);
        const activeServiceIds = (activeServicesRes.data ?? []).map((row) => row.id);
        if (activeServiceIds.length > 0) {
          await supabase.from('staff_services').insert(
            activeServiceIds.map((serviceId) => ({
              staff_id: data.id,
              service_id: serviceId,
            })),
          );
        }
      }

      if (!input.id) {
        const createdSchedule = await supabase
          .from('availability_schedules')
          .insert({
            staff_id: data.id,
            name: 'Horario habitual',
            is_default: true,
          })
          .select('id')
          .maybeSingle();
        const createdScheduleId = createdSchedule.data?.id;
        if (createdScheduleId) {
          await supabase.from('availability_rules').insert(
            [1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
              schedule_id: createdScheduleId,
              day_of_week: dayOfWeek,
              start_time: '10:00',
              end_time: '19:00',
              fixed_start_times: null,
            })),
          );
        }
      }

      const links = await supabase
        .from('staff_services')
        .select('*')
        .eq('staff_id', data.id);
      return mapStaffRow(data, links.data ?? []);
    },

    async upsertAdminUser(
      input: Omit<AdminUser, 'id' | 'createdAt'> & { id?: string; password?: string },
    ): Promise<AdminUser> {
      const supabase = getClient();
      const normalizedEmail = input.email.trim().toLowerCase();
      const trimmedName = input.fullName.trim();
      const suppliedPassword =
        typeof input.password === 'string' && input.password.length > 0
          ? input.password
          : undefined;

      let existingRow: { id: string; email: string; auth_user_id: string | null } | null = null;
      if (input.id) {
        const existingRes = await supabase
          .from('admin_users')
          .select('id, email, auth_user_id')
          .eq('id', input.id)
          .maybeSingle();
        if (existingRes.error) {
          throw new PolicyError(
            'ADMIN_USER_UPSERT_FAILED',
            humanizeError(existingRes.error.message, 'No se pudo consultar el acceso al panel.'),
          );
        }
        if (!existingRes.data) {
          throw new PolicyError(
            'ADMIN_USER_NOT_FOUND',
            'No encontramos ese acceso en el equipo.',
          );
        }
        existingRow = existingRes.data;
      } else {
        const duplicateRes = await supabase
          .from('admin_users')
          .select('id')
          .eq('email', normalizedEmail)
          .maybeSingle();
        if (duplicateRes.data) {
          throw new PolicyError(
            'ADMIN_USER_EXISTS',
            'Ya existe un acceso registrado con ese correo. Edítalo en la lista.',
          );
        }
      }

      const serviceRoleConfigured = Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY?.trim());
      const authAdmin = serviceRoleConfigured
        ? (clientOverride?.auth?.admin ?? createSupabaseAdminClient().auth.admin)
        : null;
      let resolvedAuthUserId: string | null | undefined = existingRow?.auth_user_id;

      if (authAdmin && (suppliedPassword !== undefined || !input.id)) {
        const targetEmail = existingRow
          ? existingRow.email.trim().toLowerCase()
          : normalizedEmail;
        try {
          if (resolvedAuthUserId) {
            if (suppliedPassword !== undefined) {
              const { error: updateErr } = await authAdmin.updateUserById(
                resolvedAuthUserId,
                {
                  password: suppliedPassword,
                  email_confirm: true,
                  user_metadata: { full_name: trimmedName },
                },
              );
              if (updateErr) {
                throw new PolicyError(
                  'ADMIN_USER_AUTH_SYNC_FAILED',
                  humanizeError(
                    updateErr.message,
                    'No se pudo actualizar la contraseña del acceso.',
                  ),
                );
              }
            }
          } else {
            const { data: createdAuth, error: createAuthErr } =
              await authAdmin.createUser({
                email: targetEmail,
                ...(suppliedPassword !== undefined ? { password: suppliedPassword } : {}),
                email_confirm: true,
                user_metadata: { full_name: trimmedName },
              });
            if (!createAuthErr && createdAuth.user?.id) {
              resolvedAuthUserId = createdAuth.user.id;
            } else if (isAuthUserAlreadyRegisteredError(createAuthErr)) {
              const matchedAuthUserId = await findSupabaseAuthUserIdByEmail(
                authAdmin,
                targetEmail,
              );
              if (!matchedAuthUserId) {
                throw new PolicyError(
                  'ADMIN_USER_AUTH_SYNC_FAILED',
                  'Ya existe una cuenta con ese correo, pero no pudimos vincularla. Intenta de nuevo.',
                );
              }
              if (suppliedPassword !== undefined) {
                const { error: updateErr } = await authAdmin.updateUserById(
                  matchedAuthUserId,
                  {
                    password: suppliedPassword,
                    email_confirm: true,
                    user_metadata: { full_name: trimmedName },
                  },
                );
                if (updateErr) {
                  throw new PolicyError(
                    'ADMIN_USER_AUTH_SYNC_FAILED',
                    humanizeError(
                      updateErr.message,
                      'No se pudo actualizar la contraseña del acceso.',
                    ),
                  );
                }
              }
              resolvedAuthUserId = matchedAuthUserId;
            } else {
              throw new PolicyError(
                'ADMIN_USER_AUTH_SYNC_FAILED',
                humanizeError(
                  createAuthErr?.message,
                  'No se pudo crear el acceso con contraseña.',
                ),
              );
            }
          }
        } catch (err) {
          if (err instanceof PolicyError) {
            throw err;
          }
          throw new PolicyError(
            'ADMIN_USER_AUTH_SYNC_FAILED',
            'No se pudo configurar la contraseña del acceso. Intenta de nuevo.',
          );
        }
      }

      const updatePayload: Tables['admin_users']['Update'] = {
        email: normalizedEmail,
        full_name: trimmedName,
        role: input.role,
        staff_member_id: input.staffMemberId ?? null,
        is_active: input.isActive ?? true,
        updated_at: clock.now().toISOString(),
        ...(resolvedAuthUserId ? { auth_user_id: resolvedAuthUserId } : {}),
      };
      const query = input.id
        ? supabase
            .from('admin_users')
            .update(updatePayload)
            .eq('id', input.id)
            .select('*')
            .single()
        : supabase
            .from('admin_users')
            .insert({
              ...updatePayload,
              email: normalizedEmail,
              full_name: trimmedName,
              role: input.role,
            })
            .select('*')
            .single();

      const { data, error } = await query;
      if (error || !data) {
        if (isUniqueViolationPgError(error)) {
          throw new PolicyError(
            'ADMIN_USER_EXISTS',
            'Ya existe un acceso registrado con ese correo. Edítalo en la lista.',
          );
        }
        throw new PolicyError(
          'ADMIN_USER_UPSERT_FAILED',
          humanizeError(error?.message, 'No se pudo guardar el acceso al panel.'),
        );
      }
      return mapAdminUserRow(data);
    },

    async listClients(): Promise<ClientProfile[]> {
      const supabase = getClient();
      const { data } = await supabase
        .from('clients')
        .select('*')
        .order('created_at', { ascending: false });
      return (data ?? []).map(mapClientRow);
    },

    async getNearRewardClients(): Promise<NearRewardClientRecord[]> {
      const supabase = getClient();
      const programsRes = await supabase
        .from('loyalty_programs')
        .select('*')
        .eq('is_active', true)
        .limit(1);
      const activeProgramRow = (programsRes.data ?? [])[0] ?? null;
      if (!activeProgramRow) return [];
      const activeProgram = mapLoyaltyProgramRow(activeProgramRow);

      const [stampsRes, clientsRes, rewardServiceRes] = await Promise.all([
        supabase.from('loyalty_stamps').select('*').eq('program_id', activeProgram.id),
        supabase.from('clients').select('*'),
        activeProgram.rewardServiceId
          ? supabase
              .from('services')
              .select('name')
              .eq('id', activeProgram.rewardServiceId)
              .maybeSingle()
          : Promise.resolve({ data: null }),
      ]);

      const stamps = (stampsRes.data ?? []).map(mapLoyaltyStampRow);
      const stampsByClientId = new Map<string, typeof stamps>();
      for (const stamp of stamps) {
        const list = stampsByClientId.get(stamp.clientId);
        if (list) list.push(stamp);
        else stampsByClientId.set(stamp.clientId, [stamp]);
      }
      const clients = (clientsRes.data ?? []).map(mapClientRow);
      const rewardServiceName = rewardServiceRes.data?.name ?? null;
      const results: NearRewardClientRecord[] = [];
      for (const client of clients) {
        const summary = PublicLoyaltySummarySchema.parse(
          computeClientLoyaltySummary(
            activeProgram,
            stampsByClientId.get(client.id) ?? [],
            client.id,
            rewardServiceName,
          ),
        );
        if (summary.isNearReward || summary.isRewardReady) {
          results.push({
            clientId: client.id,
            fullName: client.fullName,
            phoneE164: client.phoneE164,
            instagramHandle: client.instagramHandle ?? null,
            summary,
          });
        }
      }
      return results.toSorted((a, b) => {
        const diff = a.summary.remainingForReward - b.summary.remainingForReward;
        return diff !== 0 ? diff : b.summary.currentStamps - a.summary.currentStamps;
      });
    },

    async getInactiveClients(inactiveDays: number): Promise<InactiveClientRecord[]> {
      const supabase = getClient();
      const [clientsRes, bookingsRes, servicesRes] = await Promise.all([
        supabase.from('clients').select('*'),
        supabase.from('bookings').select('client_id, service_id, start_at, status'),
        supabase.from('services').select('id, name'),
      ]);

      const nowMs = clock.nowMs();
      const cutoffMs = nowMs - inactiveDays * 86_400_000;
      const clients = (clientsRes.data ?? []).map(mapClientRow);
      const serviceNameById = new Map<string, string>(
        (servicesRes.data ?? []).map((srv) => [srv.id, srv.name]),
      );
      const bookingsByClientId = new Map<
        string,
        Array<{ service_id: string; start_at: string; status: string }>
      >();
      for (const row of bookingsRes.data ?? []) {
        if (row.status === 'canceled' || row.status === 'no_show') continue;
        const list = bookingsByClientId.get(row.client_id) ?? [];
        list.push({
          service_id: row.service_id,
          start_at: row.start_at,
          status: row.status,
        });
        bookingsByClientId.set(row.client_id, list);
      }

      const inactive: InactiveClientRecord[] = [];
      for (const client of clients) {
        const clientBookings = bookingsByClientId.get(client.id) ?? [];
        const hasRecentOrUpcoming = clientBookings.some(
          (b) => new Date(b.start_at).getTime() >= cutoffMs,
        );
        if (hasRecentOrUpcoming) continue;

        let lastVisitMs: number | null = null;
        let lastServiceId: string | null = null;
        let totalVisits = 0;
        for (const b of clientBookings) {
          const startMs = new Date(b.start_at).getTime();
          if (b.status === 'completed' || (b.status === 'confirmed' && startMs <= nowMs)) {
            totalVisits += 1;
            if (lastVisitMs === null || startMs > lastVisitMs) {
              lastVisitMs = startMs;
              lastServiceId = b.service_id;
            }
          }
        }

        inactive.push({
          clientId: client.id,
          fullName: client.fullName,
          phoneE164: client.phoneE164,
          instagramHandle: client.instagramHandle ?? null,
          lastVisitAt: lastVisitMs !== null ? new Date(lastVisitMs).toISOString() : null,
          daysSinceLastVisit:
            lastVisitMs !== null ? Math.floor((nowMs - lastVisitMs) / 86_400_000) : null,
          totalVisits,
          lastServiceId,
          lastServiceName: lastServiceId ? (serviceNameById.get(lastServiceId) ?? null) : null,
        });
      }

      return inactive.toSorted((a, b) => {
        if (a.daysSinceLastVisit === null && b.daysSinceLastVisit === null) return 0;
        if (a.daysSinceLastVisit === null) return 1;
        if (b.daysSinceLastVisit === null) return -1;
        return b.daysSinceLastVisit - a.daysSinceLastVisit;
      });
    },

    async getClientArcoExport(clientId: string): Promise<ClientArcoExport | null> {
      const cleanId = clientId.trim();
      if (!cleanId) return null;
      const supabase = getClient();
      const [clientRes, bookingsRes, consentsRes, programsRes, stampsRes, settingsRes] =
        await Promise.all([
          supabase.from('clients').select('*').eq('id', cleanId).maybeSingle(),
          supabase.from('bookings').select('*').eq('client_id', cleanId),
          supabase.from('consents').select('*').eq('client_id', cleanId),
          supabase.from('loyalty_programs').select('*').eq('is_active', true).limit(1),
          supabase.from('loyalty_stamps').select('*').eq('client_id', cleanId),
          supabase
            .from('salon_settings')
            .select('privacy_policy_version')
            .eq('id', 'default')
            .maybeSingle(),
        ]);

      if (!clientRes.data) return null;

      const client = mapClientRow(clientRes.data);
      const bookingRows = bookingsRes.data ?? [];
      const bookingIds = bookingRows.map((row) => row.id);
      const activeProgramRow = (programsRes.data ?? [])[0] ?? null;
      const activeProgram = activeProgramRow ? mapLoyaltyProgramRow(activeProgramRow) : null;

      const [splitsRes, rewardServiceRes] = await Promise.all([
        bookingIds.length > 0
          ? supabase.from('payment_splits').select('*').in('booking_id', bookingIds)
          : Promise.resolve({ data: [] as Tables['payment_splits']['Row'][] }),
        activeProgram?.rewardServiceId
          ? supabase
              .from('services')
              .select('name')
              .eq('id', activeProgram.rewardServiceId)
              .maybeSingle()
          : Promise.resolve({ data: null }),
      ]);

      const bookings = bookingRows.map((row) => ({
        id: row.id,
        bookingCode: row.booking_code,
        serviceId: row.service_id,
        extraServiceIds: Array.isArray(row.extra_service_ids)
          ? row.extra_service_ids.filter((id): id is string => typeof id === 'string')
          : [],
        staffId: row.staff_id,
        startAt: row.start_at,
        endAt: row.end_at,
        status: row.status,
        source: row.source,
        subtotalCents: row.subtotal_cents,
        discountCents: row.discount_cents,
        totalPriceCents: row.total_price_cents,
        depositAmountCents: row.deposit_amount_cents,
        clientNotes: row.client_notes,
        createdAt: row.created_at,
      }));
      const consents = (consentsRes.data ?? []).map(mapConsentRow);
      const stamps = (stampsRes.data ?? []).map(mapLoyaltyStampRow);
      const loyaltySummary = activeProgram
        ? PublicLoyaltySummarySchema.parse(
            computeClientLoyaltySummary(
              activeProgram,
              stamps,
              client.id,
              rewardServiceRes.data?.name ?? null,
            ),
          )
        : null;
      const paymentSplits = (splitsRes.data ?? []).map(mapPaymentSplitRow);

      return {
        exportedAt: clock.now().toISOString(),
        privacyPolicyVersion: settingsRes.data?.privacy_policy_version ?? '2026-11',
        client,
        bookings,
        consents,
        loyaltySummary,
        paymentSplits,
      };
    },

    async updateClientNotes(params: UpdateClientNotesInput): Promise<ClientProfile> {
      const supabase = getClient();
      const patch: Tables['clients']['Update'] = {
        updated_at: clock.now().toISOString(),
      };
      if (params.fullName !== undefined) {
        const trimmedName = params.fullName.trim();
        if (trimmedName.length < 2) {
          throw new PolicyError('INVALID_CLIENT_NAME', 'Escribe el nombre completo.');
        }
        patch.full_name = trimmedName;
      }
      if (params.phone !== undefined) {
        const normalizedPhone = normalizePhoneE164(params.phone);
        const digits = normalizedPhone.replace(/\D/g, '');
        if (!normalizedPhone.startsWith('+') || digits.length < 8 || digits.length > 15) {
          throw new PolicyError('INVALID_PHONE', 'Escribe un WhatsApp válido de 10 dígitos.');
        }
        const candidates = new Set<string>([normalizedPhone]);
        const mx10 = /^\+52(\d{10})$/.exec(normalizedPhone);
        if (mx10) candidates.add(`+521${mx10[1]}`);
        const mx11 = /^\+521(\d{10})$/.exec(normalizedPhone);
        if (mx11) candidates.add(`+52${mx11[1]}`);

        const dupRes = await supabase
          .from('clients')
          .select('id')
          .in('phone_e164', Array.from(candidates))
          .neq('id', params.clientId)
          .limit(1);
        if ((dupRes.data ?? []).length > 0) {
          throw new PolicyError(
            'CLIENT_EXISTS',
            'Ya existe otra clienta registrada con ese WhatsApp.',
          );
        }
        patch.phone_e164 = normalizedPhone;
      }
      if (params.notes !== undefined) patch.notes = params.notes;
      if (params.birthday !== undefined) patch.birthday = params.birthday;
      if (params.email !== undefined) patch.email = params.email;
      if (params.instagramHandle !== undefined) {
        patch.instagram_handle = normalizeInstagramHandle(params.instagramHandle) ?? null;
      }

      const { data, error } = await supabase
        .from('clients')
        .update(patch)
        .eq('id', params.clientId)
        .select('*')
        .single();
      if (error || !data) {
        if (error?.code === '23505') {
          throw new PolicyError(
            'CLIENT_EXISTS',
            'Ya existe otra clienta registrada con ese WhatsApp.',
          );
        }
        throw new PolicyError('CLIENT_NOT_FOUND', 'Clienta no encontrada.');
      }
      return mapClientRow(data);
    },

    async deleteClientProfile(clientId: string): Promise<ClientProfile> {
      const cleanId = clientId.trim();
      if (!cleanId) {
        throw new PolicyError('CLIENT_NOT_FOUND', 'Clienta no encontrada.');
      }
      const supabase = getClient();
      const [clientRes, bookingsRes, redemptionsRes, packagesRes] = await Promise.all([
        supabase.from('clients').select('*').eq('id', cleanId).maybeSingle(),
        supabase.from('bookings').select('id').eq('client_id', cleanId).limit(1),
        supabase.from('coupon_redemptions').select('id').eq('client_id', cleanId).limit(1),
        supabase.from('client_packages').select('id').eq('client_id', cleanId).limit(1),
      ]);
      if (!clientRes.data) {
        throw new PolicyError('CLIENT_NOT_FOUND', 'Clienta no encontrada.');
      }
      if (
        (bookingsRes.data ?? []).length > 0 ||
        (redemptionsRes.data ?? []).length > 0 ||
        (packagesRes.data ?? []).length > 0
      ) {
        throw new PolicyError(
          'CLIENT_HAS_HISTORY',
          'No se puede eliminar esta clienta porque ya tiene citas o paquetes registrados.',
        );
      }
      const deletedRes = await supabase
        .from('clients')
        .delete()
        .eq('id', cleanId)
        .select('*')
        .maybeSingle();
      if (deletedRes.error) {
        if (deletedRes.error.code === '23503' || deletedRes.error.code === '23001') {
          throw new PolicyError(
            'CLIENT_HAS_HISTORY',
            'No se puede eliminar esta clienta porque ya tiene citas o paquetes registrados.',
          );
        }
        throw new PolicyError(
          'CLIENT_DELETE_FAILED',
          humanizeError(deletedRes.error.message, 'No se pudo eliminar la clienta.'),
        );
      }
      if (!deletedRes.data) {
        throw new PolicyError('CLIENT_NOT_FOUND', 'Clienta no encontrada.');
      }
      return mapClientRow(deletedRes.data);
    },

    async addWaitlistEntry(
      input: Omit<WaitlistEntry, 'id' | 'status' | 'notifiedAt' | 'createdAt'>,
    ): Promise<WaitlistEntry> {
      const supabase = getClient();
      const { data, error } = await supabase
        .from('waitlist_entries')
        .insert({
          service_id: input.serviceId,
          preferred_staff_id: input.preferredStaffId,
          desired_date: input.desiredDate,
          preferred_window: input.preferredWindow,
          client_name: input.clientName,
          client_phone_e164: normalizePhoneE164(input.clientPhoneE164),
          client_email: input.clientEmail,
          notes: input.notes,
          status: 'waiting',
        })
        .select('*')
        .single();
      if (error || !data) {
        throw new PolicyError(
          'WAITLIST_CREATE_FAILED',
          humanizeError(error?.message, 'No se pudo registrar en lista de espera.'),
        );
      }
      return mapWaitlistRow(data);
    },

    async updateWaitlistStatus(
      id: string,
      status: WaitlistEntry['status'],
    ): Promise<WaitlistEntry> {
      const supabase = getClient();
      const patch: Tables['waitlist_entries']['Update'] = { status };
      if (status === 'notified') {
        patch.notified_at = clock.now().toISOString();
      }
      const { data, error } = await supabase
        .from('waitlist_entries')
        .update(patch)
        .eq('id', id)
        .select('*')
        .single();
      if (error || !data) {
        throw new PolicyError('WAITLIST_NOT_FOUND', 'Registro no encontrado.');
      }
      return mapWaitlistRow(data);
    },

    async submitBookingReview(params: SubmitReviewInput): Promise<BookingReview> {
      const supabase = getClient();
      const bookingRes = await supabase
        .from('bookings')
        .select('id, client_id, staff_id, status, end_at')
        .eq('manage_token', params.manageToken)
        .maybeSingle();
      if (!bookingRes.data || isManageLinkExpired(bookingRes.data.end_at, clock.nowMs())) {
        throw new PolicyError('BOOKING_NOT_FOUND', 'Cita no encontrada.');
      }
      if (
        bookingRes.data.status === 'canceled' ||
        bookingRes.data.status === 'no_show'
      ) {
        throw new PolicyError(
          'BOOKING_REVIEW_NOT_ALLOWED',
          'No se puede calificar una cita cancelada o con inasistencia.',
        );
      }
      const existing = await supabase
        .from('booking_reviews')
        .select('id, clicked_google_review')
        .eq('booking_id', bookingRes.data.id)
        .maybeSingle();

      const query = existing.data
        ? supabase
            .from('booking_reviews')
            .update({
              rating: params.rating,
              comment: params.comment,
              clicked_google_review:
                existing.data.clicked_google_review || Boolean(params.clickedGoogleReview),
            })
            .eq('id', existing.data.id)
            .select('*')
            .single()
        : supabase
            .from('booking_reviews')
            .insert({
              booking_id: bookingRes.data.id,
              client_id: bookingRes.data.client_id,
              staff_id: bookingRes.data.staff_id,
              rating: params.rating,
              comment: params.comment,
              clicked_google_review: Boolean(params.clickedGoogleReview),
            })
            .select('*')
            .single();

      const { data, error } = await query;
      if (error || !data) {
        throw new PolicyError(
          'REVIEW_SAVE_FAILED',
          humanizeError(error?.message, 'No se pudo guardar tu reseña.'),
        );
      }
      return mapReviewRow(data);
    },

    async upsertCoupon(
      input: Omit<Coupon, 'id' | 'usedCount' | 'createdAt'> & { id?: string },
    ): Promise<Coupon> {
      const supabase = getClient();
      const normalizedCode = input.code.trim().toUpperCase();
      const duplicateRes = await supabase
        .from('coupons')
        .select('id')
        .eq('code', normalizedCode)
        .maybeSingle();
      if (duplicateRes.data && duplicateRes.data.id !== input.id) {
        throw new PolicyError(
          'COUPON_CODE_EXISTS',
          'Ya existe otro cupón o tarjeta con ese código.',
        );
      }

      let resolvedRemainingBalance: number | null = null;
      if (input.kind === 'gift_card') {
        if (input.remainingBalanceCents !== undefined && input.remainingBalanceCents !== null) {
          resolvedRemainingBalance = Math.min(
            input.discountValue,
            Math.max(0, input.remainingBalanceCents),
          );
        } else if (input.id) {
          const existingCouponRes = await supabase
            .from('coupons')
            .select('remaining_balance_cents, discount_value')
            .eq('id', input.id)
            .maybeSingle();
          const currentBalance =
            existingCouponRes.data?.remaining_balance_cents ??
            existingCouponRes.data?.discount_value ??
            input.discountValue;
          resolvedRemainingBalance = Math.min(input.discountValue, Math.max(0, currentBalance));
        } else {
          resolvedRemainingBalance = input.discountValue;
        }
      }

      const payload = {
        code: normalizedCode,
        kind: input.kind,
        discount_type: input.discountType,
        discount_value: input.discountValue,
        remaining_balance_cents: resolvedRemainingBalance,
        max_uses: input.maxUses,
        min_subtotal_cents: input.minSubtotalCents,
        expires_at: input.expiresAt,
        recipient_name: input.recipientName,
        is_active: input.isActive,
      };
      const { data, error } = input.id
        ? await supabase
            .from('coupons')
            .update(payload)
            .eq('id', input.id)
            .select('*')
            .maybeSingle()
        : await supabase.from('coupons').insert(payload).select('*').single();

      if (error?.code === '23505') {
        throw new PolicyError(
          'COUPON_CODE_EXISTS',
          'Ya existe otro cupón o tarjeta con ese código.',
        );
      }
      if (!error && !data && input.id) {
        throw new PolicyError('COUPON_NOT_FOUND', 'Cupón no encontrado.');
      }
      if (error || !data) {
        throw new PolicyError(
          'COUPON_UPSERT_FAILED',
          humanizeError(error?.message, 'No se pudo guardar el cupón.'),
        );
      }
      return mapCouponRow(data);
    },

    async deleteCoupon(id: string): Promise<Coupon> {
      const cleanId = id.trim();
      if (!cleanId) {
        throw new PolicyError('COUPON_NOT_FOUND', 'Cupón no encontrado.');
      }
      const supabase = getClient();
      const existingRes = await supabase
        .from('coupons')
        .select('*')
        .eq('id', cleanId)
        .maybeSingle();
      if (!existingRes.data) {
        throw new PolicyError('COUPON_NOT_FOUND', 'Cupón no encontrado.');
      }
      const { error: redemptionsError } = await supabase
        .from('coupon_redemptions')
        .delete()
        .eq('coupon_id', cleanId);
      if (redemptionsError) {
        throw new PolicyError(
          'COUPON_DELETE_FAILED',
          humanizeError(redemptionsError.message, 'No se pudieron limpiar los canjes del cupón.'),
        );
      }
      const { error: deleteError } = await supabase
        .from('coupons')
        .delete()
        .eq('id', cleanId);
      if (deleteError) {
        throw new PolicyError(
          'COUPON_DELETE_FAILED',
          humanizeError(deleteError.message, 'No se pudo eliminar el cupón.'),
        );
      }
      return mapCouponRow(existingRes.data);
    },

    async adjustInventoryItem(
      params: AdjustInventoryInput,
    ): Promise<InventoryItem> {
      const supabase = getClient();
      const nowIso = clock.now().toISOString();
      if (params.newItem) {
        const { data, error } = await supabase
          .from('inventory_items')
          .insert({
            sku: params.newItem.sku || null,
            name: params.newItem.name,
            category: params.newItem.category,
            unit: params.newItem.unit,
            stock_quantity: params.newItem.stockQuantity,
            min_stock_alert: params.newItem.minStockAlert,
            cost_cents: params.newItem.costCents,
            retail_price_cents: params.newItem.retailPriceCents,
            is_for_retail: params.newItem.isForRetail,
            is_active: params.newItem.isActive,
            updated_at: nowIso,
          })
          .select('*')
          .single();
        if (error || !data) {
          throw new PolicyError(
            'INVENTORY_CREATE_FAILED',
            'No se pudo crear el producto.',
          );
        }
        return mapInventoryItemRow(data);
      }

      if (params.updateItem) {
        const patch = params.updateItem;
        const existingItemRes = await supabase
          .from('inventory_items')
          .select('id')
          .eq('id', patch.id)
          .maybeSingle();
        if (!existingItemRes.data) {
          throw new PolicyError('ITEM_NOT_FOUND', 'Producto no encontrado.');
        }
        const updatedItemRes = await supabase
          .from('inventory_items')
          .update({
            name: patch.name,
            category: patch.category,
            unit: patch.unit,
            min_stock_alert: patch.minStockAlert,
            cost_cents: patch.costCents,
            retail_price_cents: patch.retailPriceCents,
            is_for_retail: patch.isForRetail,
            updated_at: nowIso,
            ...(patch.sku !== undefined ? { sku: patch.sku || null } : {}),
            ...(patch.isActive !== undefined ? { is_active: patch.isActive } : {}),
          })
          .eq('id', patch.id)
          .select('*')
          .single();
        if (updatedItemRes.error || !updatedItemRes.data) {
          throw new PolicyError(
            'INVENTORY_UPDATE_FAILED',
            'No se pudieron guardar los cambios del producto.',
          );
        }
        return mapInventoryItemRow(updatedItemRes.data);
      }

      if (!params.itemId) {
        throw new PolicyError('ITEM_NOT_FOUND', 'Producto no encontrado.');
      }

      const delta = params.delta ?? 0;
      const reason = params.reason ?? 'adjustment';
      const notes = params.notes ?? '';
      const bookingId = params.bookingId ?? null;
      const createdBy = params.createdBy ?? 'Admin';

      const atomicRes = await supabase.rpc('adjust_inventory_item_atomic', {
        p_item_id: params.itemId,
        p_delta: delta,
        p_reason: reason,
        p_notes: notes,
        p_booking_id: bookingId,
        p_created_by: createdBy,
      });

      let updatedRow: Tables['inventory_items']['Row'] | null = null;
      if (
        !atomicRes.error &&
        isRecord(atomicRes.data) &&
        typeof atomicRes.data.id === 'string'
      ) {
        updatedRow = atomicRes.data as Tables['inventory_items']['Row'];
      } else if (atomicRes.error?.message?.includes('ITEM_NOT_FOUND')) {
        throw new PolicyError('ITEM_NOT_FOUND', 'Producto no encontrado.');
      } else {
        const existingRes = await supabase
          .from('inventory_items')
          .select('*')
          .eq('id', params.itemId)
          .maybeSingle();
        if (!existingRes.data) {
          throw new PolicyError('ITEM_NOT_FOUND', 'Producto no encontrado.');
        }

        const nextStock = Math.max(
          0,
          Number((Number(existingRes.data.stock_quantity) + delta).toFixed(2)),
        );
        const updatedRes = await supabase
          .from('inventory_items')
          .update({ stock_quantity: nextStock, updated_at: nowIso })
          .eq('id', params.itemId)
          .select('*')
          .single();
        if (updatedRes.error || !updatedRes.data) {
          throw new PolicyError(
            'INVENTORY_UPDATE_FAILED',
            humanizeError(updatedRes.error?.message, 'No se pudo ajustar el inventario.'),
          );
        }
        updatedRow = updatedRes.data;

        await supabase.from('inventory_movements').insert({
          item_id: params.itemId,
          delta,
          reason,
          notes,
          booking_id: bookingId,
          created_by: createdBy,
        });
      }

      if (
        !params.skipCashEntry &&
        reason === 'retail_sale' &&
        delta < 0 &&
        updatedRow.retail_price_cents > 0
      ) {
        const settings = await getSalonSettings();
        const retailCommissionPct = resolveCajaConfig(
          settings.landingContent,
        ).retailCommissionPercent;
        const qty = Math.abs(delta);
        const amountCents = Math.round(updatedRow.retail_price_cents * qty);
        await supabase.from('cash_register_entries').insert({
          booking_id: bookingId,
          staff_id: params.staffId ?? null,
          entry_type: 'product_sale',
          description: `Venta producto: ${updatedRow.name} (x${qty})`,
          amount_cents: amountCents,
          tip_cents: 0,
          commission_cents: Math.round((amountCents * retailCommissionPct) / 100),
          payment_method: params.paymentMethod ?? 'cash',
          occurred_at: nowIso,
          recorded_by: createdBy,
        });
      }

      return mapInventoryItemRow(updatedRow);
    },

  };
}

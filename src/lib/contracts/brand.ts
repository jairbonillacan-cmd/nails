import { z } from 'zod';
import { StarterServiceSchema } from './catalog';
import {
  BookingLayoutViewSchema,
  CornerStyleSchema,
  CurrencySchema,
  PaymentModeSchema,
  PublicPaletteSchema,
  RewardTypeSchema,
  ServiceModeSchema,
  SlotIntervalMinutesSchema,
  ThemeModePreferenceSchema,
} from './enums';
import {
  CentsNonNegativeSchema,
  isOptionalSafeHttpsUrl,
  NonEmptyIdSchema,
} from './primitives';

const OptionalSafeHttpsUrlSchema = z
  .string()
  .trim()
  .max(500)
  .refine(isOptionalSafeHttpsUrl, {
    message: 'Usa un enlace seguro que empiece con https://.',
  });

const LandingFaqItemSchema = z.object({
  id: z.string().trim().min(1).max(80),
  question: z.string().trim().min(1).max(240),
  answer: z.string().trim().min(1).max(1000),
});

const LandingSectionsSchema = z
  .object({
    showMarquee: z.boolean(),
    showHeroRating: z.boolean(),
    showMenu: z.boolean(),
    showCreations: z.boolean(),
    showReviews: z.boolean(),
    showTeam: z.boolean(),
    showConnect: z.boolean(),
    showFaq: z.boolean(),
    showVisit: z.boolean(),
    showMapEmbed: z.boolean(),
  })
  .partial();

const LandingGalleryModeSchema = z.enum(['mix', 'custom_only']);

const CAJA_DEFAULT_PERIODS = ['today', '7d', 'month', 'all'] as const;
export const CAJA_EXPENSE_CATEGORY_MAX = 12;

const CajaExpenseCategorySchema = z.string().trim().min(2).max(40);

const CajaCloseSummaryPrefsSchema = z.object({
  includeStaffBreakdown: z.boolean(),
  includeTips: z.boolean(),
  includePending: z.boolean(),
});

export const CajaConfigSchema = z
  .object({
    openingFloatCents: CentsNonNegativeSchema.max(10_000_000),
    expenseCategories: z
      .array(CajaExpenseCategorySchema)
      .max(CAJA_EXPENSE_CATEGORY_MAX)
      .refine(
        (items) =>
          new Set(items.map((item) => item.toLocaleLowerCase('es'))).size === items.length,
        { message: 'Las categorías de gasto no pueden repetirse.' },
      ),
    retailCommissionPercent: z.number().int().min(0).max(100),
    defaultPeriod: z.enum(CAJA_DEFAULT_PERIODS),
    closeSummary: CajaCloseSummaryPrefsSchema,
  })
  .strict();


export const LandingContentSchema = z.object({
  heroEyebrow: z.string().max(180),
  heroTitle: z.string().max(220),
  heroSubtitle: z.string().max(500),
  aboutTitle: z.string().max(220),
  aboutBody: z.string().max(1200),
  heroPrimaryCta: z.string().max(80).optional(),
  heroSecondaryCta: z.string().max(80).optional(),
  heroImageDesktopUrl: z.string().max(3_600_000).nullable().optional(),
  heroImageMobileUrl: z.string().max(3_600_000).nullable().optional(),
  marqueeItems: z.array(z.string().max(120)).max(8).optional(),
  menuTitle: z.string().max(120).optional(),
  menuBannerText: z.string().max(240).optional(),
  creationsTitle: z.string().max(160).optional(),
  creationsSubtitle: z.string().max(320).optional(),
  galleryMode: LandingGalleryModeSchema.optional(),
  reviewsTitle: z.string().max(160).optional(),
  reviewsSubtitle: z.string().max(320).optional(),
  teamTitle: z.string().max(160).optional(),
  teamSubtitle: z.string().max(320).optional(),
  connectTitle: z.string().max(120).optional(),
  connectSubtitle: z.string().max(320).optional(),
  faqTitle: z.string().max(160).optional(),
  faqSubtitle: z.string().max(320).optional(),
  customFaqs: z.array(LandingFaqItemSchema).max(12).optional(),
  visitTitle: z.string().max(120).optional(),
  visitHoursDays: z.string().max(120).optional(),
  visitHoursText: z.string().max(180).optional(),
  showBookingQr: z.boolean().optional(),
  touchUpDays: z.number().int().min(7).max(60).optional(),
  cajaConfig: CajaConfigSchema.optional().catch(undefined),
  sections: LandingSectionsSchema.optional(),
});

const LandingContentPatchSchema = z
  .object({
    heroEyebrow: z.string().max(180),
    heroTitle: z.string().max(220),
    heroSubtitle: z.string().max(500),
    aboutTitle: z.string().max(220),
    aboutBody: z.string().max(1200),
    heroPrimaryCta: z.string().max(80),
    heroSecondaryCta: z.string().max(80),
    heroImageDesktopUrl: z.string().max(3_600_000).nullable(),
    heroImageMobileUrl: z.string().max(3_600_000).nullable(),
    marqueeItems: z.array(z.string().max(120)).max(8),
    menuTitle: z.string().max(120),
    menuBannerText: z.string().max(240),
    creationsTitle: z.string().max(160),
    creationsSubtitle: z.string().max(320),
    galleryMode: LandingGalleryModeSchema,
    reviewsTitle: z.string().max(160),
    reviewsSubtitle: z.string().max(320),
    teamTitle: z.string().max(160),
    teamSubtitle: z.string().max(320),
    connectTitle: z.string().max(120),
    connectSubtitle: z.string().max(320),
    faqTitle: z.string().max(160),
    faqSubtitle: z.string().max(320),
    customFaqs: z.array(LandingFaqItemSchema).max(12),
    visitTitle: z.string().max(120),
    visitHoursDays: z.string().max(120),
    visitHoursText: z.string().max(180),
    showBookingQr: z.boolean(),
    touchUpDays: z.number().int().min(7).max(60),
    sections: LandingSectionsSchema,
  })
  .partial();

const LoyaltyProgramPatchSchema = z
  .object({
    id: NonEmptyIdSchema.optional(),
    isActive: z.boolean().optional(),
    name: z.string().trim().min(2).max(120).optional(),
    stampsRequired: z.number().int().min(1).max(30).optional(),
    rewardType: RewardTypeSchema.optional(),
    rewardServiceId: NonEmptyIdSchema.nullable().optional(),
    discountPercent: z.number().int().min(1).max(100).nullable().optional(),
    maxDiscountCents: CentsNonNegativeSchema.max(10_000_000).nullable().optional(),
    validDays: z.number().int().min(1).max(365).nullable().optional(),
  })
  .optional();

const CLABE_VALIDATION_ERROR =
  'La CLABE debe tener 18 dígitos. Revísala en tu app bancaria.';

function isValidOptionalMexicanClabe(value: string): boolean {
  const digitsOnly = value.replace(/\s+/g, '');
  if (!digitsOnly) return true;
  return /^\d{18}$/.test(digitsOnly);
}

const DepositClabeSchema = z
  .string()
  .max(40, CLABE_VALIDATION_ERROR)
  .refine(isValidOptionalMexicanClabe, {
    message: CLABE_VALIDATION_ERROR,
  });

export const BrandPatchSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    tagline: z.string().max(240),
    description: z.string().max(1000),
    logoUrl: z.string().max(3_600_000).nullable(),
    coverImageUrl: z.string().max(3_600_000).nullable(),
    address: z.string().max(240),
    city: z.string().max(120),
    mapsUrl: OptionalSafeHttpsUrlSchema,
    instagramHandle: z.string().max(120),
    instagramUrl: OptionalSafeHttpsUrlSchema,
    sisterStudioHandle: z.string().max(120),
    whatsappNumber: z.string().max(32),
    contactEmail: z.string().max(320).email().or(z.literal('')),
    timezone: z.string().min(1).max(80),

    brandAccentLight: z.string().max(32),
    brandAccentDark: z.string().max(32),
    defaultPublicMode: ThemeModePreferenceSchema,
    defaultAdminMode: ThemeModePreferenceSchema,
    cornerStyle: CornerStyleSchema,
    publicPalette: PublicPaletteSchema,
    defaultBookingLayout: BookingLayoutViewSchema,
    enabledBookingLayouts: z.array(BookingLayoutViewSchema).min(1).max(4),
    lockTimezone: z.boolean(),
    slotIntervalMinutes: SlotIntervalMinutesSchema,
    optimizeContinuousSlots: z.boolean(),
    enableSlotHold: z.boolean(),
    slotHoldMinutes: z.number().int().min(1).max(15),
    unpaidDepositExpireMinutes: z
      .number()
      .int()
      .refine(
        (val) => val === 0 || (val >= 15 && val <= 2880),
        'El límite debe ser 0 (desactivado) o entre 15 y 2880 minutos.',
      ),

    minBookingNoticeMinutes: z.number().int().min(0).max(10_080),
    maxBookingDaysAhead: z.number().int().min(1).max(365),
    minCancelHours: z.number().int().min(0).max(168),
    minRescheduleHours: z.number().int().min(0).max(168),
    cancellationPolicyText: z.string().max(1000),
    bookingInstructionsText: z.string().max(1000),

    paymentMode: PaymentModeSchema,
    depositBankName: z.string().max(120),
    depositAccountHolder: z.string().max(160),
    depositBeneficiary: z.string().max(160),
    depositClabe: DepositClabeSchema,
    depositAmountCents: CentsNonNegativeSchema.max(10_000_000),
    depositInstructions: z.string().max(1000),
    currency: CurrencySchema,

    serviceMode: ServiceModeSchema,
    businessType: z.string().max(120),
    teamSizeTier: z.string().max(60),
    onboardingCompleted: z.boolean(),
    soundAlertsEnabled: z.boolean(),
    lockPastBookings: z.boolean(),
    maxActiveBookingsPerClient: z.number().int().min(1).max(20),
    privacyPolicyVersion: z.string().trim().min(1).max(40),
    noShowDepositThreshold: z.number().int().min(0).max(10),
    ownerPinEnabled: z.boolean(),
    ownerPin: z.string().trim().min(4).max(6),
    currentOwnerPin: z.string().trim().max(12),
    clearOwnerPin: z.boolean(),

    landingContent: LandingContentPatchSchema,
    loyaltyProgram: LoyaltyProgramPatchSchema,

    whatsappBookingEnabled: z.boolean(),
    smsRemindersEnabled: z.boolean(),

    metaPixelId: z.string().max(120).nullable(),
    ga4MeasurementId: z.string().max(120).nullable(),
    googleReviewUrl: OptionalSafeHttpsUrlSchema.nullable(),
    defaultCommissionPercent: z.number().min(0).max(100),
  })
  .partial();

export const GalleryItemInputSchema = z.object({
  id: NonEmptyIdSchema.optional(),
  title: z.string().trim().min(1).max(120),
  caption: z.string().max(400).default(''),
  category: z.string().max(80).default('Gel'),
  imageUrl: z.string().min(1).max(3_600_000),
  serviceId: NonEmptyIdSchema.nullable().default(null),
  isFeatured: z.boolean().default(true),
});

export const OnboardingPostSchema = z.object({
  businessType: z.string().trim().min(1).max(120).optional(),
  teamSizeTier: z.string().trim().min(1).max(60).optional(),
  salonName: z.string().trim().min(2, 'Nombre del estudio muy corto').max(120).optional(),
  serviceMode: ServiceModeSchema.optional(),
  address: z.string().trim().max(240).optional(),
  soundAlertsEnabled: z.boolean().optional(),
  onboardingCompleted: z.boolean().optional(),
  starterService: StarterServiceSchema.optional(),
});

export const ReportPeriodSchema = z.enum([
  'today',
  '7d',
  '30d',
  '90d',
  'month',
  'last_month',
  'custom',
  'all',
]);

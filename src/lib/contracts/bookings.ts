import { z } from 'zod';
import {
  BookingStatusSchema,
  PaymentMethodSchema,
  PaymentSplitMethodSchema,
  PreferredWindowSchema,
  ProofDeliveryMethodSchema,
  RatingSchema,
} from './enums';
import {
  CentsNonNegativeSchema,
  ClientContactFieldsSchema,
  createDepositProofInputSchema,
  createPublicMediaUrlSchema,
  DateKeySchema,
  NonEmptyIdSchema,
  OptionalEmailSchema,
} from './primitives';

export const PublicCreateBookingSchema = z.object({
  serviceId: NonEmptyIdSchema,
  extraServiceIds: z.array(NonEmptyIdSchema).max(8).default([]),
  addonIds: z.array(NonEmptyIdSchema).max(30).default([]),
  staffId: z.string().max(128).nullable().optional(),
  startAt: NonEmptyIdSchema,
  ...ClientContactFieldsSchema.shape,
  clientNotes: z.string().max(1000).optional(),
  inspoPhotoUrl: createPublicMediaUrlSchema('inspo').optional().nullable(),
  paymentProofUrl: createDepositProofInputSchema().optional().nullable(),
  proofDeliveryMethod: ProofDeliveryMethodSchema.optional(),
  couponCode: z.string().max(40).optional().nullable(),
  sessionToken: z.string().max(256).optional().nullable(),
  holdId: NonEmptyIdSchema.optional().nullable(),
  waitlistOfferToken: z.string().trim().min(6).max(120).optional().nullable(),
  redeemClientPackageId: NonEmptyIdSchema.optional().nullable(),
  turnstileToken: z.string().trim().max(2048).optional().nullable(),
  utmSource: z.string().max(80).optional().nullable(),
  utmMedium: z.string().max(80).optional().nullable(),
  utmCampaign: z.string().max(80).optional().nullable(),
  privacyConsentAccepted: z.boolean(),
  marketingOptIn: z.boolean().default(false),
});

export const AdminCreateBookingSchema = z.object({
  serviceId: NonEmptyIdSchema,
  extraServiceIds: z.array(NonEmptyIdSchema).max(8).default([]),
  addonIds: z.array(NonEmptyIdSchema).max(30).default([]),
  staffId: z.string().max(128).nullable().optional(),
  startAt: NonEmptyIdSchema,
  ...ClientContactFieldsSchema.shape,
  clientNotes: z.string().max(1000).optional(),
  internalNotes: z.string().max(1000).optional(),
  inspoPhotoUrl: z.string().max(2_500_000).optional().nullable(),
  paymentProofUrl: z.string().max(2_500_000).optional().nullable(),
  proofDeliveryMethod: ProofDeliveryMethodSchema.optional(),
  customDurationMinutes: z.number().int().min(15).max(480).optional().nullable(),
  customPriceCents: CentsNonNegativeSchema.max(10_000_000).optional().nullable(),
  notifyEmail: z.boolean().optional(),
  notifyWhatsapp: z.boolean().optional(),
  couponCode: z.string().max(40).optional().nullable(),
  source: z.enum(['manual', 'walk_in']).default('manual'),
  forceConfirmed: z.boolean().default(true),
  ownerPin: z.string().max(12).optional(),
  recurrence: z
    .object({
      intervalWeeks: z.union([z.literal(2), z.literal(3), z.literal(4)]),
      count: z.number().int().min(2).max(6),
    })
    .optional(),
});

export const ManageBookingPatchSchema = z.object({
  action: z.enum([
    'cancel',
    'reschedule',
    'upload_proof',
    'confirm_attendance',
    'create_checkout',
  ]),
  reason: z.string().max(400).optional(),
  newStartAt: z.string().max(64).optional(),
  newStaffId: z.string().max(128).optional(),
  paymentProofUrl: createDepositProofInputSchema().optional(),
  speiTrackingKey: z
    .string()
    .trim()
    .max(48)
    .refine((value) => !/[<>]/.test(value), 'Clave de rastreo inválida.')
    .optional(),
});

export const SubmitReviewSchema = z.object({
  rating: RatingSchema,
  comment: z.string().max(600).default(''),
  clickedGoogleReview: z.boolean().optional(),
});

export const BookingActivityQuerySchema = z.object({
  bookingId: NonEmptyIdSchema,
});

export const SendReminderSchema = z.object({
  action: z.literal('send_reminder'),
  bookingId: NonEmptyIdSchema,
  channel: z.enum(['whatsapp', 'email', 'both']).default('whatsapp'),
});

export const RequestRescheduleSchema = z.object({
  action: z.literal('request_reschedule'),
  bookingId: NonEmptyIdSchema,
  note: z.string().trim().max(400).optional(),
});

export const AdminRescheduleBookingSchema = z.object({
  action: z.literal('reschedule_admin'),
  bookingId: NonEmptyIdSchema,
  startAt: NonEmptyIdSchema,
  staffId: NonEmptyIdSchema.optional(),
  durationMinutes: z.number().int().min(15).max(480).optional(),
  reason: z.string().trim().max(300).optional(),
});

export const AdminRejectDepositSchema = z.object({
  action: z.literal('reject_deposit'),
  bookingId: NonEmptyIdSchema,
  reason: z.string().trim().max(300).optional(),
});

export const AdminCheckInBookingSchema = z.object({
  action: z.literal('check_in'),
  bookingId: NonEmptyIdSchema,
});

export const AdminAttachResultPhotoSchema = z.object({
  action: z.literal('attach_result_photo'),
  bookingId: NonEmptyIdSchema,
  resultPhotoUrl: createPublicMediaUrlSchema('inspo').nullable(),
  publishToGallery: z.boolean().optional(),
});

export const CheckoutSplitSchema = z.object({
  action: z.literal('checkout_split'),
  bookingId: NonEmptyIdSchema,
  splits: z
    .array(
      z.object({
        method: PaymentSplitMethodSchema,
        amountCents: CentsNonNegativeSchema.max(10_000_000),
        tipCents: CentsNonNegativeSchema.max(10_000_000).default(0),
        tipStaffId: NonEmptyIdSchema.nullable().optional(),
        reference: z.string().max(160).optional(),
      }),
    )
    .min(1)
    .max(10),
  extraItem: z
    .object({
      inventoryItemId: NonEmptyIdSchema,
      quantity: z.number().int().min(1).max(50),
    })
    .nullable()
    .optional(),
  markCompleted: z.boolean().default(true),
  redeemLoyaltyReward: z.boolean().optional(),
  redeemClientPackageId: NonEmptyIdSchema.nullable().optional(),
});

export const AdminPatchBookingStatusSchema = z.object({
  action: z.literal('update_status').optional(),
  bookingId: NonEmptyIdSchema,
  status: BookingStatusSchema,
  cancellationReason: z.string().max(400).optional(),
  internalNotes: z.string().max(1000).optional(),
  paymentMethod: PaymentMethodSchema.optional(),
  tipCents: CentsNonNegativeSchema.max(10_000_000).optional(),
  ownerPin: z.string().max(12).optional(),
});

export const CreateSlotHoldSchema = z.object({
  serviceId: NonEmptyIdSchema,
  extraServiceIds: z.array(NonEmptyIdSchema).max(8).default([]),
  addonIds: z.array(NonEmptyIdSchema).max(30).default([]),
  staffId: NonEmptyIdSchema,
  startAt: NonEmptyIdSchema,
  sessionToken: z.string().min(4).max(256).optional(),
  waitlistOfferToken: z.string().trim().max(120).optional().nullable(),
});

export const CreateWaitlistSchema = z.object({
  serviceId: NonEmptyIdSchema,
  preferredStaffId: z.string().max(128).nullable().optional(),
  desiredDate: DateKeySchema,
  preferredWindow: PreferredWindowSchema.default('any'),
  clientName: z.string().min(2).max(120),
  clientPhoneE164: z.string().min(8).max(32),
  clientEmail: OptionalEmailSchema,
  notes: z.string().max(400).default(''),
});

export const ValidateCouponSchema = z.object({
  code: NonEmptyIdSchema,
  subtotalCents: CentsNonNegativeSchema.max(
    5_000_000,
    'El subtotal excede el límite permitido para validación.',
  ),
});

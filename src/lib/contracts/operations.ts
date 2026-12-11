import { z } from 'zod';
import {
  CashEntryTypeSchema,
  CouponDiscountTypeSchema,
  CouponKindSchema,
  InventoryCategorySchema,
  InventoryMovementReasonSchema,
  NotificationChannelSchema,
  PaymentMethodSchema,
  WaitlistStatusSchema,
} from './enums';
import {
  CentsNonNegativeSchema,
  isAllowedWebPushEndpoint,
  NonEmptyIdSchema,
} from './primitives';

const CalendarConnectionPatchSchema = z
  .object({
    isConnected: z.boolean(),
    destinationCalendarId: z.string().trim().min(1).max(200),
    conflictCalendarIds: z.array(z.string().trim().min(1).max(200)).max(50),
    accountEmail: z.string().trim().email().max(200),
  })
  .partial()
  .strict();

const CashEntryInputSchema = z
  .object({
    bookingId: NonEmptyIdSchema.nullable().default(null),
    staffId: NonEmptyIdSchema.nullable().default(null),
    entryType: CashEntryTypeSchema,
    description: z.string().trim().min(1, 'Escribe una descripción').max(240),
    amountCents: z.number().int().min(-100_000_000).max(100_000_000),
    tipCents: CentsNonNegativeSchema.max(100_000_000).default(0),
    commissionCents: CentsNonNegativeSchema.max(100_000_000).optional(),
    paymentMethod: PaymentMethodSchema,
  })
  .strict();

const CashEntryPatchSchema = z
  .object({
    staffId: NonEmptyIdSchema.nullable(),
    entryType: CashEntryTypeSchema,
    description: z.string().trim().min(1, 'Escribe una descripción').max(240),
    amountCents: z.number().int().min(-100_000_000).max(100_000_000),
    tipCents: CentsNonNegativeSchema.max(100_000_000),
    commissionCents: CentsNonNegativeSchema.max(100_000_000),
    paymentMethod: PaymentMethodSchema,
  })
  .partial()
  .strict()
  .refine((val) => Object.keys(val).length > 0, {
    message: 'Modifica al menos un dato para guardar los cambios del movimiento.',
  });

const NewInventoryItemSchema = z
  .object({
    sku: z.string().trim().min(1).max(60),
    name: z.string().trim().min(2, 'Escribe un nombre para el producto').max(120),
    category: InventoryCategorySchema,
    unit: z.string().trim().min(1).max(40),
    stockQuantity: z.number().min(0).max(100_000),
    minStockAlert: z.number().min(0).max(100_000),
    costCents: CentsNonNegativeSchema.max(100_000_000),
    retailPriceCents: CentsNonNegativeSchema.max(100_000_000),
    isForRetail: z.boolean(),
    isActive: z.boolean().default(true),
  })
  .strict();

const UpdateInventoryItemSchema = z
  .object({
    id: NonEmptyIdSchema,
    sku: z.string().trim().min(1).max(60).optional(),
    name: z.string().trim().min(2, 'Escribe un nombre para el producto').max(120),
    category: InventoryCategorySchema,
    unit: z.string().trim().min(1).max(40),
    minStockAlert: z.number().min(0).max(100_000),
    costCents: CentsNonNegativeSchema.max(100_000_000),
    retailPriceCents: CentsNonNegativeSchema.max(100_000_000),
    isForRetail: z.boolean(),
    isActive: z.boolean().optional(),
  })
  .strict();

const InventoryActionDataSchema = z.union([
  z
    .object({
      newItem: NewInventoryItemSchema,
    })
    .strict(),
  z
    .object({
      updateItem: UpdateInventoryItemSchema,
    })
    .strict(),
  z
    .object({
      itemId: NonEmptyIdSchema,
      delta: z.number().min(-100_000).max(100_000),
      reason: InventoryMovementReasonSchema.default('adjustment'),
      notes: z.string().max(400).default(''),
      paymentMethod: PaymentMethodSchema.optional(),
      staffId: NonEmptyIdSchema.nullable().optional(),
    })
    .strict(),
]);

const CouponInputSchema = z
  .object({
    id: NonEmptyIdSchema.optional(),
    code: z.string().trim().min(2, 'Escribe un código válido').max(40),
    kind: CouponKindSchema,
    discountType: CouponDiscountTypeSchema,
    discountValue: z.number().int().positive().max(100_000_000),
    remainingBalanceCents: CentsNonNegativeSchema.max(100_000_000).nullable().default(null),
    maxUses: z.number().int().positive().max(100_000).nullable().default(null),
    minSubtotalCents: CentsNonNegativeSchema.max(100_000_000).default(0),
    expiresAt: z.string().max(64).nullable().default(null),
    recipientName: z.string().max(120).nullable().default(null),
    isActive: z.boolean().default(true),
    recordPayment: z.boolean().optional(),
    paymentMethod: PaymentMethodSchema.optional(),
    staffId: NonEmptyIdSchema.nullable().optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.discountType === 'percent' && val.discountValue > 100) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['discountValue'],
        message: 'El descuento porcentual debe estar entre 1% y 100%.',
      });
    }
    if (
      val.kind === 'gift_card' &&
      typeof val.remainingBalanceCents === 'number' &&
      val.remainingBalanceCents > val.discountValue
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['remainingBalanceCents'],
        message: 'El saldo disponible no puede superar el valor inicial de la tarjeta de regalo.',
      });
    }
  });

const WorkflowPatchSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    isEnabled: z.boolean(),
    channels: z.array(NotificationChannelSchema).max(3),
    offsetMinutes: z.number().int().min(-43_200).max(43_200),
    subjectTemplate: z.string().max(240),
    messageTemplate: z.string().max(1500),
  })
  .partial()
  .strict();

export const AdminOperationsPostSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('calendar'),
    staffId: NonEmptyIdSchema,
    patch: CalendarConnectionPatchSchema,
  }),
  z.object({
    kind: z.literal('cash'),
    data: CashEntryInputSchema,
  }),
  z.object({
    kind: z.literal('cash_update'),
    id: NonEmptyIdSchema,
    data: CashEntryPatchSchema,
  }),
  z.object({
    kind: z.literal('cash_delete'),
    id: NonEmptyIdSchema,
  }),
  z.object({
    kind: z.literal('inventory'),
    data: InventoryActionDataSchema,
  }),
  z.object({
    kind: z.literal('coupon'),
    data: CouponInputSchema,
  }),
  z.object({
    kind: z.literal('coupon_delete'),
    id: NonEmptyIdSchema,
  }),
  z.object({
    kind: z.literal('waitlist'),
    id: NonEmptyIdSchema,
    status: WaitlistStatusSchema,
  }),
  z.object({
    kind: z.literal('workflow'),
    id: NonEmptyIdSchema,
    patch: WorkflowPatchSchema,
  }),
  z.object({
    kind: z.literal('reset_client_data'),
    confirmationText: z.literal('BORRAR CLIENTAS'),
  }),
]);

export const AdminOperationsPatchSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('cash'),
    id: NonEmptyIdSchema,
    data: CashEntryPatchSchema,
  }),
]);

export const AdminOperationsDeleteQuerySchema = z.object({
  kind: z.enum(['coupon', 'cash']),
  id: NonEmptyIdSchema,
});

const WhatsAppTemplateTriggerKeySchema = z.enum([
  'booking_confirmed',
  'reminder_24h',
  'reminder_2h',
  'booking_rescheduled',
  'booking_canceled',
  'waitlist_offer',
  'deposit_rejected',
  'client_otp',
  'touchup_invite',
]);

export const AdminWhatsAppActionSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('update_template'),
      triggerKey: WhatsAppTemplateTriggerKeySchema,
      templateName: z
        .string()
        .trim()
        .min(2, 'Escribe un identificador válido para el mensaje preaprobado.')
        .max(120)
        .regex(
          /^[a-z0-9_]+$/,
          'Usa solo letras minúsculas, números y guion bajo.',
        )
        .optional(),
      isActive: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('sync_meta_templates'),
    })
    .strict(),
  z
    .object({
      action: z.literal('send_test'),
      toPhone: z
        .string()
        .trim()
        .min(10, 'Escribe un número de WhatsApp válido de al menos 10 dígitos.')
        .max(24),
    })
    .strict(),
]);

export const PushSubscriptionInputSchema = z
  .object({
    endpoint: z
      .string()
      .trim()
      .url('Endpoint de notificación inválido.')
      .max(1024)
      .refine(isAllowedWebPushEndpoint, {
        message: 'El endpoint de notificación debe pertenecer a un proveedor Web Push HTTPS válido.',
      }),
    keys: z
      .object({
        p256dh: z.string().trim().min(16).max(256),
        auth: z.string().trim().min(8).max(128),
      })
      .strict(),
  })
  .strict();

export const PushSubscriptionDeleteSchema = z
  .object({
    endpoint: z.string().trim().url().max(1024),
  })
  .strict();

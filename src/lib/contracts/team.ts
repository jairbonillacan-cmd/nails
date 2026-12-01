import { z } from 'zod';
import { AdminRoleSchema } from './enums';
import { NonEmptyIdSchema } from './primitives';

const AdminPasswordSchema = z
  .string()
  .max(128, 'La contraseña no puede tener más de 128 caracteres.')
  .refine(
    (value) => value.length === 0 || value.length >= 8,
    'La contraseña debe tener al menos 8 caracteres.',
  )
  .transform((value) => (value.length > 0 ? value : undefined))
  .optional();

const UpsertAdminUserSchema = z
  .object({
    id: NonEmptyIdSchema.optional(),
    email: z.string().trim().email('Correo electrónico inválido').max(160),
    fullName: z.string().trim().min(2, 'Escribe el nombre completo').max(120),
    role: AdminRoleSchema,
    staffMemberId: NonEmptyIdSchema.nullable().default(null),
    isActive: z.boolean().default(true),
    password: AdminPasswordSchema,
  })
  .strict();

const StaffNotificationEmailSchema = z
  .string()
  .trim()
  .max(254, 'El correo electrónico es demasiado largo.')
  .email('Escribe un correo electrónico válido.')
  .or(z.string().trim().length(0))
  .nullable()
  .optional()
  .transform((value) => {
    if (value === undefined) return undefined;
    const cleaned = (value ?? '').trim().toLowerCase();
    return cleaned.length > 0 ? cleaned : null;
  });

const UpsertStaffMemberSchema = z
  .object({
    id: NonEmptyIdSchema.optional(),
    name: z.string().trim().min(2, 'Escribe el nombre de la profesional').max(120),
    roleTitle: z.string().trim().max(120).optional(),
    bio: z.string().max(1000).optional(),
    avatarUrl: z.string().max(2_500_000).nullable().optional(),
    bookingSlug: z.string().trim().max(120).optional(),
    notificationEmail: StaffNotificationEmailSchema,
    commissionPercent: z.number().min(0).max(100).optional(),
    isActive: z.boolean().optional(),
    displayOrder: z.number().int().min(0).max(1000).optional(),
    serviceIds: z.array(NonEmptyIdSchema).max(100).optional(),
  })
  .strict();

export const AdminTeamPostSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('admin_user'),
    data: UpsertAdminUserSchema,
  }),
  z.object({
    kind: z.literal('staff'),
    data: UpsertStaffMemberSchema,
  }),
]);

export const DemoLoginSchema = z.object({
  email: z.string().trim().max(254).email(),
});

export const SupabaseLoginSchema = z.object({
  email: z.string().trim().max(254).email(),
  password: z.string().min(1).max(256),
});

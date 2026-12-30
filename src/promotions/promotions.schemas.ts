import { z } from 'zod';
import { PromotionStatus } from '../generated/prisma/client';

const campaignName = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .meta({ description: 'Nombre de la campaña', example: 'Promo Cyber Monday' });
const sellerId = z
  .number()
  .int()
  .positive()
  .meta({ description: 'Id del vendedor', example: 98421 });
const amount = z
  .number()
  .positive()
  .max(999_999_999_999.99)
  .meta({ description: 'Monto de la promoción', example: 15000 });
const typeMoney = z
  .string()
  .trim()
  .toUpperCase()
  .regex(
    /^[A-Z]{3}$/,
    'typeMoney debe ser un código de moneda de 3 letras (ej: CLP)',
  );
const country = z
  .string()
  .trim()
  .toLowerCase()
  .min(2)
  .max(60)
  .meta({ description: 'País (se normaliza a minúsculas)', example: 'chile' });
const finishAt = z.coerce.date().meta({
  description: 'Fecha/hora de término (ISO-8601)',
  example: '2027-06-10T14:30:00Z',
});

const futureDate = (date: Date) => date.getTime() > Date.now();

export const promotionStatusSchema = z.enum(PromotionStatus);

export const createPromotionSchema = z.object({
  campaignName,
  sellerId,
  amount,
  typeMoney,
  country,
  finishAt: finishAt.refine(futureDate, 'finishAt debe ser una fecha futura'),
  status: z
    .enum([PromotionStatus.DRAFT, PromotionStatus.ACTIVE])
    .default(PromotionStatus.ACTIVE)
    .meta({ description: 'Estado inicial (por defecto ACTIVE)' }),
});
export type CreatePromotionDto = z.infer<typeof createPromotionSchema>;

export const updatePromotionSchema = createPromotionSchema
  .omit({ status: true })
  .partial()
  .refine(
    (value) => Object.keys(value).length > 0,
    'Debe enviar al menos un campo para actualizar',
  );
export type UpdatePromotionDto = z.infer<typeof updatePromotionSchema>;

/** Forma de los registros de referencia (prisma/data/promotions.seed.json). */
export const importPromotionSchema = z.object({
  id: z
    .number()
    .int()
    .positive()
    .optional()
    .meta({ description: 'Si viene, se hace upsert por id', example: 1 }),
  campaignName,
  sellerId,
  amount,
  status: promotionStatusSchema.default(PromotionStatus.ACTIVE),
  createdAt: z.coerce.date().optional(),
  finishAt,
  typeMoney,
  country,
});
export type ImportPromotionDto = z.infer<typeof importPromotionSchema>;

export const importPromotionsSchema = z
  .array(importPromotionSchema)
  .min(1)
  .max(1000);
export type ImportPromotionsDto = z.infer<typeof importPromotionsSchema>;

export const listPromotionsQuerySchema = z.object({
  status: promotionStatusSchema.optional(),
  country: country.optional(),
  sellerId: z.coerce.number().int().positive().optional(),
  page: z.coerce.number().int().min(1).default(1).meta({ example: 1 }),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(100)
    .default(20)
    .meta({ example: 20 }),
});
export type ListPromotionsQuery = z.infer<typeof listPromotionsQuerySchema>;

export const idParamSchema = z.coerce
  .number()
  .int()
  .positive()
  .meta({ description: 'Id de la promoción', example: 1 });

export const transitionActions = [
  'activate',
  'pause',
  'finish',
  'cancel',
] as const;
export type TransitionAction = (typeof transitionActions)[number];

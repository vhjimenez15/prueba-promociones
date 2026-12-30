import { z } from 'zod';
import {
  EventProcessingStatus,
  PromotionEventType,
} from '../generated/prisma/client';
import { promotionStatusSchema } from './promotions.schemas';

/**
 * Esquemas Zod de *respuesta*, usados solo para generar la documentación
 * OpenAPI (los de entrada se documentan solos desde @Body/@Query/@Param).
 */
export const promotionResponseSchema = z.object({
  id: z.int().positive().meta({ example: 1 }),
  campaignName: z.string().meta({ example: 'Promo Cyber Monday' }),
  sellerId: z.int().positive().meta({ example: 98421 }),
  amount: z.number().meta({ example: 15000 }),
  status: promotionStatusSchema.meta({ example: 'ACTIVE' }),
  typeMoney: z.string().meta({ example: 'CLP' }),
  country: z.string().meta({ example: 'chile' }),
  createdAt: z.iso.datetime().meta({ example: '2027-06-10T14:30:00.000Z' }),
  finishAt: z.iso.datetime().meta({ example: '2027-06-10T14:30:00.000Z' }),
  updatedAt: z.iso.datetime().meta({ example: '2027-06-10T14:30:00.000Z' }),
});

export const promotionListResponseSchema = z.object({
  data: z.array(promotionResponseSchema),
  meta: z.object({
    page: z.int().meta({ example: 1 }),
    limit: z.int().meta({ example: 20 }),
    total: z.int().meta({ example: 1 }),
    totalPages: z.int().meta({ example: 1 }),
  }),
});

export const promotionEventResponseSchema = z.object({
  id: z.int().positive().meta({ example: 7 }),
  promotionId: z.int().positive().meta({ example: 1 }),
  type: z.enum(PromotionEventType).meta({ example: 'ACTIVATED' }),
  payload: z.record(z.string(), z.unknown()).nullable(),
  jobId: z.string().nullable().meta({ example: 'event-7' }),
  status: z.enum(EventProcessingStatus).meta({ example: 'PROCESSED' }),
  error: z.string().nullable(),
  attempts: z.int().meta({ example: 1 }),
  createdAt: z.iso.datetime(),
  processedAt: z.iso.datetime().nullable(),
});

export const importResponseSchema = z.object({
  imported: z.int().meta({ example: 1 }),
  skippedDuplicates: z.int().meta({ example: 1 }),
  promotions: z.array(promotionResponseSchema),
});

export const queueStatsResponseSchema = z.object({
  waiting: z.int().meta({ example: 0 }),
  active: z.int().meta({ example: 0 }),
  delayed: z.int().meta({ example: 2 }),
  completed: z.int().meta({ example: 8 }),
  failed: z.int().meta({ example: 0 }),
});

export const redispatchResponseSchema = z.object({
  redispatched: z.int().meta({ example: 0 }),
});

export const errorResponseSchema = z.object({
  statusCode: z.int().meta({ example: 409 }),
  message: z.union([z.string(), z.array(z.string())]),
  error: z.string().optional().meta({ example: 'Conflict' }),
});

export { zodToOpenApi as toOpenApi } from '../config/openapi';

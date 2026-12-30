import type { PromotionEventType } from '../generated/prisma/client';

/** Nombre de la cola BullMQ que transporta los eventos de promociones. */
export const PROMOTIONS_QUEUE = 'promotion-events';

/** Nombres de job dentro de la cola. */
export const PromotionJob = {
  /** Procesa (despacha) un evento ya persistido en `promotion_events`. */
  RecordEvent: 'record-event',
  /** Job diferido que finaliza la promoción cuando llega `finishAt`. */
  FinishPromotion: 'finish-promotion',
} as const;

export type PromotionJobName = (typeof PromotionJob)[keyof typeof PromotionJob];

export interface RecordEventJobData {
  eventId: number;
  promotionId: number;
  type: PromotionEventType;
}

export interface FinishPromotionJobData {
  promotionId: number;
  /** ISO-8601 */
  finishAt: string;
}

export type PromotionJobData = RecordEventJobData | FinishPromotionJobData;

// BullMQ no permite ":" en ids personalizados.
export const finishJobId = (promotionId: number): string =>
  `promotion-${promotionId}-finish`;

export const eventJobId = (eventId: number): string => `event-${eventId}`;

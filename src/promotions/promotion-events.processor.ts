import { Logger } from '@nestjs/common';
import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Job, UnrecoverableError } from 'bullmq';
import {
  EventProcessingStatus,
  PromotionEventType,
  PromotionStatus,
} from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  FinishPromotionJobData,
  PROMOTIONS_QUEUE,
  PromotionJob,
  PromotionJobData,
  RecordEventJobData,
} from './promotions.constants';

/**
 * Consumidor de la cola `promotion-events`.
 *
 * - `record-event`: marca como procesado un evento persistido (aquí se
 *   engancharían integraciones: notificaciones, webhooks, analítica...).
 * - `finish-promotion`: job diferido que cierra la promoción al llegar
 *   `finishAt`, siempre que siga ACTIVE.
 */
@Processor(PROMOTIONS_QUEUE, { concurrency: 5 })
export class PromotionEventsProcessor extends WorkerHost {
  private readonly logger = new Logger(PromotionEventsProcessor.name);

  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async process(job: Job<PromotionJobData, unknown, string>): Promise<unknown> {
    switch (job.name) {
      case PromotionJob.RecordEvent:
        return this.handleRecordEvent(job as Job<RecordEventJobData>);
      case PromotionJob.FinishPromotion:
        return this.handleFinishPromotion(job as Job<FinishPromotionJobData>);
      default:
        throw new UnrecoverableError(`Job desconocido: ${job.name}`);
    }
  }

  private async handleRecordEvent(job: Job<RecordEventJobData>) {
    const { eventId, promotionId, type } = job.data;
    const event = await this.prisma.promotionEvent.findUnique({
      where: { id: eventId },
    });
    if (!event) {
      throw new UnrecoverableError(`Evento ${eventId} no existe`);
    }

    // Punto de extensión: side effects por tipo de evento.
    this.logger.log(
      `Promoción ${promotionId}: evento ${type} #${eventId} procesado`,
    );

    await this.prisma.promotionEvent.update({
      where: { id: eventId },
      data: {
        status: EventProcessingStatus.PROCESSED,
        processedAt: new Date(),
        attempts: job.attemptsMade + 1,
        error: null,
        jobId: job.id ?? event.jobId,
      },
    });
    return { eventId, status: EventProcessingStatus.PROCESSED };
  }

  private async handleFinishPromotion(job: Job<FinishPromotionJobData>) {
    const { promotionId } = job.data;
    const promotion = await this.prisma.promotion.findUnique({
      where: { id: promotionId },
    });
    if (!promotion) {
      this.logger.warn(`Promoción ${promotionId} ya no existe; se omite`);
      return { promotionId, skipped: 'not-found' };
    }
    if (promotion.status !== PromotionStatus.ACTIVE) {
      this.logger.log(
        `Promoción ${promotionId} está ${promotion.status}; no se finaliza`,
      );
      return { promotionId, skipped: promotion.status };
    }
    if (promotion.finishAt.getTime() > Date.now() + 1_000) {
      // finishAt se movió hacia el futuro y este job quedó obsoleto.
      this.logger.log(
        `Promoción ${promotionId} tiene finishAt futuro; job obsoleto`,
      );
      return { promotionId, skipped: 'rescheduled' };
    }

    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.promotion.update({
        where: { id: promotionId },
        data: { status: PromotionStatus.FINISHED },
      });
      await tx.promotionEvent.create({
        data: {
          promotionId,
          type: PromotionEventType.FINISHED,
          status: EventProcessingStatus.PROCESSED,
          processedAt: new Date(),
          attempts: job.attemptsMade + 1,
          jobId: job.id ?? null,
          payload: {
            source: 'scheduler',
            from: PromotionStatus.ACTIVE,
            to: PromotionStatus.FINISHED,
            finishAt: updated.finishAt.toISOString(),
          },
        },
      });
    });
    this.logger.log(`Promoción ${promotionId} finalizada automáticamente`);
    return { promotionId, status: PromotionStatus.FINISHED };
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job<PromotionJobData> | undefined, error: Error) {
    if (!job) {
      this.logger.error(`Job fallido sin referencia: ${error.message}`);
      return;
    }
    this.logger.error(
      `Job ${job.name} ${job.id} falló (intento ${job.attemptsMade}): ${error.message}`,
    );
    if (job.name !== PromotionJob.RecordEvent) return;
    const { eventId } = job.data as RecordEventJobData;
    await this.prisma.promotionEvent
      .update({
        where: { id: eventId },
        data: {
          status: EventProcessingStatus.FAILED,
          attempts: job.attemptsMade,
          error: error.message.slice(0, 1000),
        },
      })
      .catch(() => undefined);
  }
}

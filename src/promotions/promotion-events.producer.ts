import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import {
  eventJobId,
  finishJobId,
  FinishPromotionJobData,
  PROMOTIONS_QUEUE,
  PromotionJob,
  RecordEventJobData,
} from './promotions.constants';

/**
 * Productor: encola los jobs de eventos de promociones en BullMQ.
 */
@Injectable()
export class PromotionEventsProducer {
  private readonly logger = new Logger(PromotionEventsProducer.name);

  constructor(@InjectQueue(PROMOTIONS_QUEUE) private readonly queue: Queue) {}

  /** Encola el procesamiento de un evento ya persistido. Devuelve el jobId. */
  async enqueueEvent(data: RecordEventJobData): Promise<string> {
    const job = await this.queue.add(PromotionJob.RecordEvent, data, {
      jobId: eventJobId(data.eventId),
    });
    return job.id ?? eventJobId(data.eventId);
  }

  /**
   * Programa (o reprograma) el job diferido que finaliza la promoción al
   * llegar `finishAt`. Si ya existía uno, se reemplaza.
   */
  async scheduleFinish(promotionId: number, finishAt: Date): Promise<string> {
    await this.cancelFinish(promotionId);
    const delay = Math.max(0, finishAt.getTime() - Date.now());
    const data: FinishPromotionJobData = {
      promotionId,
      finishAt: finishAt.toISOString(),
    };
    const job = await this.queue.add(PromotionJob.FinishPromotion, data, {
      jobId: finishJobId(promotionId),
      delay,
    });
    this.logger.debug(
      `Finalización de promoción ${promotionId} programada en ${delay} ms`,
    );
    return job.id ?? finishJobId(promotionId);
  }

  /** Elimina el job de finalización pendiente, si existe. */
  async cancelFinish(promotionId: number): Promise<boolean> {
    const job = await this.queue.getJob(finishJobId(promotionId));
    if (!job) return false;
    try {
      await job.remove();
      return true;
    } catch (error) {
      // Un job activo (bloqueado) no puede eliminarse; el processor lo ignorará
      // porque la promoción ya no estará ACTIVE.
      this.logger.warn(
        `No se pudo eliminar el job ${job.id}: ${(error as Error).message}`,
      );
      return false;
    }
  }

  getStats() {
    return this.queue.getJobCounts(
      'waiting',
      'active',
      'delayed',
      'completed',
      'failed',
    );
  }
}

import { beforeEach, describe, expect, it, jest } from '@jest/globals';

// Mock sin tipado estricto de argumentos para los dobles de Prisma y la cola.
const mockFn = () => jest.fn<(...args: any[]) => any>();
import { Test } from '@nestjs/testing';
import { Job, UnrecoverableError } from 'bullmq';
import {
  EventProcessingStatus,
  Prisma,
  PromotionEventType,
  PromotionStatus,
} from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PromotionEventsProcessor } from './promotion-events.processor';
import { PromotionJob, PromotionJobData } from './promotions.constants';

function job<T>(name: string, data: T, id = 'job-1'): Job<T, unknown, string> {
  return { id, name, data, attemptsMade: 0 } as unknown as Job<
    T,
    unknown,
    string
  >;
}

describe('PromotionEventsProcessor', () => {
  let processor: PromotionEventsProcessor;
  const tx = {
    promotion: { update: mockFn() },
    promotionEvent: { create: mockFn() },
  };
  const prisma = {
    $transaction: mockFn(),
    promotion: { findUnique: mockFn() },
    promotionEvent: { findUnique: mockFn(), update: mockFn() },
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    prisma.$transaction.mockImplementation((fn: (t: typeof tx) => unknown) =>
      fn(tx),
    );
    const module = await Test.createTestingModule({
      providers: [
        PromotionEventsProcessor,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();
    processor = module.get(PromotionEventsProcessor);
  });

  describe('record-event', () => {
    it('marca el evento como PROCESSED', async () => {
      prisma.promotionEvent.findUnique.mockResolvedValue({
        id: 10,
        jobId: null,
      });
      prisma.promotionEvent.update.mockResolvedValue(undefined);

      const result = await processor.process(
        job(PromotionJob.RecordEvent, {
          eventId: 10,
          promotionId: 1,
          type: PromotionEventType.CREATED,
        }),
      );

      expect(prisma.promotionEvent.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 10 },
          data: expect.objectContaining({
            status: EventProcessingStatus.PROCESSED,
            jobId: 'job-1',
          }),
        }),
      );
      expect(result).toEqual({ eventId: 10, status: 'PROCESSED' });
    });

    it('lanza UnrecoverableError si el evento no existe (sin reintentos)', async () => {
      prisma.promotionEvent.findUnique.mockResolvedValue(null);
      await expect(
        processor.process(
          job(PromotionJob.RecordEvent, {
            eventId: 404,
            promotionId: 1,
            type: PromotionEventType.CREATED,
          }),
        ),
      ).rejects.toBeInstanceOf(UnrecoverableError);
    });
  });

  describe('finish-promotion', () => {
    const data = { promotionId: 1, finishAt: new Date().toISOString() };

    it('finaliza una promoción ACTIVE vencida y registra el evento FINISHED', async () => {
      const finishAt = new Date(Date.now() - 5_000);
      prisma.promotion.findUnique.mockResolvedValue({
        id: 1,
        status: PromotionStatus.ACTIVE,
        finishAt,
        amount: new Prisma.Decimal(1),
      });
      tx.promotion.update.mockResolvedValue({ id: 1, finishAt });
      tx.promotionEvent.create.mockResolvedValue(undefined);

      const result = await processor.process(
        job(PromotionJob.FinishPromotion, data),
      );

      expect(tx.promotion.update).toHaveBeenCalledWith({
        where: { id: 1 },
        data: { status: PromotionStatus.FINISHED },
      });
      expect(tx.promotionEvent.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            type: PromotionEventType.FINISHED,
            status: EventProcessingStatus.PROCESSED,
          }),
        }),
      );
      expect(result).toEqual({ promotionId: 1, status: 'FINISHED' });
    });

    it('omite promociones que ya no están ACTIVE', async () => {
      prisma.promotion.findUnique.mockResolvedValue({
        id: 1,
        status: PromotionStatus.PAUSED,
        finishAt: new Date(Date.now() - 5_000),
      });
      const result = await processor.process(
        job(PromotionJob.FinishPromotion, data),
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(result).toEqual({ promotionId: 1, skipped: 'PAUSED' });
    });

    it('omite jobs obsoletos cuyo finishAt se movió al futuro', async () => {
      prisma.promotion.findUnique.mockResolvedValue({
        id: 1,
        status: PromotionStatus.ACTIVE,
        finishAt: new Date(Date.now() + 3600_000),
      });
      const result = await processor.process(
        job(PromotionJob.FinishPromotion, data),
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(result).toEqual({ promotionId: 1, skipped: 'rescheduled' });
    });
  });

  it('rechaza jobs desconocidos', async () => {
    await expect(
      processor.process(job('otro', {} as PromotionJobData)),
    ).rejects.toBeInstanceOf(UnrecoverableError);
  });
});

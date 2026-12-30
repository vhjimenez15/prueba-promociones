import { beforeEach, describe, expect, it, jest } from '@jest/globals';

// Mock sin tipado estricto de argumentos para los dobles de Prisma y la cola.
const mockFn = () => jest.fn<(...args: any[]) => any>();
import { ConflictException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  Prisma,
  Promotion,
  PromotionEvent,
  PromotionEventType,
  PromotionStatus,
} from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PromotionEventsProducer } from './promotion-events.producer';
import { PromotionsService } from './promotions.service';

const FUTURE = new Date(Date.now() + 60 * 60 * 1000);

function buildPromotion(overrides: Partial<Promotion> = {}): Promotion {
  return {
    id: 1,
    campaignName: 'Promo Cyber Monday',
    sellerId: 98421,
    amount: new Prisma.Decimal(15000),
    status: PromotionStatus.ACTIVE,
    typeMoney: 'CLP',
    country: 'chile',
    createdAt: new Date('2027-06-10T14:30:00'),
    finishAt: FUTURE,
    updatedAt: new Date(),
    ...overrides,
  };
}

function buildEvent(
  promotion: Promotion,
  type: PromotionEventType,
): PromotionEvent {
  return {
    id: 10,
    promotionId: promotion.id,
    type,
    payload: null,
    jobId: null,
    status: 'PENDING',
    error: null,
    attempts: 0,
    createdAt: new Date(),
    processedAt: null,
  };
}

describe('PromotionsService', () => {
  let service: PromotionsService;
  const tx = {
    promotion: { create: mockFn(), update: mockFn(), upsert: mockFn() },
    promotionEvent: { create: mockFn() },
  };
  const prisma = {
    $transaction: mockFn(),
    promotion: { findUnique: mockFn(), delete: mockFn() },
    promotionEvent: { update: mockFn(), findMany: mockFn() },
  };
  const producer = {
    enqueueEvent: mockFn(),
    scheduleFinish: mockFn(),
    cancelFinish: mockFn(),
    getStats: mockFn(),
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    prisma.$transaction.mockImplementation((arg: unknown) =>
      typeof arg === 'function'
        ? arg(tx)
        : Promise.all(arg as Promise<unknown>[]),
    );
    producer.enqueueEvent.mockResolvedValue('event-10');
    producer.scheduleFinish.mockResolvedValue('promotion-1-finish');
    producer.cancelFinish.mockResolvedValue(true);
    prisma.promotionEvent.update.mockResolvedValue(undefined);

    const module = await Test.createTestingModule({
      providers: [
        PromotionsService,
        { provide: PrismaService, useValue: prisma },
        { provide: PromotionEventsProducer, useValue: producer },
      ],
    }).compile();
    service = module.get(PromotionsService);
  });

  describe('create', () => {
    it('persiste la promoción + evento CREATED, encola el evento y programa la finalización', async () => {
      const promotion = buildPromotion();
      const event = buildEvent(promotion, PromotionEventType.CREATED);
      tx.promotion.create.mockResolvedValue(promotion);
      tx.promotionEvent.create.mockResolvedValue(event);

      const result = await service.create({
        campaignName: 'Promo Cyber Monday',
        sellerId: 98421,
        amount: 15000,
        typeMoney: 'CLP',
        country: 'chile',
        finishAt: FUTURE,
        status: PromotionStatus.ACTIVE,
      });

      expect(tx.promotionEvent.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            promotionId: 1,
            type: PromotionEventType.CREATED,
          }),
        }),
      );
      expect(producer.enqueueEvent).toHaveBeenCalledWith({
        eventId: 10,
        promotionId: 1,
        type: PromotionEventType.CREATED,
      });
      expect(prisma.promotionEvent.update).toHaveBeenCalledWith({
        where: { id: 10 },
        data: { jobId: 'event-10', error: null },
      });
      expect(producer.scheduleFinish).toHaveBeenCalledWith(1, FUTURE);
      expect(result.amount).toBe(15000);
      expect(result.status).toBe(PromotionStatus.ACTIVE);
    });

    it('no programa finalización cuando se crea en DRAFT', async () => {
      const promotion = buildPromotion({ status: PromotionStatus.DRAFT });
      tx.promotion.create.mockResolvedValue(promotion);
      tx.promotionEvent.create.mockResolvedValue(
        buildEvent(promotion, PromotionEventType.CREATED),
      );

      await service.create({
        campaignName: 'Draft',
        sellerId: 1,
        amount: 10,
        typeMoney: 'CLP',
        country: 'chile',
        finishAt: FUTURE,
        status: PromotionStatus.DRAFT,
      });

      expect(producer.scheduleFinish).not.toHaveBeenCalled();
      expect(producer.cancelFinish).toHaveBeenCalledWith(1);
    });
  });

  describe('findOne', () => {
    it('lanza 404 si no existe', async () => {
      prisma.promotion.findUnique.mockResolvedValue(null);
      await expect(service.findOne(99)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('transition', () => {
    it('ACTIVE -> pause emite PAUSED y cancela la finalización programada', async () => {
      const current = buildPromotion();
      const paused = buildPromotion({ status: PromotionStatus.PAUSED });
      prisma.promotion.findUnique.mockResolvedValue(current);
      tx.promotion.update.mockResolvedValue(paused);
      tx.promotionEvent.create.mockResolvedValue(
        buildEvent(paused, PromotionEventType.PAUSED),
      );

      const result = await service.transition(1, 'pause');

      expect(tx.promotion.update).toHaveBeenCalledWith({
        where: { id: 1 },
        data: { status: PromotionStatus.PAUSED },
      });
      expect(producer.cancelFinish).toHaveBeenCalledWith(1);
      expect(producer.scheduleFinish).not.toHaveBeenCalled();
      expect(result.status).toBe(PromotionStatus.PAUSED);
    });

    it('rechaza con 409 una transición inválida (FINISHED -> activate)', async () => {
      prisma.promotion.findUnique.mockResolvedValue(
        buildPromotion({ status: PromotionStatus.FINISHED }),
      );
      await expect(service.transition(1, 'activate')).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('rechaza activar una promoción cuyo finishAt ya pasó', async () => {
      prisma.promotion.findUnique.mockResolvedValue(
        buildPromotion({
          status: PromotionStatus.PAUSED,
          finishAt: new Date(Date.now() - 1000),
        }),
      );
      await expect(service.transition(1, 'activate')).rejects.toBeInstanceOf(
        ConflictException,
      );
    });
  });

  describe('update', () => {
    it('reprograma la finalización cuando cambia finishAt de una promoción ACTIVE', async () => {
      const current = buildPromotion();
      const newFinish = new Date(FUTURE.getTime() + 3600_000);
      const updated = buildPromotion({ finishAt: newFinish });
      prisma.promotion.findUnique.mockResolvedValue(current);
      tx.promotion.update.mockResolvedValue(updated);
      tx.promotionEvent.create.mockResolvedValue(
        buildEvent(updated, PromotionEventType.UPDATED),
      );

      await service.update(1, { finishAt: newFinish });

      expect(producer.scheduleFinish).toHaveBeenCalledWith(1, newFinish);
    });

    it('rechaza modificar una promoción CANCELLED', async () => {
      prisma.promotion.findUnique.mockResolvedValue(
        buildPromotion({ status: PromotionStatus.CANCELLED }),
      );
      await expect(
        service.update(1, { campaignName: 'x' }),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('publish (outbox)', () => {
    it('no falla la petición si la cola no está disponible: deja el evento PENDING con error', async () => {
      const promotion = buildPromotion();
      tx.promotion.create.mockResolvedValue(promotion);
      tx.promotionEvent.create.mockResolvedValue(
        buildEvent(promotion, PromotionEventType.CREATED),
      );
      producer.enqueueEvent.mockRejectedValue(new Error('redis down'));

      const result = await service.create({
        campaignName: 'Promo',
        sellerId: 1,
        amount: 10,
        typeMoney: 'CLP',
        country: 'chile',
        finishAt: FUTURE,
        status: PromotionStatus.ACTIVE,
      });

      expect(result.id).toBe(1);
      expect(prisma.promotionEvent.update).toHaveBeenCalledWith({
        where: { id: 10 },
        data: { error: 'enqueue: redis down' },
      });
    });

    it('redispatchPending re-encola los eventos PENDING sin jobId', async () => {
      const promotion = buildPromotion();
      prisma.promotionEvent.findMany.mockResolvedValue([
        buildEvent(promotion, PromotionEventType.CREATED),
      ]);

      const count = await service.redispatchPending();

      expect(count).toBe(1);
      expect(producer.enqueueEvent).toHaveBeenCalledWith({
        eventId: 10,
        promotionId: 1,
        type: PromotionEventType.CREATED,
      });
    });
  });

  describe('import', () => {
    it('deduplica por id (gana la última ocurrencia) y hace upsert', async () => {
      const promotion = buildPromotion();
      tx.promotion.upsert.mockResolvedValue(promotion);
      tx.promotionEvent.create.mockResolvedValue(
        buildEvent(promotion, PromotionEventType.CREATED),
      );
      (prisma as any).$executeRaw = mockFn().mockResolvedValue(1);

      const base = {
        campaignName: 'Promo Cyber Monday',
        sellerId: 98421,
        amount: 15000,
        status: PromotionStatus.ACTIVE,
        finishAt: FUTURE,
        typeMoney: 'CLP',
        country: 'chile',
      };
      const result = await service.import([
        { id: 1, ...base, amount: 1 },
        { id: 1, ...base },
      ]);

      expect(tx.promotion.upsert).toHaveBeenCalledTimes(1);
      expect(tx.promotion.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 1 },
          update: expect.objectContaining({ amount: 15000 }),
        }),
      );
      expect(result.imported).toBe(1);
      expect(result.skippedDuplicates).toBe(1);
      expect(producer.scheduleFinish).toHaveBeenCalledWith(1, FUTURE);
    });
  });

  describe('resyncFinishSchedules', () => {
    it('reprograma la finalización de todas las promociones ACTIVE', async () => {
      (prisma.promotion as any).findMany = mockFn().mockResolvedValue([
        buildPromotion({ id: 1 }),
        buildPromotion({ id: 2 }),
      ]);
      const count = await service.resyncFinishSchedules();
      expect(count).toBe(2);
      expect(producer.scheduleFinish).toHaveBeenCalledTimes(2);
    });
  });

  describe('remove', () => {
    it('elimina y cancela el job de finalización', async () => {
      prisma.promotion.findUnique.mockResolvedValue(buildPromotion());
      prisma.promotion.delete.mockResolvedValue(undefined);
      await service.remove(1);
      expect(prisma.promotion.delete).toHaveBeenCalledWith({
        where: { id: 1 },
      });
      expect(producer.cancelFinish).toHaveBeenCalledWith(1);
    });
  });
});

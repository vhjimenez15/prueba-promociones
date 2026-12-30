import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
} from '@nestjs/common';
import {
  EventProcessingStatus,
  Prisma,
  Promotion,
  PromotionEvent,
  PromotionEventType,
  PromotionStatus,
} from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PromotionEventsProducer } from './promotion-events.producer';
import { dedupeById } from './promotions.utils';
import {
  CreatePromotionDto,
  ImportPromotionsDto,
  ListPromotionsQuery,
  TransitionAction,
  UpdatePromotionDto,
} from './promotions.schemas';

export interface PromotionResponse {
  id: number;
  campaignName: string;
  sellerId: number;
  amount: number;
  status: PromotionStatus;
  typeMoney: string;
  country: string;
  createdAt: Date;
  finishAt: Date;
  updatedAt: Date;
}

interface Transition {
  from: readonly PromotionStatus[];
  to: PromotionStatus;
  event: PromotionEventType;
}

const TRANSITIONS: Record<TransitionAction, Transition> = {
  activate: {
    from: [PromotionStatus.DRAFT, PromotionStatus.PAUSED],
    to: PromotionStatus.ACTIVE,
    event: PromotionEventType.ACTIVATED,
  },
  pause: {
    from: [PromotionStatus.ACTIVE],
    to: PromotionStatus.PAUSED,
    event: PromotionEventType.PAUSED,
  },
  finish: {
    from: [PromotionStatus.ACTIVE, PromotionStatus.PAUSED],
    to: PromotionStatus.FINISHED,
    event: PromotionEventType.FINISHED,
  },
  cancel: {
    from: [
      PromotionStatus.DRAFT,
      PromotionStatus.ACTIVE,
      PromotionStatus.PAUSED,
    ],
    to: PromotionStatus.CANCELLED,
    event: PromotionEventType.CANCELLED,
  },
};

type Tx = Prisma.TransactionClient;

@Injectable()
export class PromotionsService implements OnApplicationBootstrap {
  private readonly logger = new Logger(PromotionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly producer: PromotionEventsProducer,
  ) {}

  async create(dto: CreatePromotionDto): Promise<PromotionResponse> {
    const { promotion, event } = await this.prisma.$transaction(async (tx) => {
      const promotion = await tx.promotion.create({ data: dto });
      const event = await this.recordEvent(
        tx,
        promotion,
        PromotionEventType.CREATED,
        { source: 'api' },
      );
      return { promotion, event };
    });
    await this.publish(event);
    await this.syncFinishSchedule(promotion);
    return this.toResponse(promotion);
  }

  async findAll(query: ListPromotionsQuery) {
    const where: Prisma.PromotionWhereInput = {
      status: query.status,
      country: query.country,
      sellerId: query.sellerId,
    };
    const skip = (query.page - 1) * query.limit;
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.promotion.count({ where }),
      this.prisma.promotion.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: query.limit,
      }),
    ]);
    return {
      data: rows.map((row) => this.toResponse(row)),
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
    };
  }

  async findOne(id: number): Promise<PromotionResponse> {
    return this.toResponse(await this.getOrFail(id));
  }

  async update(
    id: number,
    dto: UpdatePromotionDto,
  ): Promise<PromotionResponse> {
    const current = await this.getOrFail(id);
    if (this.isTerminal(current.status)) {
      throw new ConflictException(
        `La promoción ${id} está ${current.status} y no puede modificarse`,
      );
    }
    const { promotion, event } = await this.prisma.$transaction(async (tx) => {
      const promotion = await tx.promotion.update({
        where: { id },
        data: dto,
      });
      const event = await this.recordEvent(
        tx,
        promotion,
        PromotionEventType.UPDATED,
        { changes: dto },
      );
      return { promotion, event };
    });
    await this.publish(event);
    if (dto.finishAt && promotion.status === PromotionStatus.ACTIVE) {
      await this.syncFinishSchedule(promotion);
    }
    return this.toResponse(promotion);
  }

  async transition(
    id: number,
    action: TransitionAction,
  ): Promise<PromotionResponse> {
    const rule = TRANSITIONS[action];
    const current = await this.getOrFail(id);
    if (!rule.from.includes(current.status)) {
      throw new ConflictException(
        `No se puede aplicar "${action}" a una promoción en estado ${current.status}`,
      );
    }
    if (
      rule.to === PromotionStatus.ACTIVE &&
      current.finishAt.getTime() <= Date.now()
    ) {
      throw new ConflictException(
        `La promoción ${id} ya venció (finishAt ${current.finishAt.toISOString()}); actualice finishAt antes de activarla`,
      );
    }
    const { promotion, event } = await this.prisma.$transaction(async (tx) => {
      const promotion = await tx.promotion.update({
        where: { id },
        data: { status: rule.to },
      });
      const event = await this.recordEvent(tx, promotion, rule.event, {
        from: current.status,
        to: rule.to,
        source: 'api',
      });
      return { promotion, event };
    });
    await this.publish(event);
    await this.syncFinishSchedule(promotion);
    return this.toResponse(promotion);
  }

  async remove(id: number): Promise<void> {
    await this.getOrFail(id);
    await this.prisma.promotion.delete({ where: { id } });
    await this.producer.cancelFinish(id);
  }

  async findEvents(id: number): Promise<PromotionEvent[]> {
    await this.getOrFail(id);
    return this.prisma.promotionEvent.findMany({
      where: { promotionId: id },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * Importa registros con la forma de los datos de referencia.
   * Si el registro trae `id`, se hace upsert; si no, se crea.
   */
  async import(items: ImportPromotionsDto) {
    const unique = dedupeById(items);
    const results: { promotion: Promotion; event: PromotionEvent }[] = [];
    for (const item of unique) {
      const { id, ...data } = item;
      const result = await this.prisma.$transaction(async (tx) => {
        const promotion =
          id === undefined
            ? await tx.promotion.create({ data })
            : await tx.promotion.upsert({
                where: { id },
                create: { id, ...data },
                update: data,
              });
        const event = await this.recordEvent(
          tx,
          promotion,
          PromotionEventType.CREATED,
          { source: 'import' },
        );
        return { promotion, event };
      });
      results.push(result);
    }
    // Realinea la secuencia por si se insertaron ids explícitos.
    await this.prisma.$executeRaw`
      SELECT setval(
        pg_get_serial_sequence('promotions', 'id'),
        GREATEST((SELECT MAX(id) FROM promotions), 1)
      )`;
    for (const { promotion, event } of results) {
      await this.publish(event);
      await this.syncFinishSchedule(promotion);
    }
    return {
      imported: results.length,
      skippedDuplicates: items.length - unique.length,
      promotions: results.map(({ promotion }) => this.toResponse(promotion)),
    };
  }

  queueStats() {
    return this.producer.getStats();
  }

  // ---------------------------------------------------------------- helpers

  private async getOrFail(id: number): Promise<Promotion> {
    const promotion = await this.prisma.promotion.findUnique({ where: { id } });
    if (!promotion) {
      throw new NotFoundException(`Promoción ${id} no encontrada`);
    }
    return promotion;
  }

  private isTerminal(status: PromotionStatus): boolean {
    return (
      status === PromotionStatus.FINISHED ||
      status === PromotionStatus.CANCELLED
    );
  }

  /** Persiste el evento dentro de la transacción (patrón outbox). */
  private recordEvent(
    tx: Tx,
    promotion: Promotion,
    type: PromotionEventType,
    extra: Record<string, unknown> = {},
  ): Promise<PromotionEvent> {
    const payload: Prisma.InputJsonValue = JSON.parse(
      JSON.stringify({ ...extra, snapshot: this.toResponse(promotion) }),
    );
    return tx.promotionEvent.create({
      data: { promotionId: promotion.id, type, payload },
    });
  }

  /**
   * Encola el evento ya confirmado en BD y guarda el jobId.
   * Si la cola no está disponible, el evento queda PENDING sin jobId y se
   * reintenta en `redispatchPending()` (patrón outbox).
   */
  private async publish(event: PromotionEvent): Promise<void> {
    try {
      const jobId = await this.producer.enqueueEvent({
        eventId: event.id,
        promotionId: event.promotionId,
        type: event.type,
      });
      await this.prisma.promotionEvent.update({
        where: { id: event.id },
        data: { jobId, error: null },
      });
      this.logger.debug(
        `Evento ${event.type} #${event.id} encolado (job ${jobId})`,
      );
    } catch (error) {
      const message = (error as Error).message;
      this.logger.error(
        `No se pudo encolar el evento #${event.id}: ${message}`,
      );
      await this.prisma.promotionEvent
        .update({
          where: { id: event.id },
          data: { error: `enqueue: ${message}`.slice(0, 1000) },
        })
        .catch(() => undefined);
    }
  }

  /** Re-encola eventos PENDING que nunca llegaron a la cola. */
  async redispatchPending(): Promise<number> {
    const pending = await this.prisma.promotionEvent.findMany({
      where: { status: EventProcessingStatus.PENDING, jobId: null },
      orderBy: { createdAt: 'asc' },
      take: 500,
    });
    for (const event of pending) {
      await this.publish(event);
    }
    if (pending.length > 0) {
      this.logger.log(`Re-encolados ${pending.length} evento(s) pendientes`);
    }
    return pending.length;
  }

  /**
   * Garantiza que toda promoción ACTIVE tenga su job diferido de
   * finalización en la cola (por si Redis no estaba disponible al crearla).
   */
  async resyncFinishSchedules(): Promise<number> {
    const active = await this.prisma.promotion.findMany({
      where: { status: PromotionStatus.ACTIVE },
      orderBy: { finishAt: 'asc' },
      take: 1000,
    });
    for (const promotion of active) {
      await this.producer.scheduleFinish(promotion.id, promotion.finishAt);
    }
    if (active.length > 0) {
      this.logger.log(
        `Sincronizados ${active.length} job(s) de finalización de promociones ACTIVE`,
      );
    }
    return active.length;
  }

  async onApplicationBootstrap(): Promise<void> {
    await this.redispatchPending().catch((error: Error) =>
      this.logger.error(`Fallo al re-encolar pendientes: ${error.message}`),
    );
    await this.resyncFinishSchedules().catch((error: Error) =>
      this.logger.error(
        `Fallo al sincronizar finalizaciones: ${error.message}`,
      ),
    );
  }

  /** Mantiene el job diferido de finalización alineado con el estado. */
  private async syncFinishSchedule(promotion: Promotion): Promise<void> {
    if (promotion.status === PromotionStatus.ACTIVE) {
      await this.producer.scheduleFinish(promotion.id, promotion.finishAt);
    } else {
      await this.producer.cancelFinish(promotion.id);
    }
  }

  toResponse(promotion: Promotion): PromotionResponse {
    return {
      id: promotion.id,
      campaignName: promotion.campaignName,
      sellerId: promotion.sellerId,
      amount: Number(promotion.amount),
      status: promotion.status,
      typeMoney: promotion.typeMoney,
      country: promotion.country,
      createdAt: promotion.createdAt,
      finishAt: promotion.finishAt,
      updatedAt: promotion.updatedAt,
    };
  }
}

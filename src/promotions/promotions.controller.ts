import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { PromotionsService } from './promotions.service';
import {
  createPromotionSchema,
  idParamSchema,
  importPromotionsSchema,
  listPromotionsQuerySchema,
  updatePromotionSchema,
} from './promotions.schemas';
import type {
  CreatePromotionDto,
  ImportPromotionsDto,
  ListPromotionsQuery,
  UpdatePromotionDto,
} from './promotions.schemas';
import {
  errorResponseSchema,
  importResponseSchema,
  promotionEventResponseSchema,
  promotionListResponseSchema,
  promotionResponseSchema,
  queueStatsResponseSchema,
  redispatchResponseSchema,
  toOpenApi,
} from './promotions.openapi';
import { z } from 'zod';

const promotion = { schema: toOpenApi(promotionResponseSchema) };
const error = { schema: toOpenApi(errorResponseSchema) };

@ApiTags('promotions')
@ApiNotFoundResponse({ description: 'Promoción no encontrada', ...error })
@ApiBadRequestResponse({ description: 'Datos inválidos', ...error })
@Controller('promotions')
export class PromotionsController {
  constructor(private readonly promotions: PromotionsService) {}

  @Post()
  @ApiOperation({
    summary: 'Crear promoción',
    description:
      'Crea la promoción, registra el evento CREATED y lo encola. Si nace ACTIVE, programa su finalización automática en `finishAt`.',
  })
  @ApiCreatedResponse({ description: 'Promoción creada', ...promotion })
  create(@Body({ schema: createPromotionSchema }) dto: CreatePromotionDto) {
    return this.promotions.create(dto);
  }

  @Post('import')
  @ApiOperation({
    summary: 'Importar promociones (datos de referencia)',
    description:
      'Carga masiva con la misma forma que `prisma/data/promotions.seed.json`. Los registros con `id` se upsertean; ids repetidos en el lote se deduplican (gana el último).',
  })
  @ApiCreatedResponse({
    description: 'Resumen de la importación',
    schema: toOpenApi(importResponseSchema),
  })
  import(@Body({ schema: importPromotionsSchema }) items: ImportPromotionsDto) {
    return this.promotions.import(items);
  }

  @Get('queue/stats')
  @ApiTags('events')
  @ApiOperation({ summary: 'Contadores de la cola BullMQ' })
  @ApiOkResponse({ schema: toOpenApi(queueStatsResponseSchema) })
  queueStats() {
    return this.promotions.queueStats();
  }

  @Post('events/redispatch')
  @HttpCode(200)
  @ApiTags('events')
  @ApiOperation({
    summary: 'Re-encolar eventos pendientes',
    description:
      'Vuelve a encolar los eventos PENDING que no llegaron a la cola (por ejemplo, si Redis estaba caído). También se ejecuta al arrancar la app.',
  })
  @ApiOkResponse({ schema: toOpenApi(redispatchResponseSchema) })
  async redispatch() {
    return { redispatched: await this.promotions.redispatchPending() };
  }

  @Get()
  @ApiOperation({ summary: 'Listar promociones (paginado y con filtros)' })
  @ApiOkResponse({ schema: toOpenApi(promotionListResponseSchema) })
  findAll(
    @Query({ schema: listPromotionsQuerySchema }) query: ListPromotionsQuery,
  ) {
    return this.promotions.findAll(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Detalle de una promoción' })
  @ApiOkResponse(promotion)
  findOne(@Param('id', { schema: idParamSchema }) id: number) {
    return this.promotions.findOne(id);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Actualizar promoción',
    description:
      'Emite UPDATED. Si cambia `finishAt` en una promoción ACTIVE, se reprograma la finalización automática. No se puede modificar una FINISHED o CANCELLED.',
  })
  @ApiOkResponse(promotion)
  @ApiConflictResponse({
    description: 'Promoción en estado terminal',
    ...error,
  })
  update(
    @Param('id', { schema: idParamSchema }) id: number,
    @Body({ schema: updatePromotionSchema }) dto: UpdatePromotionDto,
  ) {
    return this.promotions.update(id, dto);
  }

  @Post(':id/activate')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Activar (DRAFT/PAUSED → ACTIVE)',
    description:
      'Emite ACTIVATED y programa el job diferido de finalización. Rechaza promociones con `finishAt` vencido.',
  })
  @ApiOkResponse(promotion)
  @ApiConflictResponse({ description: 'Transición inválida', ...error })
  activate(@Param('id', { schema: idParamSchema }) id: number) {
    return this.promotions.transition(id, 'activate');
  }

  @Post(':id/pause')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Pausar (ACTIVE → PAUSED)',
    description: 'Emite PAUSED y cancela la finalización programada.',
  })
  @ApiOkResponse(promotion)
  @ApiConflictResponse({ description: 'Transición inválida', ...error })
  pause(@Param('id', { schema: idParamSchema }) id: number) {
    return this.promotions.transition(id, 'pause');
  }

  @Post(':id/finish')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Finalizar manualmente (ACTIVE/PAUSED → FINISHED)',
  })
  @ApiOkResponse(promotion)
  @ApiConflictResponse({ description: 'Transición inválida', ...error })
  finish(@Param('id', { schema: idParamSchema }) id: number) {
    return this.promotions.transition(id, 'finish');
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @ApiOperation({ summary: 'Cancelar (DRAFT/ACTIVE/PAUSED → CANCELLED)' })
  @ApiOkResponse(promotion)
  @ApiConflictResponse({ description: 'Transición inválida', ...error })
  cancel(@Param('id', { schema: idParamSchema }) id: number) {
    return this.promotions.transition(id, 'cancel');
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Eliminar promoción',
    description:
      'Borra la promoción y sus eventos; cancela el job de finalización.',
  })
  @ApiNoContentResponse({ description: 'Eliminada' })
  async remove(@Param('id', { schema: idParamSchema }) id: number) {
    await this.promotions.remove(id);
  }

  @Get(':id/events')
  @ApiTags('events')
  @ApiOperation({ summary: 'Historial de eventos de una promoción' })
  @ApiOkResponse({
    schema: toOpenApi(z.array(promotionEventResponseSchema)),
  })
  findEvents(@Param('id', { schema: idParamSchema }) id: number) {
    return this.promotions.findEvents(id);
  }
}

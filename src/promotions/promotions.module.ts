import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { PROMOTIONS_QUEUE } from './promotions.constants';
import { PromotionsController } from './promotions.controller';
import { PromotionsService } from './promotions.service';
import { PromotionEventsProducer } from './promotion-events.producer';
import { PromotionEventsProcessor } from './promotion-events.processor';

@Module({
  imports: [
    BullModule.registerQueue({
      name: PROMOTIONS_QUEUE,
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 1_000 },
        removeOnComplete: { age: 24 * 3600, count: 1_000 },
        removeOnFail: { age: 7 * 24 * 3600 },
      },
    }),
  ],
  controllers: [PromotionsController],
  providers: [
    PromotionsService,
    PromotionEventsProducer,
    PromotionEventsProcessor,
  ],
  exports: [PromotionsService],
})
export class PromotionsModule {}

-- CreateEnum
CREATE TYPE "PromotionStatus" AS ENUM ('DRAFT', 'ACTIVE', 'PAUSED', 'FINISHED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PromotionEventType" AS ENUM ('CREATED', 'UPDATED', 'ACTIVATED', 'PAUSED', 'FINISHED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "EventProcessingStatus" AS ENUM ('PENDING', 'PROCESSED', 'FAILED');

-- CreateTable
CREATE TABLE "promotions" (
    "id" SERIAL NOT NULL,
    "campaign_name" VARCHAR(120) NOT NULL,
    "seller_id" INTEGER NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "status" "PromotionStatus" NOT NULL DEFAULT 'ACTIVE',
    "type_money" VARCHAR(3) NOT NULL,
    "country" VARCHAR(60) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finish_at" TIMESTAMP(3) NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "promotions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "promotion_events" (
    "id" SERIAL NOT NULL,
    "promotion_id" INTEGER NOT NULL,
    "type" "PromotionEventType" NOT NULL,
    "payload" JSONB,
    "job_id" TEXT,
    "status" "EventProcessingStatus" NOT NULL DEFAULT 'PENDING',
    "error" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMP(3),

    CONSTRAINT "promotion_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "promotions_seller_id_idx" ON "promotions"("seller_id");

-- CreateIndex
CREATE INDEX "promotions_status_idx" ON "promotions"("status");

-- CreateIndex
CREATE INDEX "promotions_finish_at_idx" ON "promotions"("finish_at");

-- CreateIndex
CREATE INDEX "promotion_events_promotion_id_created_at_idx" ON "promotion_events"("promotion_id", "created_at");

-- CreateIndex
CREATE INDEX "promotion_events_status_idx" ON "promotion_events"("status");

-- AddForeignKey
ALTER TABLE "promotion_events" ADD CONSTRAINT "promotion_events_promotion_id_fkey" FOREIGN KEY ("promotion_id") REFERENCES "promotions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

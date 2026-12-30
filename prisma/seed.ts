import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  EventProcessingStatus,
  PrismaClient,
  PromotionEventType,
} from '../src/generated/prisma/client';
import { importPromotionsSchema } from '../src/promotions/promotions.schemas';
import { dedupeById } from '../src/promotions/promotions.utils';

/**
 * Carga los datos de referencia (prisma/data/promotions.seed.json).
 * Los registros con `id` se upsertean, por lo que es idempotente y tolera
 * ids repetidos en el archivo.
 */
async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL no definida');
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });

  const file = join(__dirname, 'data', 'promotions.seed.json');
  const raw: unknown = JSON.parse(readFileSync(file, 'utf8'));
  const parsed = importPromotionsSchema.parse(raw);
  const items = dedupeById(parsed);

  let upserted = 0;
  for (const { id, ...data } of items) {
    await prisma.$transaction(async (tx) => {
      const promotion =
        id === undefined
          ? await tx.promotion.create({ data })
          : await tx.promotion.upsert({
              where: { id },
              create: { id, ...data },
              update: data,
            });
      await tx.promotionEvent.create({
        data: {
          promotionId: promotion.id,
          type: PromotionEventType.CREATED,
          status: EventProcessingStatus.PROCESSED,
          processedAt: new Date(),
          payload: { source: 'seed', file: 'prisma/data/promotions.seed.json' },
        },
      });
    });
    upserted += 1;
  }

  await prisma.$executeRaw`
    SELECT setval(
      pg_get_serial_sequence('promotions', 'id'),
      GREATEST((SELECT MAX(id) FROM promotions), 1)
    )`;

  console.log(
    `Seed completado: ${upserted} promoción(es) cargadas (${parsed.length} registro(s) en el archivo, ${parsed.length - items.length} duplicado(s) por id)`,
  );
  await prisma.$disconnect();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

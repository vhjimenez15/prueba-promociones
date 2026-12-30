import { Logger, StandardSchemaValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule, ObserveInstrument } from './app.module';
import { standardSchemaConverter } from './config/openapi';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    instrument: ObserveInstrument,
  });
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  app.enableShutdownHooks();

  const swaggerConfig = new DocumentBuilder()
    .setTitle('API de eventos de promociones')
    .setDescription(
      [
        'Gestión de promociones y de los eventos de su ciclo de vida.',
        '',
        'Cada cambio de estado persiste un evento en PostgreSQL y lo encola en BullMQ (Redis).',
        'Al activar una promoción se programa un job diferido que la pasa a FINISHED al llegar `finishAt`.',
        '',
        'Transiciones: `DRAFT → ACTIVE ⇄ PAUSED → FINISHED | CANCELLED`.',
      ].join('\n'),
    )
    .setVersion('1.0.0')
    .addTag('promotions', 'CRUD y transiciones de estado de promociones')
    .addTag('events', 'Historial de eventos y cola BullMQ')
    .build();
  const documentFactory = () =>
    SwaggerModule.createDocument(app, swaggerConfig, {
      standardSchemaConverter,
    });
  SwaggerModule.setup('docs', app, documentFactory, {
    jsonDocumentUrl: 'docs/openapi.json',
    yamlDocumentUrl: 'docs/openapi.yaml',
    swaggerOptions: {
      persistAuthorization: true,
      displayRequestDuration: true,
    },
  });

  const port = process.env.PORT ?? 3000;
  await app.listen(port);
  Logger.log(`API escuchando en http://localhost:${port}`, 'Bootstrap');
  Logger.log(`Swagger UI en http://localhost:${port}/docs`, 'Bootstrap');
}
void bootstrap();

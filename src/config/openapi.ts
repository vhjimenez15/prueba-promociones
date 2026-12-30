import { z } from 'zod';

type SchemaType = 'input' | 'output';

/**
 * Convierte un esquema Zod a JSON Schema compatible con OpenAPI 3.0.
 * `z.coerce.date()` / `z.date()` no tienen representación nativa en JSON
 * Schema, así que se documentan como `string` con formato `date-time`.
 */
export function zodToOpenApi(
  schema: z.ZodType,
  io: SchemaType = 'output',
): Record<string, unknown> {
  const json = z.toJSONSchema(schema, {
    target: 'openapi-3.0',
    io,
    unrepresentable: 'any',
    override: (ctx) => {
      if (ctx.zodSchema._zod.def.type === 'date') {
        ctx.jsonSchema.type = 'string';
        ctx.jsonSchema.format = 'date-time';
      }
    },
  }) as Record<string, unknown>;
  delete json.$schema;
  return json;
}

/**
 * Conversor que @nestjs/swagger usa para los esquemas Standard Schema que
 * recibe en `@Body({ schema })`, `@Query({ schema })` y `@Param(..., { schema })`.
 */
export function standardSchemaConverter(
  schema: unknown,
  options: { schemaType: SchemaType },
): { schema: unknown } | undefined {
  const vendor = (schema as { '~standard'?: { vendor?: string } })['~standard']
    ?.vendor;
  if (vendor !== 'zod') return undefined;
  return { schema: zodToOpenApi(schema as z.ZodType, options.schemaType) };
}

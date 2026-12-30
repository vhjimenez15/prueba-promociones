/** Si el lote trae ids repetidos, prevalece la última ocurrencia. */
export function dedupeById<T extends { id?: number }>(items: T[]): T[] {
  const byId = new Map<number, T>();
  const withoutId: T[] = [];
  for (const item of items) {
    if (item.id === undefined) withoutId.push(item);
    else byId.set(item.id, item);
  }
  return [...byId.values(), ...withoutId];
}

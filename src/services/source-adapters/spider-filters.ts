import type { MovieFilterDefinition } from '../../types/source-adapter';

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}

export function spiderFilters(filters: unknown, category?: string): MovieFilterDefinition[] {
  if (!category) return [];
  const rows = record(filters)[category];
  if (!Array.isArray(rows)) return [];
  const result = new Map<string, MovieFilterDefinition>();
  for (const row of rows) {
    const { key, name, value } = record(row);
    if (typeof key !== 'string' || !key.trim() || !Array.isArray(value)) continue;
    const choices = new Map<string, string>();
    for (const choice of value) {
      const { n, v } = record(choice);
      if (typeof v !== 'string' && typeof v !== 'number') continue;
      choices.set(String(v), String(n || v || '全部'));
    }
    if (!choices.size) continue;
    const all = {value:'', label:choices.get('') || '全部'};
    choices.delete('');
    result.set(key, {
      id: key, name: String(name || key),
      options: [all, ...Array.from(choices, ([value, label]) => ({ value, label }))],
    });
  }
  return [...result.values()];
}

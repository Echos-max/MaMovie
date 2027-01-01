import type { MovieSourceRecord } from '../types/subscription';

// Enumerable symbol survives source configuration spreads but never enters JSON,
// SQLite, cache keys or request payloads.
const operation = Symbol('marco-source-operation');
export type SourceOperation = { signal: AbortSignal; deadline?: number };
type ScopedSource = MovieSourceRecord & { [operation]?: SourceOperation };
export function sourceOperation(source: MovieSourceRecord): SourceOperation | undefined {
  return (source as ScopedSource)[operation];
}
export function withSourceOperation(source: MovieSourceRecord, context?: SourceOperation): MovieSourceRecord {
  return context ? { ...source, [operation]: context } as ScopedSource : source;
}
export function checkSourceOperation(source: MovieSourceRecord) {
  const ctx = sourceOperation(source);
  if (ctx?.signal.aborted) throw new Error('cancelled');
  if (ctx?.deadline !== undefined && Date.now() >= ctx.deadline) throw new Error('timeout');
}
export function operationTimeout(source: MovieSourceRecord, maximum: number, minimum = 1) {
  checkSourceOperation(source);
  const deadline = sourceOperation(source)?.deadline;
  return deadline === undefined ? maximum : Math.max(minimum, Math.min(maximum, deadline - Date.now()));
}
export function attachOperationAbort(signal: AbortSignal | undefined, abort: () => void) {
  if (!signal) return () => {};
  if (signal.aborted) abort();
  else signal.addEventListener('abort', abort, { once: true });
  return () => signal.removeEventListener('abort', abort);
}

export function sourceRequestBudget(source: MovieSourceRecord | undefined, maximum: number) {
  const timeout = source ? operationTimeout(source, maximum) : maximum;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  const detach = attachOperationAbort(source && sourceOperation(source)?.signal, () => controller.abort());
  return { controller, dispose() { clearTimeout(timer); detach(); } };
}

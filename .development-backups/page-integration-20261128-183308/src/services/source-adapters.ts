import type {
  MovieSourceAdapter,
  SourceAdapterId,
} from '../types/source-adapter';

import { cjysAdapter } from './source-adapters/cjys-adapter';

const adapters = new Map<SourceAdapterId, MovieSourceAdapter>();

export function registerSourceAdapter(adapter: MovieSourceAdapter): void {
  adapters.set(adapter.id, adapter);
}

export function unregisterSourceAdapter(id: SourceAdapterId): void {
  adapters.delete(id);
}

export function getSourceAdapter(
  id: SourceAdapterId,
): MovieSourceAdapter | undefined {
  return adapters.get(id);
}

export function getRegisteredSourceAdapters(): SourceAdapterId[] {
  return Array.from(adapters.keys());
}

registerSourceAdapter(cjysAdapter);
import type {
  MovieSourceAdapter,
  SourceAdapterId,
} from '../types/source-adapter';

import { cjysAdapter } from './source-adapters/cjys-adapter';
import { tvboxHttpAdapter } from './source-adapters/tvbox-http-adapter';
import { javascriptSpiderAdapter, javascriptSpiderRuntimeAvailable } from './source-adapters/javascript-spider-adapter';
import { pythonSpiderAdapter } from './source-adapters/python-spider-adapter';
import { drpyAdapter } from './source-adapters/drpy-adapter';
import { cspAdapter, setCspScriptRuntimeProbe } from './source-adapters/csp-adapter';
import { catPawAdapter } from './source-adapters/catpaw-adapter';
import { mediaPlaylistAdapter } from './source-adapters/media-playlist-adapter';
import { telegramAdapter } from './source-adapters/telegram-adapter';

setCspScriptRuntimeProbe(javascriptSpiderRuntimeAvailable);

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
registerSourceAdapter(tvboxHttpAdapter);
registerSourceAdapter(javascriptSpiderAdapter);
registerSourceAdapter(pythonSpiderAdapter);
registerSourceAdapter(drpyAdapter);
registerSourceAdapter(cspAdapter);
registerSourceAdapter(catPawAdapter);
registerSourceAdapter(mediaPlaylistAdapter);
registerSourceAdapter(telegramAdapter);

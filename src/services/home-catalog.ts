import type { MovieSourceSection } from './movie-data';
import type { MovieSourceRuntimeEntry } from './source-library';

interface SavedSection { section: MovieSourceSection; until: number }

/** Foreground navigation should not re-request every site when just one returns an error. */
export class HomeCatalog {
  private version = '';
  private sections = new Map<number, SavedSection>();

  begin(entries: MovieSourceRuntimeEntry[], version: string, force: boolean, now = Date.now()) {
    if (version !== this.version) {
      this.sections.clear();
      this.version = version;
    }
    const available = entries.filter(entry => entry.capabilities.catalog.status === 'supported');
    const order = available.map(entry => entry.source.id);
    const requested = new Set(order.filter(id => force || (this.sections.get(id)?.until ?? 0) <= now));
    const snapshot = () => order.flatMap(id => {
      const row = this.sections.get(id);
      return row ? [row.section] : [];
    });
    const record = (section: MovieSourceSection, time = Date.now()) => {
      if (this.version !== version || !requested.has(section.source.id)) return;
      const failed = !!section.error || !section.items.length;
      this.sections.set(section.source.id, {
        section: { ...section, items: section.items.slice(0, 20) },
        until: time + (failed ? 60000 : 300000),
      });
    };
    return { available, requested, snapshot, record };
  }
}

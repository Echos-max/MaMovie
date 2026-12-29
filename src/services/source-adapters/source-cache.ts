import type { MovieSourceRecord } from '../../types/subscription';

// A refresh can keep the database ID while replacing the script or its configuration.
export class SourceCache<T> {
  private entries = new Map<string, T>();
  constructor(private readonly capacity = 256) {}

  private key(source: MovieSourceRecord) {
    return JSON.stringify([source.id, source.subscription_id, source.site_key, source.api, source.ext_json, source.raw_json,
      source.subscription_config_origin_url, source.subscription_yingxia_ports_json, source.subscription_synced_at,
      source.script_override_revision]);
  }

  get(source: MovieSourceRecord) {
    const key = this.key(source);
    const value = this.entries.get(key);
    if (this.entries.has(key)) {
      this.entries.delete(key);
      this.entries.set(key, value as T);
    }
    return value;
  }

  set(source: MovieSourceRecord, value: T) {
    const key = this.key(source);
    this.entries.delete(key);
    this.entries.set(key, value);
    if (this.entries.size > this.capacity) {
      const oldest = this.entries.keys().next();
      if (!oldest.done) this.entries.delete(oldest.value);
    }
  }

  delete(source: MovieSourceRecord) {
    this.entries.delete(this.key(source));
  }
}

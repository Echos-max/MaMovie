import type { MovieSourceRecord, ParsedTvBoxConfig } from '../types/subscription';
import { playbackSettingsJson } from './source-adapters/parse-services';
import { resolveYingxiaPortScriptUrl } from './source-adapters/yingxia-port-manifest';
import { getSourceRuntimeInfo } from './source-capabilities';
import { checkSource, type SourceCheckResult } from './source-check';
import type { ScriptOverride } from './script-extension-config';

// Temporary IDs keep preflight caches isolated from the saved subscription.
let temporaryId = 0;

export async function checkSubscriptionBeforeImport(
  config: ParsedTvBoxConfig,
  active: () => boolean,
  report: (index: number, result: SourceCheckResult) => void,
  script?: ScriptOverride,
) {
  const subscriptionId = --temporaryId;
  const playbackSettings = playbackSettingsJson(config);
  const scriptOverride = script ? JSON.stringify(script) : undefined;
  let cursor = 0;

  async function worker() {
    while (active() && cursor < config.sites.length) {
      const index = cursor++;
      const site = config.sites[index];
      const source: MovieSourceRecord = {
        id: --temporaryId, subscription_id: subscriptionId, site_key: site.siteKey, name: site.name,
        api: site.api, site_type: site.siteType, api_kind: site.apiKind, enabled: 1,
        searchable: Number(site.searchable), quick_search: Number(site.quickSearch), filterable: Number(site.filterable),
        ext_json: JSON.stringify(site.ext),
        raw_json: JSON.stringify({ ...site.raw, marcoPackageScript: site.packagedScript,
          marcoPackageExt: site.packagedExt, marcoPackageExtFiles: undefined, marcoPackageArchiveId: undefined }),
        local_script_files: site.packagedScript ? config.packageScriptFiles : undefined,
        sort_order: index,
        subscription_config_origin_url: config.configOriginUrl,
        subscription_yingxia_ports_json: config.yingxiaPorts ? JSON.stringify(config.yingxiaPorts) : null,
        subscription_parse_services_json: playbackSettings,
        script_override_json: scriptOverride,
        csp_route: site.apiKind === 'csp-plugin' ? 'builtin' : undefined,
      };
      // A declared port can be exercised before the subscription has a durable
      // ID. Use the script adapter directly so preflight never binds a JVM archive.
      const portable = resolveYingxiaPortScriptUrl(source);
      if (portable) {
        source.api = portable;
        source.api_kind = 'javascript';
        source.csp_route = undefined;
      }
      try {
        const runtime = getSourceRuntimeInfo(source);
        if (runtime.capabilities.catalog.status !== 'supported') {
          report(index, { status: 'skipped', stage: '分类', summary: '当前适配无法预检，可导入后检测。', details: [] });
          continue;
        }
        const result = await checkSource({ source, runtime, capabilities: runtime.capabilities, subscriptionEnabled: true }, {
          active, report: result => { if (active()) report(index, result); }, timeoutMs: 5_500,
        });
        if (active()) report(index, result);
      } catch {
        if (active()) report(index, { status: 'incomplete', stage: '分类', summary: '预检未取得结果', details: [] });
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(config.sites.length, 3) }, worker));
}

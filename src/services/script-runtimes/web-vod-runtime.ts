import { requireOptionalNativeModule } from 'expo';
import { setInteractiveVodWebProbe, setVodWebProbe, type VodWebProbeOptions, type VodWebProbeResult } from '../source-adapters/vod-playback-resolver';

type WebMediaModule = {
  probe(address: string, id: string, milliseconds: number): Promise<VodWebProbeResult>;
  probeWithAdHosts?(address: string, id: string, milliseconds: number, adHosts: string[]): Promise<VodWebProbeResult>;
  probeWithOptions?(address: string, id: string, milliseconds: number, options: string): Promise<VodWebProbeResult>;
  probeInteractively?(address: string, id: string, options: string): Promise<VodWebProbeResult>;
  cancel(id: string): Promise<void>;
};

let sequence = 0;
const module = requireOptionalNativeModule<WebMediaModule>('MarcoWebMedia');
if (module) {
  const run = async (signal: AbortSignal, start: (id: string) => Promise<VodWebProbeResult>) => {
    if (signal.aborted) return null;
    const id = String(++sequence);
    const cancel = () => { void module.cancel(id).catch(() => undefined); };
    signal.addEventListener('abort', cancel, { once: true });
    try { return await start(id); }
    finally { signal.removeEventListener('abort', cancel); }
  };
  setVodWebProbe((address, signal, options) => run(signal, id => {
    if (module.probeWithOptions) return module.probeWithOptions(address, id, 6_000, JSON.stringify(options));
    return options.adHosts.length && module.probeWithAdHosts
      ? module.probeWithAdHosts(address, id, 6_000, options.adHosts) : module.probe(address, id, 6_000);
  }));
  const interactive = module.probeInteractively;
  if (interactive) {
    setInteractiveVodWebProbe((address: string, signal: AbortSignal, options: VodWebProbeOptions) =>
      run(signal, id => interactive.call(module, address, id, JSON.stringify(options))));
  }
}

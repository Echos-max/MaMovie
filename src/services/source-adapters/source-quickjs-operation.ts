import type { MovieSourceRecord } from '../../types/subscription';
import type { QuickJSRuntimeSession, QuickJSRuntimeSessionOptions } from '../script-runtimes/quickjs-runtime';
import { attachOperationAbort, checkSourceOperation, operationTimeout, sourceOperation } from '../source-operation';

export function bindSourceQuickJS(source: MovieSourceRecord, raw: QuickJSRuntimeSession) {
  const context = sourceOperation(source);
  if (!context) return raw;
  const detach = attachOperationAbort(context.signal, () => { void raw.cancel().catch(() => false); });
  const options = (value?: QuickJSRuntimeSessionOptions) => ({
    ...value, timeoutMs: operationTimeout(source, value?.timeoutMs ?? 15000),
  });
  return {
    execute: async (code: string, value?: QuickJSRuntimeSessionOptions) => {
      const result = await raw.execute(code, options(value));
      checkSourceOperation(source);
      return result;
    },
    executeModule: async (code: string, url: string, value?: QuickJSRuntimeSessionOptions) => {
      const result = await raw.executeModule(code, url, options(value));
      checkSourceOperation(source);
      return result;
    },
    dispose: () => { detach(); return raw.dispose(); },
  };
}

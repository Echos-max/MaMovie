import { Paths } from 'expo-file-system';
import {
  createPythonSession,
  destroyPythonSession,
  evaluatePython,
  initializeCPython,
  isCPythonNativeAvailable,
} from '../../../modules/marco-cpython/src';

export { isCPythonNativeAvailable };

const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_TIMEOUT_MS = 60_000;

let initializePromise: Promise<void> | null = null;
let sessionCounter = 0;

function getPythonHomePath(): string {
  const bundleUri = Paths.bundle.uri;
  if (!bundleUri.startsWith('file://')) {
    throw new Error(`不支持的 Python Bundle URI：${bundleUri}`);
  }

  const bundlePath = decodeURIComponent(
    bundleUri.replace(/^file:\/\//, '').replace(/\/$/, ''),
  );
  return `${bundlePath}/python`;
}

export async function ensureCPythonInitialized(): Promise<void> {
  if (!initializePromise) {
    initializePromise = initializeCPython(getPythonHomePath()).then((ready) => {
      if (!ready) throw new Error('iOS CPython 运行时初始化失败。');
    }).catch((error: unknown) => {
      initializePromise = null;
      throw error;
    });
  }
  await initializePromise;
}

export async function createCPythonSession(): Promise<string> {
  await ensureCPythonInitialized();
  sessionCounter += 1;
  const id = `marco-source-python-${Date.now()}-${sessionCounter}`;
  const created = await createPythonSession(id);
  if (!created) throw new Error('无法创建 Python Spider Session。');
  return id;
}

export async function evaluateCPython(
  sessionId: string,
  source: string,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<string> {
  if (!Number.isFinite(timeoutMs) || timeoutMs < 100 || timeoutMs > MAX_TIMEOUT_MS) {
    throw new RangeError(`Python 执行超时必须在 100 至 ${MAX_TIMEOUT_MS} 毫秒之间。`);
  }
  const result = await evaluatePython(sessionId, source, timeoutMs);
  return result.output;
}

export async function destroyCPythonSession(sessionId: string): Promise<void> {
  await destroyPythonSession(sessionId);
}

export async function withCPythonSession<T>(
  action: (sessionId: string) => Promise<T>,
): Promise<T> {
  const sessionId = await createCPythonSession();
  try {
    return await action(sessionId);
  } finally {
    await destroyCPythonSession(sessionId);
  }
}

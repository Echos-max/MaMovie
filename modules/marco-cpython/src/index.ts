import { requireOptionalNativeModule } from 'expo';

export type CPythonEvaluationResult = {
  output: string;
};

type MarcoCPythonNativeModule = {
  initialize(homePath: string): Promise<boolean>;
  createSession(sessionId: string): Promise<boolean>;
  evaluate(
    sessionId: string,
    source: string,
    timeoutMs: number
  ): Promise<CPythonEvaluationResult>;
  destroySession(sessionId: string): Promise<boolean>;
};

let nativeModule: MarcoCPythonNativeModule | null = null;

export function isCPythonNativeAvailable(): boolean {
  if (nativeModule) return true;
  try {
    nativeModule = requireOptionalNativeModule<MarcoCPythonNativeModule>('MarcoCPython');
    return nativeModule !== null && nativeModule !== undefined;
  } catch {
    return false;
  }
}

function getNativeModule(): MarcoCPythonNativeModule {
  if (!isCPythonNativeAvailable() || !nativeModule) {
    throw new Error('当前安装包没有 MarcoCPython 原生模块。请使用包含该模块的 iOS Development Build；仅重启 Metro 或更新 JavaScript 无法安装原生模块。');
  }
  return nativeModule;
}

export async function initializeCPython(
  homePath: string
): Promise<boolean> {
  return getNativeModule().initialize(homePath);
}

export async function createPythonSession(
  sessionId: string
): Promise<boolean> {
  return getNativeModule().createSession(sessionId);
}

export async function evaluatePython(
  sessionId: string,
  source: string,
  timeoutMs = 30000,
): Promise<CPythonEvaluationResult> {
  return getNativeModule().evaluate(sessionId, source, timeoutMs);
}

export async function destroyPythonSession(
  sessionId: string
): Promise<boolean> {
  return getNativeModule().destroySession(sessionId);
}

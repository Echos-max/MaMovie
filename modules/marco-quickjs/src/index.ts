import { requireOptionalNativeModule } from 'expo';

export enum QuickJSEvaluationStatus {
  OK = 0,
  ERROR = 1,
  CANCELLED = 2,
  TIMEOUT = 3,
  OUT_OF_MEMORY = 4,
  BUSY = 5,
  INVALID_ARGUMENT = 6,
}

export type QuickJSNativeEvaluationResponse = {
  status: QuickJSEvaluationStatus;
  result?: string;
  message?: string;
};

type QuickJSNativeModule = {
  createSession(): Promise<string>;
  evaluate(
    sessionId: string,
    source: string,
    timeoutMs: number
  ): Promise<QuickJSNativeEvaluationResponse>;
  evaluateModule(
    sessionId: string,
    source: string,
    moduleURL: string,
    timeoutMs: number
  ): Promise<QuickJSNativeEvaluationResponse>;
  cancel(sessionId: string): Promise<boolean>;
  destroySession(sessionId: string): Promise<boolean>;
};

let nativeModule: QuickJSNativeModule | null = null;

export function isQuickJSNativeAvailable(): boolean {
  if (nativeModule) return true;
  try {
    nativeModule = requireOptionalNativeModule<QuickJSNativeModule>('MarcoQuickJS');
    return nativeModule !== null && nativeModule !== undefined;
  } catch {
    return false;
  }
}

function getNativeModule(): QuickJSNativeModule {
  if (!isQuickJSNativeAvailable() || !nativeModule) {
    throw new Error('当前安装包没有 MarcoQuickJS 原生模块。请使用包含该模块的 iOS Development Build；仅重启 Metro 或更新 JavaScript 无法安装原生模块。');
  }
  return nativeModule;
}

export function createQuickJSNativeSession(): Promise<string> {
  return getNativeModule().createSession();
}

export function evaluateQuickJSNative(
  sessionId: string,
  source: string,
  timeoutMs: number
): Promise<QuickJSNativeEvaluationResponse> {
  return getNativeModule().evaluate(sessionId, source, timeoutMs);
}

export function evaluateQuickJSNativeModule(
  sessionId: string,
  source: string,
  moduleURL: string,
  timeoutMs: number
): Promise<QuickJSNativeEvaluationResponse> {
  return getNativeModule().evaluateModule(sessionId, source, moduleURL, timeoutMs);
}

export function cancelQuickJSNativeSession(
  sessionId: string
): Promise<boolean> {
  return getNativeModule().cancel(sessionId);
}

export function destroyQuickJSNativeSession(
  sessionId: string
): Promise<boolean> {
  return getNativeModule().destroySession(sessionId);
}
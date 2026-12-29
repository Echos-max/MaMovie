import { requireNativeModule } from 'expo-modules-core';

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
  cancel(sessionId: string): Promise<boolean>;
  destroySession(sessionId: string): Promise<boolean>;
};

const nativeModule = requireNativeModule<QuickJSNativeModule>('MarcoQuickJS');

export function createQuickJSNativeSession(): Promise<string> {
  return nativeModule.createSession();
}

export function evaluateQuickJSNative(
  sessionId: string,
  source: string,
  timeoutMs: number
): Promise<QuickJSNativeEvaluationResponse> {
  return nativeModule.evaluate(sessionId, source, timeoutMs);
}

export function cancelQuickJSNativeSession(
  sessionId: string
): Promise<boolean> {
  return nativeModule.cancel(sessionId);
}

export function destroyQuickJSNativeSession(
  sessionId: string
): Promise<boolean> {
  return nativeModule.destroySession(sessionId);
}
import { requireNativeModule } from 'expo-modules-core';

export type CPythonEvaluationResult = {
  output: string;
};

type MarcoCPythonNativeModule = {
  initialize(homePath: string): Promise<boolean>;
  createSession(sessionId: string): Promise<boolean>;
  evaluate(
    sessionId: string,
    source: string
  ): Promise<CPythonEvaluationResult>;
  destroySession(sessionId: string): Promise<boolean>;
};

const nativeModule =
  requireNativeModule<MarcoCPythonNativeModule>('MarcoCPython');

export async function initializeCPython(
  homePath: string
): Promise<boolean> {
  return nativeModule.initialize(homePath);
}

export async function createPythonSession(
  sessionId: string
): Promise<boolean> {
  return nativeModule.createSession(sessionId);
}

export async function evaluatePython(
  sessionId: string,
  source: string
): Promise<CPythonEvaluationResult> {
  return nativeModule.evaluate(sessionId, source);
}

export async function destroyPythonSession(
  sessionId: string
): Promise<boolean> {
  return nativeModule.destroySession(sessionId);
}

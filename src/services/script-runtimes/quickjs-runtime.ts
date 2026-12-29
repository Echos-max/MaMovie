import {
  cancelQuickJSNativeSession,
  createQuickJSNativeSession,
  destroyQuickJSNativeSession,
  evaluateQuickJSNative,
  evaluateQuickJSNativeModule,
  QuickJSEvaluationStatus,
  isQuickJSNativeAvailable,
} from '../../../modules/marco-quickjs/src';

export { QuickJSEvaluationStatus, isQuickJSNativeAvailable };

export class QuickJSRuntimeError extends Error {
  readonly status: QuickJSEvaluationStatus;

  constructor(
    status: QuickJSEvaluationStatus,
    message: string
  ) {
    super(message);
    this.name = 'QuickJSRuntimeError';
    this.status = status;
  }
}

export type QuickJSRuntimeSessionOptions = {
  timeoutMs?: number;
};

const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_TIMEOUT_MS = 120_000;

export class QuickJSRuntimeSession {
  private closed = false;

  private constructor(private readonly sessionId: string) {}

  static async create(): Promise<QuickJSRuntimeSession> {
    const sessionId = await createQuickJSNativeSession();
    return new QuickJSRuntimeSession(sessionId);
  }

  async execute(
    source: string,
    options: QuickJSRuntimeSessionOptions = {}
  ): Promise<unknown> {
    this.assertOpen();

    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

    if (
      !Number.isFinite(timeoutMs) ||
      timeoutMs < 1 ||
      timeoutMs > MAX_TIMEOUT_MS
    ) {
      throw new RangeError(
        `timeoutMs must be between 1 and ${MAX_TIMEOUT_MS}.`
      );
    }

    const response = await evaluateQuickJSNative(
      this.sessionId,
      source,
      timeoutMs
    );

    if (response.status !== QuickJSEvaluationStatus.OK) {
      throw new QuickJSRuntimeError(
        response.status,
        response.message ?? 'QuickJS execution failed.'
      );
    }

    if (response.result === undefined) {
      return null;
    }

    try {
      return JSON.parse(response.result) as unknown;
    } catch {
      throw new Error(
        'QuickJS returned a result that is not valid JSON.'
      );
    }
  }

  async executeModule(
    source: string,
    moduleURL: string,
    options: QuickJSRuntimeSessionOptions = {},
  ): Promise<unknown> {
    this.assertOpen();
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    if (
      !Number.isFinite(timeoutMs) ||
      timeoutMs < 1 ||
      timeoutMs > MAX_TIMEOUT_MS
    ) {
      throw new RangeError(`timeoutMs must be between 1 and ${MAX_TIMEOUT_MS}.`);
    }
    const response = await evaluateQuickJSNativeModule(
      this.sessionId,
      source,
      moduleURL,
      timeoutMs,
    );
    if (response.status !== QuickJSEvaluationStatus.OK) {
      throw new QuickJSRuntimeError(
        response.status,
        response.message ?? 'QuickJS ES Module execution failed.',
      );
    }
    if (response.result === undefined) return null;
    try {
      return JSON.parse(response.result) as unknown;
    } catch {
      throw new Error('QuickJS ES Module returned a result that is not valid JSON.');
    }
  }

  async cancel(): Promise<boolean> {
    if (this.closed) {
      return false;
    }

    return cancelQuickJSNativeSession(this.sessionId);
  }

  async dispose(): Promise<boolean> {
    if (this.closed) {
      return false;
    }

    this.closed = true;
    return destroyQuickJSNativeSession(this.sessionId);
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new Error('QuickJS session has already been disposed.');
    }
  }
}

export function createQuickJSRuntimeSession(): Promise<QuickJSRuntimeSession> {
  return QuickJSRuntimeSession.create();
}
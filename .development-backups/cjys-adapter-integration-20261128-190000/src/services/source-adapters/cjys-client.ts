const CJYS_ORIGIN = 'https://cjysw.cc';
const REQUEST_TIMEOUT_MS = 15_000;
const MIN_REQUEST_INTERVAL_MS = 3_200;

let requestQueue: Promise<void> = Promise.resolve();
let lastRequestStartedAt = 0;

export class CjysHttpError extends Error {
  constructor(
    message: string,
    public readonly status: number | null = null,
    public readonly url: string | null = null,
  ) {
    super(message);
    this.name = 'CjysHttpError';
  }
}

function resolveRequestUrl(value: string): URL {
  let url: URL;

  try {
    url = new URL(value, `${CJYS_ORIGIN}/`);
  } catch {
    throw new CjysHttpError('初见影视请求地址无效。', null, value);
  }

  if (
    url.protocol !== 'https:' ||
    (url.hostname !== 'cjysw.cc' && url.hostname !== 'www.cjysw.cc')
  ) {
    throw new CjysHttpError(
      '初见影视客户端只允许请求 cjysw.cc 的 HTTPS 页面。',
      null,
      url.toString(),
    );
  }

  return url;
}

async function waitForRequestSlot(): Promise<void> {
  const previousRequest = requestQueue;

  let releaseQueue!: () => void;
  requestQueue = new Promise<void>((resolve) => {
    releaseQueue = resolve;
  });

  await previousRequest;

  try {
    const elapsed = Date.now() - lastRequestStartedAt;
    const remaining = Math.max(0, MIN_REQUEST_INTERVAL_MS - elapsed);

    if (remaining > 0) {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, remaining);
      });
    }

    lastRequestStartedAt = Date.now();
  } finally {
    releaseQueue();
  }
}

export class CjysClient {
  readonly origin = CJYS_ORIGIN;

  async getHtml(
    pathOrUrl: string,
    options: {
      referer?: string;
      timeoutMs?: number;
    } = {},
  ): Promise<string> {
    const url = resolveRequestUrl(pathOrUrl);
    const referer = options.referer
      ? resolveRequestUrl(options.referer).toString()
      : `${CJYS_ORIGIN}/`;

    const timeoutMs = Math.max(
      1_000,
      Math.min(options.timeoutMs ?? REQUEST_TIMEOUT_MS, 60_000),
    );

    await waitForRequestSlot();

    const controller = new AbortController();
    const timeout = setTimeout(() => {
      controller.abort();
    }, timeoutMs);

    try {
      const response = await fetch(url.toString(), {
        method: 'GET',
        headers: {
          Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
          Referer: referer,
        },
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new CjysHttpError(
          `初见影视请求失败，HTTP ${response.status}。`,
          response.status,
          url.toString(),
        );
      }

      return await response.text();
    } catch (error) {
      if (error instanceof CjysHttpError) {
        throw error;
      }

      if (controller.signal.aborted) {
        throw new CjysHttpError(
          `初见影视请求超时（${timeoutMs}ms）。`,
          null,
          url.toString(),
        );
      }

      const message = error instanceof Error
        ? error.message
        : '未知网络错误';

      throw new CjysHttpError(
        `初见影视网络请求失败：${message}`,
        null,
        url.toString(),
      );
    } finally {
      clearTimeout(timeout);
    }
  }
}

export const cjysClient = new CjysClient();
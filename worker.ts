import openNextHandler from './.open-next/worker.js';
import {
  buildPublicEdgeCacheKeys,
  EDGE_BROWSER_CACHE_CONTROL_VALUE,
  EDGE_CACHE_CONTROL_VALUE,
  isEdgeCacheableHtmlResponse,
  isEdgeCacheablePublicRequest,
  shouldPurgePublicEdgeCache,
} from './src/lib/edge-cache-policy';

interface EdgeCacheLike {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
  delete(request: Request): Promise<boolean>;
}

function getDefaultEdgeCache(): EdgeCacheLike | null {
  try {
    const cachesObj: unknown = Reflect.get(globalThis, 'caches');
    if (!cachesObj || typeof cachesObj !== 'object') return null;
    const def: unknown = Reflect.get(cachesObj, 'default');
    if (
      def &&
      typeof def === 'object' &&
      typeof Reflect.get(def, 'match') === 'function' &&
      typeof Reflect.get(def, 'put') === 'function' &&
      typeof Reflect.get(def, 'delete') === 'function'
    ) {
      return def as EdgeCacheLike;
    }
  } catch {
    return null;
  }
  return null;
}

function withEdgeCacheHeader(
  response: Response,
  value: 'HIT' | 'MISS' | 'BYPASS',
  overrideCacheControl?: string,
): Response {
  const headers = new Headers(response.headers);
  headers.set('X-Edge-Cache', value);
  if (overrideCacheControl) {
    headers.set('Cache-Control', overrideCacheControl);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

interface ScheduledController {
  readonly cron: string;
  readonly scheduledTime: number;
  noRetry(): void;
}

interface WorkerExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

interface WorkerEnv {
  CRON_SECRET?: string;
  NEXT_PUBLIC_APP_URL?: string;
  OPS_ALERT_WEBHOOK_URL?: string;
  [key: string]: unknown;
}

const PRIVATE_OR_LOCAL_HOST_RE =
  /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.|\[::1\]|::1$|172\.(1[6-9]|2\d|3[01])\.)/i;

function notifyWorkerCronFailure(
  env: WorkerEnv,
  ctx: WorkerExecutionContext,
  payload: { cron: string; pathname: string; status?: number; message: string },
): void {
  const raw = typeof env.OPS_ALERT_WEBHOOK_URL === 'string' ? env.OPS_ALERT_WEBHOOK_URL.trim() : '';
  if (!raw) return;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return;
    const host = parsed.hostname.toLowerCase();
    if (!host || PRIVATE_OR_LOCAL_HOST_RE.test(host) || host.endsWith('.local') || host.endsWith('.internal')) {
      return;
    }
    const text = `[LAIKONA WORKER] Fallo en cron ${payload.cron} (${payload.pathname}): ${payload.message.slice(0, 240)}`;
    ctx.waitUntil(
      fetch(parsed.toString(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text,
          content: text,
          source: `worker:${payload.pathname}`,
          severity: 'error',
          status: payload.status ?? null,
          occurredAt: new Date().toISOString(),
        }),
        signal: AbortSignal.timeout(4_000),
      }).catch(() => undefined),
    );
  } catch {
    return;
  }
}

interface OpenNextWorkerHandler {
  fetch(
    request: Request,
    env: WorkerEnv,
    ctx: WorkerExecutionContext,
  ): Promise<Response>;
}

const CRON_ROUTE_BY_EXPRESSION: Readonly<Record<string, string>> = {
  '*/15 * * * *': '/api/cron/reminders',
  '0 9 * * *': '/api/cron/retention',
};
const CRON_TIMEOUT_MS = 25_000;
const FALLBACK_INTERNAL_ORIGIN = 'https://internal.laikona';

function resolveInternalOrigin(rawAppUrl: unknown): string {
  if (typeof rawAppUrl === 'string' && rawAppUrl.trim().length > 0) {
    try {
      const parsed = new URL(rawAppUrl.trim());
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.origin;
      }
    } catch {
      return FALLBACK_INTERNAL_ORIGIN;
    }
  }
  return FALLBACK_INTERNAL_ORIGIN;
}

function resolveCronPath(expression: string): string {
  const pathname = CRON_ROUTE_BY_EXPRESSION[expression];
  if (!pathname) {
    throw new Error(`[laikona-worker] Unrecognized scheduled cron expression: ${expression}`);
  }
  return pathname;
}

async function fetchWithTimeout(
  handler: OpenNextWorkerHandler,
  request: Request,
  env: WorkerEnv,
  ctx: WorkerExecutionContext,
  timeoutMs: number,
): Promise<Response> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`[laikona-worker] Scheduled cron timed out after ${timeoutMs}ms.`));
    }, timeoutMs);
  });
  try {
    return await Promise.race([handler.fetch(request, env, ctx), timeoutPromise]);
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}

async function dispatchScheduledCron(
  controller: ScheduledController,
  env: WorkerEnv,
  ctx: WorkerExecutionContext,
): Promise<void> {
  const pathname = resolveCronPath(controller.cron);

  const cronSecret =
    typeof env.CRON_SECRET === 'string' ? env.CRON_SECRET.trim() : '';

  if (!cronSecret) {
    const message = `[laikona-worker] Scheduled trigger (${controller.cron} -> ${pathname}) aborted: CRON_SECRET is not configured.`;
    console.error(
      JSON.stringify({
        event: 'worker_cron_missing_secret',
        cron: controller.cron,
        pathname,
      }),
    );
    throw new Error(message);
  }

  const origin = resolveInternalOrigin(env.NEXT_PUBLIC_APP_URL);
  const request = new Request(`${origin}${pathname}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cronSecret}`,
      'User-Agent': 'laikona-cloudflare-cron/1.0',
    },
    signal: AbortSignal.timeout(CRON_TIMEOUT_MS),
  });

  const handler: OpenNextWorkerHandler = openNextHandler;
  const startedAtMs = Date.now();
  let response: Response;
  try {
    response = await fetchWithTimeout(handler, request, env, ctx, CRON_TIMEOUT_MS);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    notifyWorkerCronFailure(env, ctx, { cron: controller.cron, pathname, message });
    throw err;
  }
  const responseText = await response.text().catch(() => '');
  const durationMs = Date.now() - startedAtMs;

  if (!response.ok) {
    const message = `[laikona-worker] Scheduled trigger ${controller.cron} -> ${pathname} failed with HTTP ${response.status}: ${responseText.slice(0, 500)}`;
    console.error(
      JSON.stringify({
        event: 'worker_cron_failed',
        cron: controller.cron,
        pathname,
        status: response.status,
        durationMs,
        snippet: responseText.slice(0, 300),
      }),
    );
    notifyWorkerCronFailure(env, ctx, {
      cron: controller.cron,
      pathname,
      status: response.status,
      message: responseText.slice(0, 240) || `HTTP ${response.status}`,
    });
    throw new Error(message);
  }

  console.info(
    JSON.stringify({
      event: 'worker_cron_succeeded',
      cron: controller.cron,
      pathname,
      status: response.status,
      durationMs,
    }),
  );
}

const worker = {
  async fetch(
    request: Request,
    env: WorkerEnv,
    ctx: WorkerExecutionContext,
  ): Promise<Response> {
    const handler: OpenNextWorkerHandler = openNextHandler;
    const edgeCache = getDefaultEdgeCache();

    if (edgeCache && isEdgeCacheablePublicRequest(request)) {
      const cacheKey = new Request(request.url, { method: 'GET' });
      try {
        const cached = await edgeCache.match(cacheKey);
        if (cached) {
          return withEdgeCacheHeader(cached, 'HIT', EDGE_BROWSER_CACHE_CONTROL_VALUE);
        }
      } catch {
        return handler.fetch(request, env, ctx);
      }

      const originResponse = await handler.fetch(request, env, ctx);
      if (isEdgeCacheableHtmlResponse(originResponse)) {
        const cacheHeaders = new Headers(originResponse.headers);
        cacheHeaders.set('Cache-Control', EDGE_CACHE_CONTROL_VALUE);
        cacheHeaders.set('X-Edge-Cache', 'MISS');
        const responseToCache = new Response(originResponse.body, {
          status: originResponse.status,
          statusText: originResponse.statusText,
          headers: cacheHeaders,
        });
        const responseToServe = withEdgeCacheHeader(
          responseToCache.clone(),
          'MISS',
          EDGE_BROWSER_CACHE_CONTROL_VALUE,
        );
        ctx.waitUntil(
          edgeCache.put(cacheKey, responseToCache).catch(() => undefined),
        );
        return responseToServe;
      }
      return withEdgeCacheHeader(originResponse, 'BYPASS');
    }

    const response = await handler.fetch(request, env, ctx);
    if (edgeCache && shouldPurgePublicEdgeCache(request, response)) {
      try {
        const origin = new URL(request.url).origin;
        const keys = buildPublicEdgeCacheKeys(origin);
        ctx.waitUntil(
          Promise.allSettled(
            keys.map((url) => edgeCache.delete(new Request(url, { method: 'GET' }))),
          ).then(() => undefined),
        );
      } catch {
        return response;
      }
    }
    return response;
  },

  async scheduled(
    controller: ScheduledController,
    env: WorkerEnv,
    ctx: WorkerExecutionContext,
  ): Promise<void> {
    await dispatchScheduledCron(controller, env, ctx);
  },
};

export default worker;

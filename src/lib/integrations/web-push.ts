import { logWarn } from '../logger';
import {
  deletePushSubscription,
  listPushSubscriptions,
} from '../repositories/db';
import type { PushSubscriptionRecord } from '../types';

interface WebPushPayload {
  title: string;
  body: string;
  url: string;
  tag?: string;
}

interface SendWebPushResult {
  ok: boolean;
  status: number;
  expired?: boolean;
}

function utf8Bytes(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function concatBytes(...chunks: readonly Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, c) => sum + c.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export function encodeBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function decodeBase64Url(input: string): Uint8Array {
  const clean = input.trim().replace(/-/g, '+').replace(/_/g, '/');
  const padLength = (4 - (clean.length % 4)) % 4;
  const padded = `${clean}${'='.repeat(padLength)}`;
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function hkdfExtract(
  salt: Uint8Array,
  ikm: Uint8Array,
): Promise<Uint8Array> {
  const effectiveSalt = salt.byteLength > 0 ? salt : new Uint8Array(32);
  const key = await globalThis.crypto.subtle.importKey(
    'raw',
    toArrayBuffer(effectiveSalt),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const prk = await globalThis.crypto.subtle.sign('HMAC', key, toArrayBuffer(ikm));
  return new Uint8Array(prk);
}

async function hkdfExpand(
  prk: Uint8Array,
  info: Uint8Array,
  length: number,
): Promise<Uint8Array> {
  const key = await globalThis.crypto.subtle.importKey(
    'raw',
    toArrayBuffer(prk),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const blocks: Uint8Array[] = [];
  let prev = new Uint8Array(0);
  let total = 0;
  let counter = 1;
  while (total < length) {
    const input = concatBytes(prev, info, Uint8Array.from([counter]));
    const nextBuf = await globalThis.crypto.subtle.sign(
      'HMAC',
      key,
      toArrayBuffer(input),
    );
    prev = new Uint8Array(nextBuf);
    blocks.push(prev);
    total += prev.byteLength;
    counter += 1;
  }
  return concatBytes(...blocks).slice(0, length);
}

function isWebPushConfigured(
  raw: Record<string, string | undefined> = process.env,
): boolean {
  return Boolean(
    raw.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() && raw.VAPID_PRIVATE_KEY?.trim(),
  );
}

export async function buildVapidAuthorizationHeader(params: {
  endpoint: string;
  subject: string;
  publicKey: string;
  privateKey: string;
  nowSeconds?: number;
}): Promise<string> {
  const publicBytes = decodeBase64Url(params.publicKey);
  const privateBytes = decodeBase64Url(params.privateKey);
  if (publicBytes.byteLength !== 65 || publicBytes[0] !== 4 || privateBytes.byteLength !== 32) {
    throw new Error('Claves VAPID P-256 inválidas.');
  }
  const jwkKey = await globalThis.crypto.subtle.importKey(
    'jwk',
    {
      kty: 'EC',
      crv: 'P-256',
      x: encodeBase64Url(publicBytes.slice(1, 33)),
      y: encodeBase64Url(publicBytes.slice(33, 65)),
      d: encodeBase64Url(privateBytes),
      ext: true,
    },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );

  const nowSec = Math.floor(params.nowSeconds ?? Date.now() / 1_000);
  const aud = new URL(params.endpoint).origin;
  const headerB64 = encodeBase64Url(
    utf8Bytes(JSON.stringify({ typ: 'JWT', alg: 'ES256' })),
  );
  const claimsB64 = encodeBase64Url(
    utf8Bytes(
      JSON.stringify({
        aud,
        exp: nowSec + 12 * 3600,
        sub: params.subject,
      }),
    ),
  );
  const signingInput = utf8Bytes(`${headerB64}.${claimsB64}`);
  const signature = new Uint8Array(
    await globalThis.crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      jwkKey,
      toArrayBuffer(signingInput),
    ),
  );
  return `vapid t=${headerB64}.${claimsB64}.${encodeBase64Url(signature)}, k=${params.publicKey.trim()}`;
}

export async function encryptWebPushPayload(params: {
  p256dh: string;
  auth: string;
  payloadText: string;
}): Promise<Uint8Array> {
  const uaPub = decodeBase64Url(params.p256dh);
  const authSecret = decodeBase64Url(params.auth);
  if (uaPub.byteLength !== 65 || uaPub[0] !== 4) {
    throw new Error('Llave p256dh del suscriptor inválida.');
  }
  if (authSecret.byteLength !== 16) {
    throw new Error('Secreto auth del suscriptor inválido.');
  }

  const ephemeral = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  );
  const asPub = new Uint8Array(
    await globalThis.crypto.subtle.exportKey('raw', ephemeral.publicKey),
  );
  const uaKey = await globalThis.crypto.subtle.importKey(
    'raw',
    toArrayBuffer(uaPub),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );
  const sharedSecret = new Uint8Array(
    await globalThis.crypto.subtle.deriveBits(
      { name: 'ECDH', public: uaKey },
      ephemeral.privateKey,
      256,
    ),
  );

  const prkKey = await hkdfExtract(authSecret, sharedSecret);
  const keyInfo = concatBytes(utf8Bytes('WebPush: info\0'), uaPub, asPub);
  const ikm = await hkdfExpand(prkKey, keyInfo, 32);

  const salt = new Uint8Array(16);
  globalThis.crypto.getRandomValues(salt);
  const prk = await hkdfExtract(salt, ikm);
  const cekBytes = await hkdfExpand(
    prk,
    utf8Bytes('Content-Encoding: aes128gcm\0'),
    16,
  );
  const nonceBytes = await hkdfExpand(
    prk,
    utf8Bytes('Content-Encoding: nonce\0'),
    12,
  );

  const cekKey = await globalThis.crypto.subtle.importKey(
    'raw',
    toArrayBuffer(cekBytes),
    { name: 'AES-GCM' },
    false,
    ['encrypt'],
  );
  const paddedPlaintext = concatBytes(
    utf8Bytes(params.payloadText),
    Uint8Array.from([2]),
  );
  const ciphertext = new Uint8Array(
    await globalThis.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(nonceBytes), tagLength: 128 },
      cekKey,
      toArrayBuffer(paddedPlaintext),
    ),
  );

  const recordSize = new Uint8Array(4);
  new DataView(recordSize.buffer).setUint32(0, 4096, false);
  const keyLen = Uint8Array.from([asPub.byteLength]);

  return concatBytes(salt, recordSize, keyLen, asPub, ciphertext);
}

async function sendWebPushNotification(params: {
  subscription: Pick<PushSubscriptionRecord, 'endpoint' | 'p256dh' | 'auth'>;
  payload: WebPushPayload;
  vapidPublicKey?: string;
  vapidPrivateKey?: string;
  vapidSubject?: string;
}): Promise<SendWebPushResult> {
  const publicKey =
    params.vapidPublicKey?.trim() ||
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() ||
    '';
  const privateKey =
    params.vapidPrivateKey?.trim() || process.env.VAPID_PRIVATE_KEY?.trim() || '';
  const subject =
    params.vapidSubject?.trim() ||
    process.env.VAPID_SUBJECT?.trim() ||
    'mailto:hola@laikonanails.mx';

  if (!publicKey || !privateKey) {
    return { ok: false, status: 0 };
  }

  const bodyBytes = await encryptWebPushPayload({
    p256dh: params.subscription.p256dh,
    auth: params.subscription.auth,
    payloadText: JSON.stringify(params.payload),
  });
  const authorization = await buildVapidAuthorizationHeader({
    endpoint: params.subscription.endpoint,
    subject,
    publicKey,
    privateKey,
  });

  const response = await fetch(params.subscription.endpoint, {
    method: 'POST',
    headers: {
      Authorization: authorization,
      'Content-Type': 'application/octet-stream',
      'Content-Encoding': 'aes128gcm',
      TTL: '3600',
      Urgency: 'high',
    },
    body: toArrayBuffer(bodyBytes),
    signal: AbortSignal.timeout(8_000),
  });

  const expired = response.status === 404 || response.status === 410;
  return {
    ok: response.ok,
    status: response.status,
    expired,
  };
}

export async function notifyTeamWebPush(params: {
  title: string;
  body: string;
  url: string;
  tag?: string;
  staffId?: string | null;
}): Promise<{ sentCount: number; prunedCount: number }> {
  if (!isWebPushConfigured()) {
    return { sentCount: 0, prunedCount: 0 };
  }
  try {
    const subs = await listPushSubscriptions();
    const targets = subs.filter((sub) => {
      if (sub.adminRole === 'owner' || sub.adminRole === 'admin') {
        return true;
      }
      if (!params.staffId) return false;
      return sub.staffMemberId === params.staffId;
    });
    if (targets.length === 0) {
      return { sentCount: 0, prunedCount: 0 };
    }

    const results = await Promise.allSettled(
      targets.map(async (sub) => {
        const res = await sendWebPushNotification({
          subscription: sub,
          payload: {
            title: params.title,
            body: params.body,
            url: params.url,
            tag: params.tag,
          },
        });
        return { endpoint: sub.endpoint, res };
      }),
    );

    let sentCount = 0;
    let prunedCount = 0;
    for (const outcome of results) {
      if (outcome.status !== 'fulfilled') continue;
      if (outcome.value.res.ok) {
        sentCount += 1;
      } else if (outcome.value.res.expired) {
        await deletePushSubscription(outcome.value.endpoint).catch(() => {});
        prunedCount += 1;
      }
    }
    return { sentCount, prunedCount };
  } catch (err) {
    logWarn('web_push.notify_failed', { error: err });
    return { sentCount: 0, prunedCount: 0 };
  }
}

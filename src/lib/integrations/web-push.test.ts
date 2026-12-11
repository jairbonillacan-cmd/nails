import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  buildVapidAuthorizationHeader,
  decodeBase64Url,
  encodeBase64Url,
  encryptWebPushPayload,
} from './web-push';

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

async function hkdfSingle(
  salt: Uint8Array,
  ikm: Uint8Array,
  info: Uint8Array,
  length: number,
): Promise<Uint8Array> {
  const prkKey = await crypto.webcrypto.subtle.importKey(
    'raw',
    toArrayBuffer(salt),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const prk = new Uint8Array(
    await crypto.webcrypto.subtle.sign('HMAC', prkKey, toArrayBuffer(ikm)),
  );
  const expandKey = await crypto.webcrypto.subtle.importKey(
    'raw',
    toArrayBuffer(prk),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const block = new Uint8Array(info.byteLength + 1);
  block.set(info, 0);
  block[info.byteLength] = 1;
  const out = new Uint8Array(
    await crypto.webcrypto.subtle.sign('HMAC', expandKey, toArrayBuffer(block)),
  );
  return out.slice(0, length);
}

describe('Web Push VAPID & RFC 8291 encryption', () => {
  it('signs ES256 VAPID JWT verifiable with public key and round-trips aes128gcm payload', async () => {
    const vapidEcdh = crypto.createECDH('prime256v1');
    vapidEcdh.generateKeys();
    const rawPriv = new Uint8Array(vapidEcdh.getPrivateKey());
    const paddedPriv = new Uint8Array(32);
    paddedPriv.set(rawPriv, 32 - rawPriv.byteLength);
    const vapidPublic = encodeBase64Url(new Uint8Array(vapidEcdh.getPublicKey()));
    const vapidPrivate = encodeBase64Url(paddedPriv);

    const authHeader = await buildVapidAuthorizationHeader({
      endpoint: 'https://fcm.googleapis.com/fcm/send/demo-sub-id',
      subject: 'mailto:hola@laikonanails.mx',
      publicKey: vapidPublic,
      privateKey: vapidPrivate,
      nowSeconds: 1_800_000_000,
    });
    expect(authHeader.startsWith('vapid t=')).toBe(true);
    expect(authHeader).toContain(`, k=${vapidPublic}`);

    const token = authHeader.slice('vapid t='.length, authHeader.indexOf(', k='));
    const [hdr, claims, sig] = token.split('.');
    if (!hdr || !claims || !sig) throw new Error('Expected 3 JWT segments');
    const decodedClaims = JSON.parse(
      Buffer.from(decodeBase64Url(claims)).toString('utf8'),
    ) as { aud: string; exp: number; sub: string };
    expect(decodedClaims.aud).toBe('https://fcm.googleapis.com');
    expect(decodedClaims.sub).toBe('mailto:hola@laikonanails.mx');

    const rawPub = decodeBase64Url(vapidPublic);
    const verifyKey = await crypto.webcrypto.subtle.importKey(
      'jwk',
      {
        kty: 'EC',
        crv: 'P-256',
        x: encodeBase64Url(rawPub.slice(1, 33)),
        y: encodeBase64Url(rawPub.slice(33, 65)),
      },
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
    const verified = await crypto.webcrypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      verifyKey,
      toArrayBuffer(decodeBase64Url(sig)),
      toArrayBuffer(new TextEncoder().encode(`${hdr}.${claims}`)),
    );
    expect(verified).toBe(true);

    const subscriberKeyPair = await crypto.webcrypto.subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      ['deriveBits'],
    );
    const uaPub = new Uint8Array(
      await crypto.webcrypto.subtle.exportKey('raw', subscriberKeyPair.publicKey),
    );
    const authSecret = new Uint8Array(16);
    crypto.webcrypto.getRandomValues(authSecret);

    const payloadJson = JSON.stringify({
      title: 'Nueva cita',
      body: 'Sofía reservó Rubber Base',
      url: '/admin/citas',
    });
    const encrypted = await encryptWebPushPayload({
      p256dh: encodeBase64Url(uaPub),
      auth: encodeBase64Url(authSecret),
      payloadText: payloadJson,
    });

    const salt = encrypted.slice(0, 16);
    const idLen = encrypted[20] ?? 0;
    expect(idLen).toBe(65);
    const asPub = encrypted.slice(21, 21 + idLen);
    const ciphertext = encrypted.slice(21 + idLen);

    const asCryptoPub = await crypto.webcrypto.subtle.importKey(
      'raw',
      toArrayBuffer(asPub),
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      [],
    );
    const sharedSecret = new Uint8Array(
      await crypto.webcrypto.subtle.deriveBits(
        { name: 'ECDH', public: asCryptoPub },
        subscriberKeyPair.privateKey,
        256,
      ),
    );
    const enc = new TextEncoder();
    const keyInfo = new Uint8Array([
      ...enc.encode('WebPush: info\0'),
      ...uaPub,
      ...asPub,
    ]);
    const ikm = await hkdfSingle(authSecret, sharedSecret, keyInfo, 32);
    const cek = await hkdfSingle(
      salt,
      ikm,
      enc.encode('Content-Encoding: aes128gcm\0'),
      16,
    );
    const nonce = await hkdfSingle(
      salt,
      ikm,
      enc.encode('Content-Encoding: nonce\0'),
      12,
    );
    const aesKey = await crypto.webcrypto.subtle.importKey(
      'raw',
      toArrayBuffer(cek),
      { name: 'AES-GCM' },
      false,
      ['decrypt'],
    );
    const decrypted = new Uint8Array(
      await crypto.webcrypto.subtle.decrypt(
        { name: 'AES-GCM', iv: toArrayBuffer(nonce), tagLength: 128 },
        aesKey,
        toArrayBuffer(ciphertext),
      ),
    );
    expect(decrypted[decrypted.byteLength - 1]).toBe(2);
    const recoveredText = new TextDecoder().decode(
      decrypted.slice(0, decrypted.byteLength - 1),
    );
    expect(recoveredText).toBe(payloadJson);
  });
});

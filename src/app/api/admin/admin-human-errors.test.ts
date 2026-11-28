import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PATCH as patchAdminBrand } from '@/app/api/admin/brand/route';
import { POST as postAdminOperations } from '@/app/api/admin/operations/route';
import {
  ADMIN_SESSION_COOKIE,
  createAdminSessionToken,
} from '@/lib/auth/admin-session';
import { getSnapshot } from '@/lib/repositories/db';

const TEMP_DB_PATH = path.join(
  os.tmpdir(),
  `nails-admin-human-errors-test-${process.pid}-${crypto.randomUUID()}.json`,
);

let originalDbPathEnv: string | undefined;

function resetIsolatedDb(): void {
  globalThis.nailsDbCache = undefined;
  globalThis.nailsDbCachePath = undefined;
  if (fs.existsSync(TEMP_DB_PATH)) {
    fs.unlinkSync(TEMP_DB_PATH);
  }
}

function buildOwnerCookieHeader(): string {
  const owner = getSnapshot().adminUsers.find((u) => u.role === 'owner' && u.isActive);
  if (!owner) throw new Error('Missing seed owner');
  const token = createAdminSessionToken(owner);
  if (!token) throw new Error('Expected signed owner token');
  return `${ADMIN_SESSION_COOKIE}=${token}`;
}

beforeAll(() => {
  originalDbPathEnv = process.env.NAILS_DEMO_DB_PATH;
  process.env.NAILS_DEMO_DB_PATH = TEMP_DB_PATH;
  resetIsolatedDb();
});

beforeEach(() => {
  vi.unstubAllEnvs();
  vi.stubEnv('ADMIN_SESSION_SECRET', 'test-admin-human-errors-secret');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '');
  process.env.NAILS_DEMO_DB_PATH = TEMP_DB_PATH;
  resetIsolatedDb();
});

afterEach(() => {
  vi.unstubAllEnvs();
  resetIsolatedDb();
});

afterAll(() => {
  vi.unstubAllEnvs();
  resetIsolatedDb();
  if (originalDbPathEnv === undefined) {
    delete process.env.NAILS_DEMO_DB_PATH;
  } else {
    process.env.NAILS_DEMO_DB_PATH = originalDbPathEnv;
  }
});

describe('Admin API human errors, 18-digit CLABE validation, and inventory updateItem', () => {
  it('PATCH /api/admin/brand rejects short CLABE values with plain Spanish and accepts 18 digits or empty', async () => {
    const cookie = buildOwnerCookieHeader();

    for (const badClabe of ['123', '12345', '01234567890123456', '0123456789012345678']) {
      const res = await patchAdminBrand(
        new NextRequest('http://localhost:3000/api/admin/brand', {
          method: 'PATCH',
          headers: {
            'content-type': 'application/json',
            cookie,
          },
          body: JSON.stringify({ depositClabe: badClabe }),
        }),
      );
      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe('La CLABE debe tener 18 dígitos. Revísala en tu app bancaria.');
    }

    const spacedValid = await patchAdminBrand(
      new NextRequest('http://localhost:3000/api/admin/brand', {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          cookie,
        },
        body: JSON.stringify({ depositClabe: '7229 6901 3959 779869' }),
      }),
    );
    expect(spacedValid.status).toBe(200);

    const emptyValid = await patchAdminBrand(
      new NextRequest('http://localhost:3000/api/admin/brand', {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          cookie,
        },
        body: JSON.stringify({ depositClabe: '' }),
      }),
    );
    expect(emptyValid.status).toBe(200);
  });

  it('PATCH /api/admin/brand returns human Spanish for malformed JSON without technical wording', async () => {
    const cookie = buildOwnerCookieHeader();
    const res = await patchAdminBrand(
      new NextRequest('http://localhost:3000/api/admin/brand', {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          cookie,
        },
        body: '{not-valid-json',
      }),
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe(
      'No pudimos leer los datos enviados. Recarga la página e intenta de nuevo.',
    );
    expect(body.error).not.toMatch(/json/i);
  });

  it('POST /api/admin/operations inventory updateItem updates metadata without mutating stockQuantity', async () => {
    const cookie = buildOwnerCookieHeader();
    const seedItem = getSnapshot().inventory[0];
    if (!seedItem) throw new Error('Missing seed inventory item');
    const originalStock = seedItem.stockQuantity;

    const res = await postAdminOperations(
      new NextRequest('http://localhost:3000/api/admin/operations', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie,
        },
        body: JSON.stringify({
          kind: 'inventory',
          data: {
            updateItem: {
              id: seedItem.id,
              sku: 'SKU-EDIT-99',
              name: 'Base Builder Editada',
              category: seedItem.category,
              unit: 'frasco 15 ml',
              minStockAlert: 4,
              costCents: 21500,
              retailPriceCents: 39000,
              isForRetail: true,
              isActive: true,
            },
          },
        }),
      }),
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      item: {
        id: string;
        sku: string;
        name: string;
        stockQuantity: number;
        costCents: number;
        retailPriceCents: number;
        minStockAlert: number;
        isForRetail: boolean;
      };
    };
    expect(body.item.id).toBe(seedItem.id);
    expect(body.item.sku).toBe('SKU-EDIT-99');
    expect(body.item.name).toBe('Base Builder Editada');
    expect(body.item.stockQuantity).toBe(originalStock);
    expect(body.item.costCents).toBe(21500);
    expect(body.item.retailPriceCents).toBe(39000);
    expect(body.item.minStockAlert).toBe(4);
    expect(body.item.isForRetail).toBe(true);

    const missingRes = await postAdminOperations(
      new NextRequest('http://localhost:3000/api/admin/operations', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie,
        },
        body: JSON.stringify({
          kind: 'inventory',
          data: {
            updateItem: {
              id: 'inv-missing-id',
              name: 'Producto Inexistente',
              category: 'Insumo',
              unit: 'pza',
              minStockAlert: 1,
              costCents: 1000,
              retailPriceCents: 0,
              isForRetail: false,
            },
          },
        }),
      }),
    );
    expect(missingRes.status).toBe(404);
    const missingBody = (await missingRes.json()) as { error: string; code: string };
    expect(missingBody.code).toBe('ITEM_NOT_FOUND');
    expect(missingBody.error).toBe('Producto no encontrado.');
  });
});

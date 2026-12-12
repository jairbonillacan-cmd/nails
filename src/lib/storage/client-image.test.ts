import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CLIENT_IMAGE_COMPRESS_TRIGGER_BYTES,
  CLIENT_IMAGE_MAX_EDGE_PX,
  CLIENT_IMAGE_TARGET_BYTES,
  compressClientImageFile,
  fitWithinEdge,
} from './client-image';

describe('client-image compression helper', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('scales oversized dimensions while preserving aspect ratio', () => {
    expect(fitWithinEdge(4000, 3000, 1600)).toEqual({ width: 1600, height: 1200 });
    expect(fitWithinEdge(1200, 900, 1600)).toEqual({ width: 1200, height: 900 });
    expect(fitWithinEdge(0, -10, 1600)).toEqual({ width: 1, height: 1 });
  });

  it('compresses large camera images to WebP when supported', async () => {
    const close = vi.fn();
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn().mockResolvedValue({ width: 4032, height: 3024, close }),
    );
    const drawImage = vi.fn();
    const fillRect = vi.fn();
    const mockCanvas = {
      width: 0,
      height: 0,
      getContext: vi.fn().mockReturnValue({ fillStyle: '', fillRect, drawImage }),
      toBlob: vi.fn((cb: (blob: Blob | null) => void, mime: string) => {
        if (mime === 'image/webp') {
          cb(new Blob([new Uint8Array(120_000)], { type: 'image/webp' }));
          return;
        }
        cb(new Blob([new Uint8Array(250_000)], { type: 'image/jpeg' }));
      }),
    };
    vi.stubGlobal('document', {
      createElement: vi.fn().mockReturnValue(mockCanvas),
    });

    const raw = new File([new Uint8Array(900_000)], 'IMG_4021.JPG', {
      type: 'image/jpeg',
    });
    const res = await compressClientImageFile(raw);

    expect(res.wasCompressed).toBe(true);
    expect(res.file.type).toBe('image/webp');
    expect(res.file.name).toBe('IMG_4021.webp');
    expect(res.finalBytes).toBe(120_000);
    expect(mockCanvas.width).toBe(CLIENT_IMAGE_MAX_EDGE_PX);
    expect(mockCanvas.height).toBe(1200);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('falls back to JPEG when browser returns non-WebP blob for image/webp', async () => {
    const close = vi.fn();
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn().mockResolvedValue({ width: 2400, height: 1800, close }),
    );
    const mockCanvas = {
      width: 0,
      height: 0,
      getContext: vi.fn().mockReturnValue({
        fillStyle: '',
        fillRect: vi.fn(),
        drawImage: vi.fn(),
      }),
      toBlob: vi.fn((cb: (blob: Blob | null) => void, mime: string) => {
        if (mime === 'image/webp') {
          cb(new Blob([new Uint8Array(500_000)], { type: 'image/png' }));
          return;
        }
        cb(new Blob([new Uint8Array(180_000)], { type: 'image/jpeg' }));
      }),
    };
    vi.stubGlobal('document', {
      createElement: vi.fn().mockReturnValue(mockCanvas),
    });

    const raw = new File([new Uint8Array(800_000)], 'captura-spei.png', {
      type: 'image/png',
    });
    const res = await compressClientImageFile(raw);

    expect(res.wasCompressed).toBe(true);
    expect(res.file.type).toBe('image/jpeg');
    expect(res.file.name).toBe('captura-spei.jpg');
    expect(res.finalBytes).toBe(180_000);
  });

  it('leaves small appropriately-sized files untouched', async () => {
    const close = vi.fn();
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn().mockResolvedValue({ width: 800, height: 600, close }),
    );
    vi.stubGlobal('document', {
      createElement: vi.fn(),
    });

    const raw = new File(
      [new Uint8Array(Math.min(50_000, CLIENT_IMAGE_COMPRESS_TRIGGER_BYTES - 1))],
      'small.webp',
      { type: 'image/webp' },
    );
    const res = await compressClientImageFile(raw);

    expect(res.wasCompressed).toBe(false);
    expect(res.file).toBe(raw);
    expect(res.finalBytes).toBe(raw.size);
    expect(CLIENT_IMAGE_TARGET_BYTES).toBeGreaterThan(CLIENT_IMAGE_COMPRESS_TRIGGER_BYTES);
  });

  it('gracefully returns original file when createImageBitmap fails and Image is unavailable', async () => {
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn().mockRejectedValue(new Error('decode error')),
    );
    vi.stubGlobal('document', { createElement: vi.fn() });

    const raw = new File([new Uint8Array(500_000)], 'corrupt.jpg', {
      type: 'image/jpeg',
    });
    const res = await compressClientImageFile(raw);

    expect(res.wasCompressed).toBe(false);
    expect(res.file).toBe(raw);
  });
});

export const CLIENT_IMAGE_COMPRESS_TRIGGER_BYTES = 320_000;
export const CLIENT_IMAGE_TARGET_BYTES = 1_400_000;
export const CLIENT_IMAGE_MAX_EDGE_PX = 1600;
const CLIENT_IMAGE_QUALITIES = [0.84, 0.74, 0.64, 0.54] as const;

export interface ClientImageCompressionResult {
  file: File;
  wasCompressed: boolean;
  originalBytes: number;
  finalBytes: number;
}

export function fitWithinEdge(
  width: number,
  height: number,
  maxEdge: number,
): { width: number; height: number } {
  const safeW = Math.max(1, Math.round(width));
  const safeH = Math.max(1, Math.round(height));
  const longest = Math.max(safeW, safeH);
  if (longest <= maxEdge) return { width: safeW, height: safeH };
  const scale = maxEdge / longest;
  return {
    width: Math.max(1, Math.min(maxEdge, Math.round(safeW * scale))),
    height: Math.max(1, Math.min(maxEdge, Math.round(safeH * scale))),
  };
}

interface DecodedImageHandle {
  source: CanvasImageSource;
  width: number;
  height: number;
  release: () => void;
}

async function decodeWithImageElement(file: File): Promise<DecodedImageHandle | null> {
  if (
    typeof Image === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return null;
  }
  const objectUrl = URL.createObjectURL(file);
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      const width = img.naturalWidth || img.width;
      const height = img.naturalHeight || img.height;
      if (width <= 0 || height <= 0) {
        URL.revokeObjectURL(objectUrl);
        resolve(null);
        return;
      }
      resolve({
        source: img,
        width,
        height,
        release: () => URL.revokeObjectURL(objectUrl),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(null);
    };
    img.src = objectUrl;
  });
}

async function decodeClientImage(file: File): Promise<DecodedImageHandle | null> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      if (bitmap.width > 0 && bitmap.height > 0) {
        return {
          source: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          release: () => bitmap.close(),
        };
      }
      bitmap.close();
    } catch {
      return decodeWithImageElement(file);
    }
  }
  return decodeWithImageElement(file);
}

function encodeCanvasBlob(
  canvas: HTMLCanvasElement,
  mime: 'image/webp' | 'image/jpeg',
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob(
      (blob) => {
        if (!blob || blob.size <= 0) {
          resolve(null);
          return;
        }
        if (blob.type && blob.type.toLowerCase() !== mime) {
          resolve(null);
          return;
        }
        resolve(blob);
      },
      mime,
      quality,
    );
  });
}

async function tryEncodeAtSize(
  canvas: HTMLCanvasElement,
  baseName: string,
  targetBytes: number,
  originalBytes: number,
): Promise<File | null> {
  const formats: ReadonlyArray<{ mime: 'image/webp' | 'image/jpeg'; ext: 'webp' | 'jpg' }> = [
    { mime: 'image/webp', ext: 'webp' },
    { mime: 'image/jpeg', ext: 'jpg' },
  ];

  let bestUnderTarget: { blob: Blob; ext: 'webp' | 'jpg'; mime: 'image/webp' | 'image/jpeg' } | null =
    null;

  for (const fmt of formats) {
    for (const quality of CLIENT_IMAGE_QUALITIES) {
      const blob = await encodeCanvasBlob(canvas, fmt.mime, quality);
      if (!blob) break;
      if (blob.size <= targetBytes) {
        if (!bestUnderTarget || blob.size < bestUnderTarget.blob.size) {
          bestUnderTarget = { blob, ext: fmt.ext, mime: fmt.mime };
        }
        break;
      }
    }
    if (bestUnderTarget && bestUnderTarget.mime === 'image/webp') {
      break;
    }
  }

  if (!bestUnderTarget) return null;
  if (originalBytes <= targetBytes && bestUnderTarget.blob.size >= originalBytes) {
    return null;
  }

  return new File([bestUnderTarget.blob], `${baseName}.${bestUnderTarget.ext}`, {
    type: bestUnderTarget.mime,
    lastModified: Date.now(),
  });
}

export async function compressClientImageFile(
  file: File,
  options?: {
    triggerBytes?: number;
    targetBytes?: number;
    maxEdgePx?: number;
  },
): Promise<ClientImageCompressionResult> {
  const originalBytes = file.size;
  const triggerBytes = options?.triggerBytes ?? CLIENT_IMAGE_COMPRESS_TRIGGER_BYTES;
  const targetBytes = options?.targetBytes ?? CLIENT_IMAGE_TARGET_BYTES;
  const maxEdgePx = options?.maxEdgePx ?? CLIENT_IMAGE_MAX_EDGE_PX;

  if (originalBytes <= 0 || typeof document === 'undefined') {
    return { file, wasCompressed: false, originalBytes, finalBytes: originalBytes };
  }

  const decoded = await decodeClientImage(file);
  if (!decoded) {
    return { file, wasCompressed: false, originalBytes, finalBytes: originalBytes };
  }

  try {
    const needsResize = Math.max(decoded.width, decoded.height) > maxEdgePx;
    if (!needsResize && originalBytes <= triggerBytes) {
      return { file, wasCompressed: false, originalBytes, finalBytes: originalBytes };
    }

    let size = fitWithinEdge(decoded.width, decoded.height, maxEdgePx);
    const canvas = document.createElement('canvas');
    const baseName = file.name.replace(/\.[^.]+$/, '') || 'foto';

    for (let pass = 0; pass < 2; pass += 1) {
      canvas.width = size.width;
      canvas.height = size.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        return { file, wasCompressed: false, originalBytes, finalBytes: originalBytes };
      }
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, size.width, size.height);
      ctx.drawImage(decoded.source, 0, 0, size.width, size.height);

      const candidate = await tryEncodeAtSize(canvas, baseName, targetBytes, originalBytes);
      if (candidate) {
        return {
          file: candidate,
          wasCompressed: true,
          originalBytes,
          finalBytes: candidate.size,
        };
      }
      size = fitWithinEdge(size.width, size.height, Math.round(maxEdgePx * 0.66));
    }

    return { file, wasCompressed: false, originalBytes, finalBytes: originalBytes };
  } finally {
    decoded.release();
  }
}

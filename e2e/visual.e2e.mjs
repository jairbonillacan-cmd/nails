import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const BASE_URL = (process.env.E2E_BASE_URL || 'http://127.0.0.1:1717').replace(/\/$/, '');
const UPDATE = process.env.VISUAL_UPDATE === '1';
const MAX_DIFF_RATIO = Number(process.env.VISUAL_MAX_DIFF_RATIO || '0.01');
const PIXEL_TOLERANCE = 24;
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const BASELINE_DIR = path.join(ROOT, '__visual__', 'baseline');
const OUTPUT_DIR = path.join(ROOT, '__visual__', 'output');
const FIXED_TIME = '2026-11-16T16:00:00-06:00';

const FULL_MATRIX = process.env.VISUAL_MATRIX === 'full';

const VIEWPORTS = FULL_MATRIX
  ? [360, 375, 414, 768, 1024, 1280, 1440].flatMap((width) =>
      ['light', 'dark'].map((colorScheme) => ({
        name: `${width}-${colorScheme}`,
        width,
        height: width < 768 ? 812 : 900,
        colorScheme,
      })),
    )
  : [
      { name: 'mobile', width: 375, height: 812, colorScheme: 'light' },
      { name: 'desktop', width: 1280, height: 800, colorScheme: 'light' },
    ];

const SCREENS = [
  { name: 'landing', route: '/' },
  { name: 'reservar-servicio', route: '/reservar/rubber' },
  { name: 'mis-citas', route: '/mis-citas' },
  { name: 'cita', route: '/cita/demo-token-sofia-1042' },
  { name: 'admin-login', route: '/admin/login' },
];

async function loadPlaywright() {
  const customPath = process.env.PLAYWRIGHT_MODULE_PATH?.trim();
  if (customPath) return import(pathToFileURL(customPath).href);
  const pkg = 'playwright';
  return import(pkg);
}

async function compareInBrowser(page, baselineBase64, currentBase64) {
  return page.evaluate(
    async ({ baseline, current, tolerance }) => {
      async function decode(b64) {
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        return createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      }
      const [a, b] = await Promise.all([decode(baseline), decode(current)]);
      if (a.width !== b.width || a.height !== b.height) {
        return {
          sizeMismatch: `${a.width}x${a.height} vs ${b.width}x${b.height}`,
          diffPixels: 0,
          totalPixels: 0,
          diffPng: null,
        };
      }
      function pixels(bitmap) {
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(bitmap, 0, 0);
        return ctx.getImageData(0, 0, bitmap.width, bitmap.height);
      }
      const pa = pixels(a);
      const pb = pixels(b);
      const diffCanvas = new OffscreenCanvas(a.width, a.height);
      const diffCtx = diffCanvas.getContext('2d');
      const diff = diffCtx.createImageData(a.width, a.height);
      let diffPixels = 0;
      for (let i = 0; i < pa.data.length; i += 4) {
        const delta = Math.max(
          Math.abs(pa.data[i] - pb.data[i]),
          Math.abs(pa.data[i + 1] - pb.data[i + 1]),
          Math.abs(pa.data[i + 2] - pb.data[i + 2]),
        );
        const changed = delta > tolerance;
        if (changed) diffPixels += 1;
        diff.data[i] = changed ? 255 : pa.data[i] * 0.3;
        diff.data[i + 1] = changed ? 0 : pa.data[i + 1] * 0.3;
        diff.data[i + 2] = changed ? 64 : pa.data[i + 2] * 0.3;
        diff.data[i + 3] = 255;
      }
      diffCtx.putImageData(diff, 0, 0);
      const blob = await diffCanvas.convertToBlob({ type: 'image/png' });
      const buf = new Uint8Array(await blob.arrayBuffer());
      let binary = '';
      for (let i = 0; i < buf.length; i += 0x8000) {
        binary += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      }
      return {
        sizeMismatch: null,
        diffPixels,
        totalPixels: a.width * a.height,
        diffPng: diffPixels > 0 ? btoa(binary) : null,
      };
    },
    { baseline: baselineBase64, current: currentBase64, tolerance: PIXEL_TOLERANCE },
  );
}

async function readBaseline(file) {
  try {
    return await fs.readFile(file);
  } catch {
    return null;
  }
}

async function captureScreen(browser, viewport, screen) {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 1,
    reducedMotion: 'reduce',
    colorScheme: viewport.colorScheme,
    locale: 'es-MX',
    timezoneId: 'America/Mexico_City',
  });
  try {
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date(FIXED_TIME));
    const res = await page.goto(`${BASE_URL}${screen.route}`, { waitUntil: 'networkidle' });
    if (res?.status() !== 200) {
      throw new Error(`${screen.route} devolvió ${res?.status()}`);
    }
    await page.evaluate(() => document.fonts.ready);
    return await page.screenshot({ fullPage: true, animations: 'disabled', caret: 'hide' });
  } finally {
    await context.close();
  }
}

async function run() {
  let playwright;
  try {
    playwright = await loadPlaywright();
  } catch {
    console.log('[visual] Playwright no instalado; instala "playwright" y Chromium para correr la regresión visual.');
    process.exitCode = process.env.VISUAL_REQUIRE === '1' ? 1 : 0;
    return;
  }

  await fs.mkdir(BASELINE_DIR, { recursive: true });
  await fs.mkdir(OUTPUT_DIR, { recursive: true });
  const browser = await playwright.chromium.launch({ headless: true });
  const comparePage = await browser.newPage();
  const failures = [];
  const missing = [];

  try {
    for (const viewport of VIEWPORTS) {
      for (const screen of SCREENS) {
        const id = `${screen.name}-${viewport.name}`;
        const shot = await captureScreen(browser, viewport, screen);
        const baselineFile = path.join(BASELINE_DIR, `${id}.png`);
        await fs.writeFile(path.join(OUTPUT_DIR, `${id}.png`), shot);

        if (UPDATE) {
          await fs.writeFile(baselineFile, shot);
          console.log(`[visual] baseline actualizada: ${id}`);
          continue;
        }

        const baseline = await readBaseline(baselineFile);
        if (!baseline) {
          missing.push(id);
          continue;
        }

        const result = await compareInBrowser(
          comparePage,
          baseline.toString('base64'),
          shot.toString('base64'),
        );
        if (result.sizeMismatch) {
          failures.push(`${id}: tamaño distinto (${result.sizeMismatch})`);
          continue;
        }
        const ratio = result.diffPixels / result.totalPixels;
        if (result.diffPng) {
          await fs.writeFile(path.join(OUTPUT_DIR, `${id}.diff.png`), Buffer.from(result.diffPng, 'base64'));
        }
        if (ratio > MAX_DIFF_RATIO) {
          failures.push(`${id}: ${(ratio * 100).toFixed(2)}% de píxeles distintos`);
        } else {
          console.log(`[visual] ok ${id} (${(ratio * 100).toFixed(3)}%)`);
        }
      }
    }
  } finally {
    await browser.close();
  }

  if (missing.length > 0) {
    console.log(`[visual] sin baseline (corre con VISUAL_UPDATE=1): ${missing.join(', ')}`);
  }
  if (failures.length > 0) {
    console.error(`[visual] regresiones:\n- ${failures.join('\n- ')}\nCapturas y diffs en ${OUTPUT_DIR}`);
    process.exitCode = 1;
  }
}

await run();

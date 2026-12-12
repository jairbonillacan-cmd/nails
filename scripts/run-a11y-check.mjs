import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const BASE_URL = (process.env.E2E_BASE_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
const REQUIRE_BROWSER = process.env.A11Y_REQUIRE === '1';

const PUBLIC_ROUTES = [
  '/',
  '/links',
  '/aviso-de-privacidad',
  '/reservar',
  '/reservar/rubber',
  '/cita/demo-token-sofia-1042',
  '/mis-citas',
  '/admin/login',
];

const ADMIN_ROUTES = [
  '/admin',
  '/admin/citas',
  '/admin/whatsapp',
  '/admin/caja',
  '/admin/clientas',
  '/admin/reportes',
  '/admin/servicios',
  '/admin/servicios?tab=productos',
  '/admin/equipo',
  '/admin/equipo?tab=horarios',
  '/admin/fidelizacion',
  '/admin/marca',
  '/admin/ajustes',
  '/admin/ajustes?tab=conexiones',
];

async function loadPlaywright() {
  const customPath = process.env.PLAYWRIGHT_MODULE_PATH?.trim();
  if (customPath) return import(pathToFileURL(customPath).href);
  const pkg = 'playwright';
  return import(pkg);
}

async function runAxe(page, axeSource) {
  await page.addScriptTag({ content: axeSource });
  return page.evaluate(async () => {
    const res = await window.axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
    });
    return res.violations.map((v) => ({
      id: v.id,
      impact: v.impact || 'minor',
      help: v.help,
      nodes: v.nodes.slice(0, 3).map((n) => n.target.join(' ')),
    }));
  });
}

async function main() {
  let playwright;
  try {
    playwright = await loadPlaywright();
  } catch {
    if (REQUIRE_BROWSER) {
      console.error('[a11y] Playwright no está disponible y A11Y_REQUIRE=1.');
      process.exit(1);
    }
    console.log('[a11y] Playwright no instalado localmente — omitido (usa A11Y_REQUIRE=1 en CI).');
    return;
  }

  const axePath = require.resolve('axe-core/axe.min.js');
  const axeSource = await fs.readFile(axePath, 'utf8');

  const chromium = playwright.chromium ?? playwright.default?.chromium;
  if (!chromium) {
    throw new Error('Playwright module did not export chromium');
  }
  const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH?.trim() || undefined;
  const browser = await chromium.launch({ headless: true, executablePath });
  const failures = [];
  let checked = 0;

  try {
    const publicCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const publicPage = await publicCtx.newPage();
    for (const route of PUBLIC_ROUTES) {
      await publicPage.goto(`${BASE_URL}${route}`, { waitUntil: 'networkidle' });
      await publicPage.waitForTimeout(250);
      const violations = await runAxe(publicPage, axeSource);
      checked += 1;
      const severe = violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
      if (severe.length > 0) {
        failures.push({ route, mode: 'light', severe });
      }
    }
    await publicCtx.close();

    for (const mode of ['light', 'dark']) {
      const adminCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      await adminCtx.addInitScript((m) => {
        try {
          window.localStorage.setItem('nails_admin_theme', m);
          document.documentElement.dataset.theme = m;
        } catch {
          void 0;
        }
      }, mode);

      const probeRes = await adminCtx.request.get(`${BASE_URL}/api/admin/session`);
      const probeJson = probeRes.ok() ? await probeRes.json() : null;
      const demoEmail = Array.isArray(probeJson?.availableDemoUsers)
        ? probeJson.availableDemoUsers[0]?.email
        : null;
      if (!demoEmail) {
        await adminCtx.close();
        continue;
      }
      const loginRes = await adminCtx.request.post(`${BASE_URL}/api/admin/session`, {
        headers: { Origin: BASE_URL },
        data: { email: demoEmail },
      });
      if (!loginRes.ok()) {
        await adminCtx.close();
        continue;
      }

      const adminPage = await adminCtx.newPage();
      for (const route of ADMIN_ROUTES) {
        await adminPage.goto(`${BASE_URL}${route}`, { waitUntil: 'networkidle' });
        await adminPage.waitForTimeout(300);
        const violations = await runAxe(adminPage, axeSource);
        checked += 1;
        const severe = violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
        if (severe.length > 0) {
          failures.push({ route, mode, severe });
        }
      }
      await adminCtx.close();
    }
  } finally {
    await browser.close();
  }

  if (failures.length > 0) {
    console.error(`[a11y] FAILED — ${failures.length} ruta(s) con violaciones critical/serious:`);
    for (const f of failures) {
      console.error(`  ${f.route} (${f.mode}):`, JSON.stringify(f.severe));
    }
    process.exit(1);
  }

  console.log(`[a11y] OK — ${checked} vistas auditadas con axe-core (WCAG 2.2 AA): 0 critical, 0 serious.`);
}

main().catch((err) => {
  console.error('[a11y] ERROR:', err);
  process.exit(1);
});

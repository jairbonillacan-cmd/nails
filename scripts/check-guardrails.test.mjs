import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  checkPublicEdgeHeaders,
  checkServiceWorkerPrivacy,
  checkSourceText,
  checkUnusedAdminClasses,
  checkUnusedPublicClasses,
  FILE_SIZE_BASELINE,
  FILE_SIZE_LIMIT,
} from './check-guardrails.mjs';
import { checkSeedParity } from './check-seed-parity.mjs';

const ISOLATED_RULES = new Set(['api-route-protected']);

function rulesOf(rel, text) {
  return checkSourceText(rel, text)
    .map((v) => v.rule)
    .filter((rule) => !ISOLATED_RULES.has(rule));
}

function isolatedRulesOf(rel, text) {
  return checkSourceText(rel, text)
    .map((v) => v.rule)
    .filter((rule) => ISOLATED_RULES.has(rule));
}

test('H1 no-comments: catches dangling comment inside empty catch block', () => {
  const code = [
    'export function send(fn: () => void) {',
    '  try {',
    '    fn();',
    '  } catch {',
    '    // Stream closed',
    '  }',
    '}',
  ].join('\n');

  const violations = checkSourceText('src/app/api/realtime/route.ts', code).filter(
    (v) => !ISOLATED_RULES.has(v.rule),
  );
  assert.deepEqual(
    violations.map((v) => v.rule),
    ['no-comments'],
  );
  assert.equal(violations[0].line, 5);
});

test('H1 no-comments: catches block, JSDoc, JSX expression, template-expr, and EOF comments', () => {
  const code = [
    '/** jsdoc */',
    'export function View(host: string) {',
    '  const url = `https://${/* inner */ host}/ok`;',
    '  return <Text>{/* jsx comment */}{url}</Text>;',
    '} // eof',
  ].join('\n');

  const violations = checkSourceText('src/components/View.tsx', code);
  assert.deepEqual(
    violations.map((v) => v.rule),
    ['no-comments', 'no-comments', 'no-comments', 'no-comments'],
  );
});

test('H1 no-comments: allows INVARIANT and triple-slash reference directives, and ignores URLs/regex/templates/JSX text', () => {
  const code = [
    '/// <reference types="node" />',
    '// INVARIANT: regex validates external URL scheme',
    'export function View(host: string) {',
    '  const url = "https://example.com/a//b/*not-a-comment*/";',
    '  const re = /https?:\\/\\/example\\.com\\/\\*fake\\*\\//g;',
    '  const tpl = `https://${host}/path // not a comment ${`nested /* nope */`}`;',
    '  const ratio = 100 / 2 / 5;',
    '  return <Text>Visit https://example.com // not a comment /* nope */ {url} {re.source} {tpl} {ratio}</Text>;',
    '}',
  ].join('\n');

  assert.deepEqual(rulesOf('src/components/View.tsx', code), []);
});

test('no-type-escapes: catches any, double cast, and ts-ignore/ts-expect-error directives (even inside INVARIANT)', () => {
  const code = [
    '// @ts-ignore',
    '// INVARIANT: @ts-expect-error',
    'export function f(x: any) {',
    '  return x as unknown as string;',
    '}',
  ].join('\n');

  assert.deepEqual(rulesOf('src/lib/sample.ts', code), [
    'no-type-escapes',
    'no-type-escapes',
    'no-type-escapes',
    'no-type-escapes',
  ]);
});

test('no-type-escapes: allows strict unknown narrowing', () => {
  const code = [
    'export function asString(x: unknown): string {',
    '  return typeof x === "string" ? x : "";',
    '}',
  ].join('\n');

  assert.deepEqual(rulesOf('src/lib/sample.ts', code), []);
});

test('no-product-effects: catches useEffect and setTimeout in product UI, allows them in src/lib/hooks/', () => {
  const badUi = [
    'import { useEffect } from "react";',
    'export function Panel() {',
    '  useEffect(() => {',
    '    setTimeout(() => {}, 100);',
    '  }, []);',
    '  return null;',
    '}',
  ].join('\n');

  assert.deepEqual(rulesOf('src/components/Panel.tsx', badUi), [
    'no-product-effects',
    'no-product-effects',
    'no-product-effects',
  ]);

  assert.deepEqual(rulesOf('src/lib/hooks/usePanel.ts', badUi), []);
});

test('astryx-boundaries: catches raw div/span and inline hex/px, allows Astryx tokens and exempt layout', () => {
  const badUi = [
    'export function Card() {',
    '  return <div style={{ color: "#ff00aa", gap: "12px" }}><span>Hi</span></div>;',
    '}',
  ].join('\n');

  assert.deepEqual(rulesOf('src/components/Card.tsx', badUi), [
    'astryx-boundaries',
    'astryx-boundaries',
    'astryx-boundaries',
    'astryx-boundaries',
  ]);

  const cleanUi = [
    'export function Card() {',
    '  return <VStack><Text>var(--color-accent)</Text></VStack>;',
    '}',
  ].join('\n');

  assert.deepEqual(rulesOf('src/components/Card.tsx', cleanUi), []);
  assert.deepEqual(rulesOf('src/app/layout.tsx', badUi), []);
});

test('astryx-boundaries: exempts only Next.js Satori opengraph/twitter image routes while preserving other guardrails', () => {
  const satoriCard = [
    'import { ImageResponse } from "next/og";',
    'export default function Image() {',
    '  return new ImageResponse(<div style={{ background: "#81131e", padding: "48px" }}><span>LAIKONA</span></div>);',
    '}',
  ].join('\n');

  const exemptPaths = [
    'src/app/opengraph-image.tsx',
    'src/app/twitter-image.tsx',
    'src/app/reservar/[slug]/opengraph-image.tsx',
    'src/app/reservar/[slug]/twitter-image.tsx',
  ];

  for (const rel of exemptPaths) {
    assert.deepEqual(rulesOf(rel, satoriCard), []);
  }

  const nonExemptPaths = [
    'src/app/page.tsx',
    'src/app/reservar/[slug]/page.tsx',
    'src/app/custom-opengraph-image.tsx',
    'src/components/opengraph-image.tsx',
  ];

  for (const rel of nonExemptPaths) {
    assert.deepEqual(rulesOf(rel, satoriCard), [
      'astryx-boundaries',
      'astryx-boundaries',
      'astryx-boundaries',
      'astryx-boundaries',
    ]);
  }

  const satoriWithViolations = [
    '// forbidden comment',
    'export default function Image(data: any) {',
    '  return <div style={{ color: "#81131e" }}>{data.commissionPercent}</div>;',
    '}',
  ].join('\n');

  assert.deepEqual(
    rulesOf('src/app/reservar/[slug]/opengraph-image.tsx', satoriWithViolations),
    ['no-comments', 'no-type-escapes', 'no-internal-dto-in-public-ui'],
  );
  assert.deepEqual(
    rulesOf('src/app/opengraph-image.tsx', satoriWithViolations),
    ['no-comments', 'no-type-escapes', 'no-internal-dto-in-public-ui'],
  );
});

test('dependency-graph: enforces pure domain boundaries for booking/, public-dto.ts, sanitize.ts, availability/, loyalty/, payments/, notifications/, qr.ts, and contrast.ts', () => {
  const forbiddenPaths = [
    'src/lib/contracts/bookings.ts',
    'src/lib/contracts/operations.ts',
    'src/lib/contracts/team.ts',
    'src/lib/booking/state-machine.ts',
    'src/lib/public-dto.ts',
    'src/lib/sanitize.ts',
    'src/lib/availability/engine.ts',
    'src/lib/availability/holidays-mx.ts',
    'src/lib/loyalty/stamps.ts',
    'src/lib/payments/splits.ts',
    'src/lib/notifications/cascade.ts',
    'src/lib/qr.ts',
    'src/lib/contrast.ts',
    'src/lib/admin-links.ts',
    'src/lib/metrics/periods.ts',
    'src/lib/analytics/reports.ts',
  ];

  const badImports = [
    'import React from "react";',
    'import { NextResponse } from "next/server";',
    'import { createClient } from "@supabase/supabase-js";',
    'import { getSnapshot } from "@/lib/repositories/db";',
    'import { dispatchEmail } from "@/lib/integrations/notifications";',
    'export const x = [React, NextResponse, createClient, getSnapshot, dispatchEmail];',
  ].join('\n');

  for (const rel of forbiddenPaths) {
    assert.deepEqual(rulesOf(rel, badImports), [
      'dependency-graph',
      'dependency-graph',
      'dependency-graph',
      'dependency-graph',
      'dependency-graph',
    ]);
  }

  const cleanDomain = [
    'import { z } from "zod";',
    'import type { BookingStatus } from "@/lib/types";',
    'export const schema = z.string();',
    'export type S = BookingStatus;',
  ].join('\n');

  for (const rel of forbiddenPaths) {
    assert.deepEqual(rulesOf(rel, cleanDomain), []);
  }

  const badComponent = [
    'import { getSnapshot } from "@/lib/repositories/db";',
    'import { requireAdmin } from "@/lib/auth/admin-session";',
    'export const x = [getSnapshot, requireAdmin];',
  ].join('\n');

  assert.deepEqual(rulesOf('src/components/Widget.tsx', badComponent), [
    'dependency-graph',
    'dependency-graph',
  ]);
});

test('H2 admin-auth-required: requires requireAdmin in every exported admin route handler except session/route.ts', () => {
  const missingAuth = [
    'import { getAdminSession } from "@/lib/auth/admin-session";',
    'export async function GET() {',
    '  const session = await getAdminSession();',
    '  return Response.json({ ok: Boolean(session) });',
    '}',
  ].join('\n');

  assert.deepEqual(
    rulesOf('src/app/api/admin/overview/route.ts', missingAuth).filter(
      (r) => r === 'admin-auth-required',
    ),
    ['admin-auth-required'],
  );

  const partialAuth = [
    'import { requireAdmin } from "@/lib/auth/admin-session";',
    'export async function GET() {',
    '  await requireAdmin();',
    '  return Response.json({ ok: true });',
    '}',
    'export async function POST() {',
    '  return Response.json({ ok: true });',
    '}',
  ].join('\n');

  assert.deepEqual(
    rulesOf('src/app/api/admin/bookings/route.ts', partialAuth).filter(
      (r) => r === 'admin-auth-required',
    ),
    ['admin-auth-required'],
  );

  const validAuth = [
    'import { requireAdmin } from "@/lib/auth/admin-session";',
    'import { ADMIN_PRIVATE_HEADERS } from "@/lib/http/admin-headers";',
    'export async function GET() {',
    '  await requireAdmin(["owner", "admin"]);',
    '  return Response.json({ ok: true }, { headers: ADMIN_PRIVATE_HEADERS });',
    '}',
    'export const POST = async () => {',
    '  await requireAdmin();',
    '  return Response.json({ ok: true }, { headers: ADMIN_PRIVATE_HEADERS });',
    '};',
  ].join('\n');

  assert.deepEqual(rulesOf('src/app/api/admin/bookings/route.ts', validAuth), []);
  assert.deepEqual(
    rulesOf('src/app/api/admin/session/route.ts', missingAuth).filter(
      (r) => r === 'admin-auth-required',
    ),
    [],
  );
  assert.deepEqual(
    rulesOf('src/app/api/public/bootstrap/route.ts', missingAuth).filter(
      (r) => r === 'admin-auth-required',
    ),
    [],
  );
});

test('file-size: new UI files stay under the limit and big legacy files cannot grow', () => {
  const lines = (n) => Array.from({ length: n }, (_, i) => `export const v${i} = ${i};`).join('\n');
  assert.ok(!rulesOf('src/components/Small.tsx', lines(FILE_SIZE_LIMIT)).includes('file-size'));
  assert.ok(rulesOf('src/components/Big.tsx', lines(FILE_SIZE_LIMIT + 1)).includes('file-size'));
  assert.ok(!rulesOf('src/lib/big-domain.ts', lines(FILE_SIZE_LIMIT + 1)).includes('file-size'));
  assert.ok(!rulesOf('src/components/Big.test.tsx', lines(FILE_SIZE_LIMIT + 1)).includes('file-size'));
  for (const [rel, baseline] of Object.entries(FILE_SIZE_BASELINE)) {
    assert.ok(!rulesOf(rel, lines(baseline)).includes('file-size'));
    assert.ok(rulesOf(rel, lines(baseline + 1)).includes('file-size'));
  }
});

test('api-route-protected: public API routes need a rate limit or requireAdmin', () => {
  const unguarded = ['export async function POST() {', '  return Response.json({ ok: true });', '}'].join('\n');
  const limited = [
    'import { checkRateLimit } from "@/lib/rate-limit";',
    'export async function POST(request: Request) {',
    '  const limit = checkRateLimit(request, "x", 5, 60_000);',
    '  return Response.json({ ok: limit.allowed });',
    '}',
  ].join('\n');

  assert.deepEqual(isolatedRulesOf('src/app/api/waitlist/route.ts', unguarded), ['api-route-protected']);
  assert.deepEqual(isolatedRulesOf('src/app/api/waitlist/route.ts', limited), []);
  assert.deepEqual(isolatedRulesOf('src/app/api/cron/reminders/route.ts', unguarded), []);
  assert.deepEqual(isolatedRulesOf('src/app/api/webhooks/whatsapp/route.ts', unguarded), []);
  assert.deepEqual(
    isolatedRulesOf('src/app/api/integrations/google/callback/route.ts', unguarded),
    [],
  );
  assert.deepEqual(isolatedRulesOf('src/app/api/admin/bookings/route.ts', unguarded), []);
});

test('H2 no-demo-bypass-headers: blocks x-*-demo-* headers in src/** except *.test.ts', () => {
  const badWebhook = [
    'export function check(headers: Headers) {',
    '  return headers.get("x-nails-demo-simulate") === "1";',
    '}',
  ].join('\n');

  assert.deepEqual(
    rulesOf('src/app/api/webhooks/whatsapp/route.ts', badWebhook),
    ['no-demo-bypass-headers'],
  );

  const badClientHeader = [
    'export const hdrs = { "X-Demo-Bypass": "1" };',
  ].join('\n');

  assert.deepEqual(
    rulesOf('src/app/admin/integraciones/page.tsx', badClientHeader),
    ['no-demo-bypass-headers'],
  );

  assert.deepEqual(
    rulesOf('src/app/api/webhooks/whatsapp/route.test.ts', badWebhook),
    [],
  );

  const cleanHeader = [
    'export function check(headers: Headers) {',
    '  return headers.get("x-hub-signature-256");',
    '}',
  ].join('\n');

  assert.deepEqual(
    rulesOf('src/app/api/webhooks/whatsapp/route.ts', cleanHeader),
    [],
  );
});

test('H2 no-secret-fallbacks: forbids hardcoded non-empty fallbacks on secret/token/key/password env vars', () => {
  const bad = [
    'export const a = process.env.WHATSAPP_VERIFY_TOKEN || "nails-demo-verify";',
    'export const b = process.env.CRON_SECRET ?? "dev-secret";',
    'export const c = process.env.ADMIN_API_KEY || `fallback`;',
    'export const d = process.env["DB_PASSWORD"] ?? "pass";',
  ].join('\n');

  assert.deepEqual(rulesOf('src/app/api/webhooks/whatsapp/route.ts', bad), [
    'no-secret-fallbacks',
    'no-secret-fallbacks',
    'no-secret-fallbacks',
    'no-secret-fallbacks',
  ]);

  const clean = [
    'export const appUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";',
    'export const fromEmail = process.env.RESEND_FROM_EMAIL || "studio@example.com";',
    'export const emptyFallback = process.env.WHATSAPP_VERIFY_TOKEN || "";',
    'export const strictSecret = process.env.CRON_SECRET;',
  ].join('\n');

  assert.deepEqual(rulesOf('src/lib/env.ts', clean), []);
});

test('H2 no-privileged-public-fields: forbids forceConfirmed/source/role in Zod schemas of src/app/api/bookings/route.ts', () => {
  const bad = [
    'import { z } from "zod";',
    'const createBookingSchema = z.object({',
    '  serviceId: z.string(),',
    '  forceConfirmed: z.boolean().optional(),',
    '  source: z.enum(["web", "manual"]).optional(),',
    '  role: z.string().optional(),',
    '});',
    'export { createBookingSchema };',
  ].join('\n');

  assert.deepEqual(rulesOf('src/app/api/bookings/route.ts', bad), [
    'no-privileged-public-fields',
    'no-privileged-public-fields',
    'no-privileged-public-fields',
  ]);

  const clean = [
    'import { z } from "zod";',
    'const createBookingSchema = z.object({',
    '  serviceId: z.string(),',
    '  startAt: z.string(),',
    '});',
    'export function buildPayload(input: z.infer<typeof createBookingSchema>) {',
    '  return { ...input, source: "web", forceConfirmed: false };',
    '}',
  ].join('\n');

  assert.deepEqual(rulesOf('src/app/api/bookings/route.ts', clean), []);

  const adminWithAuth = [
    bad,
    'import { ADMIN_PRIVATE_HEADERS } from "@/lib/http/admin-headers";',
    'export async function POST() {',
    '  await requireAdmin(["owner"]);',
    '  return Response.json({ ok: true }, { headers: ADMIN_PRIVATE_HEADERS });',
    '}',
  ].join('\n');
  assert.deepEqual(rulesOf('src/app/api/admin/team/route.ts', adminWithAuth), []);

  const badContract = [
    'import { z } from "zod";',
    'export const PublicCreateBookingSchema = z.object({',
    '  serviceId: z.string(),',
    '  forceConfirmed: z.boolean().optional(),',
    '  source: z.enum(["web", "manual"]).optional(),',
    '  role: z.string().optional(),',
    '});',
    'export const AdminCreateBookingSchema = z.object({',
    '  serviceId: z.string(),',
    '  forceConfirmed: z.boolean().default(true),',
    '  source: z.enum(["manual", "walk_in"]).default("manual"),',
    '});',
  ].join('\n');
  assert.deepEqual(rulesOf('src/lib/contracts/bookings.ts', badContract), [
    'no-privileged-public-fields',
    'no-privileged-public-fields',
    'no-privileged-public-fields',
  ]);
});

test('§8 no-inplace-array-mutation: forbids .sort/.reverse/.splice in src/app/** and src/components/** (except *.test.ts)', () => {
  const bad = [
    'export function reorder(items: number[]) {',
    '  items.sort((a, b) => a - b);',
    '  items.reverse();',
    '  items.splice(0, 1);',
    '  return items;',
    '}',
  ].join('\n');

  assert.deepEqual(rulesOf('src/app/page.tsx', bad), [
    'no-inplace-array-mutation',
    'no-inplace-array-mutation',
    'no-inplace-array-mutation',
  ]);
  assert.deepEqual(rulesOf('src/components/List.tsx', bad), [
    'no-inplace-array-mutation',
    'no-inplace-array-mutation',
    'no-inplace-array-mutation',
  ]);
  assert.deepEqual(rulesOf('src/components/List.test.ts', bad), []);
  assert.deepEqual(rulesOf('src/lib/availability/engine.ts', bad), []);

  const clean = [
    'export function reorder(items: number[]) {',
    '  return items.toSorted((a, b) => a - b).toReversed().toSpliced(0, 1);',
    '}',
  ].join('\n');

  assert.deepEqual(rulesOf('src/app/page.tsx', clean), []);
});

test('§8 no-raw-csv-join: forbids .join(",") and .join() in non-test files containing text/csv', () => {
  const bad = [
    'export function exportCsv(rows: string[][]) {',
    '  const body = rows.map((r) => r.join(",")).join("\\n");',
    '  const fallback = rows.map((r) => r.join()).join("\\n");',
    '  return new Response(body + fallback, { headers: { "Content-Type": "text/csv; charset=utf-8" } });',
    '}',
  ].join('\n');

  assert.deepEqual(
    rulesOf('src/app/api/admin/operations/route.ts', bad).filter((r) => r === 'no-raw-csv-join'),
    ['no-raw-csv-join', 'no-raw-csv-join'],
  );

  assert.deepEqual(rulesOf('src/app/api/admin/operations/route.test.ts', bad), []);

  const cleanCsv = [
    'import { serializeCsvRow } from "@/lib/sanitize";',
    'export function exportCsv(rows: string[][]) {',
    '  const body = rows.map((r) => serializeCsvRow(r)).join("\\n");',
    '  return new Response(body, { headers: { "Content-Type": "text/csv; charset=utf-8" } });',
    '}',
  ].join('\n');

  assert.deepEqual(
    rulesOf('src/app/api/admin/operations/route.ts', cleanCsv).filter((r) => r === 'no-raw-csv-join'),
    [],
  );

  const cleanNonCsv = [
    'export function listTags(tags: string[]) {',
    '  return tags.join(",");',
    '}',
  ].join('\n');

  assert.deepEqual(rulesOf('src/lib/format.ts', cleanNonCsv), []);
});

test('§8 no-snapshot-mutation: catches direct and derived mutations on getSnapshot() variables, allows immutable copies and tests', () => {
  const badDirect = [
    'import { getSnapshot } from "@/lib/repositories/db";',
    'export function mutate(item: unknown) {',
    '  const db = getSnapshot();',
    '  db.settings.name = "Hacked";',
    '  db.bookings.push(item);',
    '  db.services.splice(0, 1);',
    '  db.gallery.sort();',
    '}',
  ].join('\n');

  assert.deepEqual(rulesOf('src/lib/use-cases/bad.ts', badDirect), [
    'no-snapshot-mutation',
    'no-snapshot-mutation',
    'no-snapshot-mutation',
    'no-snapshot-mutation',
  ]);

  const badDerived = [
    'import { getRepository } from "@/lib/repositories/db";',
    'export async function cronRun() {',
    '  const db = await getRepository().getSnapshot();',
    '  const due = db.notifications.filter((n) => n.status === "pending");',
    '  for (const item of due) {',
    '    item.status = "sent";',
    '  }',
    '  const { bookings } = await getRepository().getSnapshot();',
    '  bookings.push({});',
    '}',
  ].join('\n');

  assert.deepEqual(rulesOf('src/app/api/cron/reminders/route.ts', badDerived), [
    'no-snapshot-mutation',
    'no-snapshot-mutation',
  ]);

  assert.deepEqual(rulesOf('src/lib/repositories/db.test.ts', badDirect), []);

  const clean = [
    'import { getSnapshot } from "@/lib/repositories/db";',
    'export function readOnly() {',
    '  const db = getSnapshot();',
    '  const settingsCopy = { ...db.settings };',
    '  settingsCopy.name = "Local Copy";',
    '  const sorted = db.gallery.toSorted((a, b) => a.displayOrder - b.displayOrder);',
    '  const mapped = db.notifications.map((n) => ({ ...n, status: "sent" }));',
    '  mapped.push({ status: "sent" });',
    '  return { settingsCopy, sorted, mapped };',
    '}',
  ].join('\n');

  assert.deepEqual(rulesOf('src/lib/use-cases/good.ts', clean), []);
});

test('§8 no-internal-dto-in-public-ui: blocks commissionPercent and defaultCommissionPercent in public UI files', () => {
  const publicFiles = [
    'src/app/page.tsx',
    'src/app/reservar/page.tsx',
    'src/app/reservar/[slug]/page.tsx',
    'src/components/LandingView.tsx',
    'src/components/BookingWidget.tsx',
    'src/components/ManageBookingView.tsx',
  ];

  const badPublic = [
    'export function show(staff: { commissionPercent: number }, settings: { defaultCommissionPercent: number }) {',
    '  const viaKey = staff["commissionPercent"];',
    '  return staff.commissionPercent + settings.defaultCommissionPercent + viaKey;',
    '}',
  ].join('\n');

  for (const rel of publicFiles) {
    assert.deepEqual(rulesOf(rel, badPublic), [
      'no-internal-dto-in-public-ui',
      'no-internal-dto-in-public-ui',
      'no-internal-dto-in-public-ui',
      'no-internal-dto-in-public-ui',
      'no-internal-dto-in-public-ui',
    ]);
  }

  const cleanPublic = [
    'import type { PublicStaffDTO, PublicSettingsDTO } from "@/lib/public-dto";',
    'export function show(staff: PublicStaffDTO, settings: PublicSettingsDTO) {',
    '  return `${staff.name} - ${settings.name}`;',
    '}',
  ].join('\n');

  for (const rel of publicFiles) {
    assert.deepEqual(rulesOf(rel, cleanPublic), []);
  }

  assert.deepEqual(rulesOf('src/app/admin/equipo/page.tsx', badPublic), []);
});

test('§8 no-raw-html-interpolation: flags unescaped interpolations in HTML templates of notifications.ts and allows escapeHtml patterns', () => {
  const badEmail = [
    'export function renderEmail(params: { settings: { name: string; address: string }; bodyText: string; manageUrl: string }) {',
    '  const raw = params.manageUrl;',
    '  return `',
    '    <div>',
    '      <h2>${params.settings.name}</h2>',
    '      <p>${params.bodyText.replace(/\\n/g, "<br/>")}</p>',
    '      <a href="${raw}">Link</a>',
    '      <p>${params.settings.address}</p>',
    '    </div>',
    '  `;',
    '}',
  ].join('\n');

  assert.deepEqual(
    rulesOf('src/lib/integrations/notifications.ts', badEmail),
    [
      'no-raw-html-interpolation',
      'no-raw-html-interpolation',
      'no-raw-html-interpolation',
      'no-raw-html-interpolation',
    ],
  );

  const cleanEmail = [
    'import { escapeHtml } from "../sanitize";',
    'function formatBodyHtml(text: string): string {',
    '  return escapeHtml(text).replace(/\\n/g, "<br/>");',
    '}',
    'export function renderEmail(params: { settings: { name: string; address: string }; bodyText: string; manageUrl: string; amount: number }) {',
    '  const fromEmail = `${params.settings.name} <onboarding@resend.dev>`;',
    '  const safeName = escapeHtml(params.settings.name);',
    '  const safeAddress = escapeHtml(params.settings.address);',
    '  const safeLines = params.bodyText.split("\\n").map((line) => escapeHtml(line)).join("<br/>");',
    '  const html = `',
    '    <div>',
    '      <h2>${safeName}</h2>',
    '      <p>${escapeHtml(params.bodyText).replace(/\\n/g, "<br/>")}</p>',
    '      <p>${formatBodyHtml(params.bodyText)}</p>',
    '      <p>${safeLines}</p>',
    '      <a href="${escapeHtml(params.manageUrl)}">Ver</a>',
    '      <p>${safeAddress} (${params.amount.toFixed(2)})</p>',
    '    </div>',
    '  `;',
    '  return { fromEmail, html };',
    '}',
  ].join('\n');

  assert.deepEqual(
    rulesOf('src/lib/integrations/notifications.ts', cleanEmail),
    [],
  );

  const badConditional = [
    'import { escapeHtml } from "../sanitize";',
    'export function render(a: string, b: string) {',
    '  return `<p>${a || escapeHtml(b)}</p>`;',
    '}',
  ].join('\n');

  assert.deepEqual(
    rulesOf('src/lib/integrations/notifications.ts', badConditional),
    ['no-raw-html-interpolation'],
  );
});

test('A4 no-unsafe-db-cast: forbids "as DemoDatabase" anywhere in src/** and allows Zod parseDemoDatabase', () => {
  const bad = [
    'import type { DemoDatabase } from "../types";',
    'export function load(raw: string) {',
    '  const a = JSON.parse(raw) as DemoDatabase;',
    '  const b = <DemoDatabase>JSON.parse(raw);',
    '  return [a, b];',
    '}',
  ].join('\n');

  assert.deepEqual(rulesOf('src/lib/repositories/db.ts', bad), [
    'no-unsafe-db-cast',
    'no-unsafe-db-cast',
  ]);
  assert.deepEqual(rulesOf('src/lib/repositories/db.test.ts', bad), [
    'no-unsafe-db-cast',
    'no-unsafe-db-cast',
  ]);

  const clean = [
    'import { parseDemoDatabase } from "./schema";',
    'export function load(raw: string) {',
    '  return parseDemoDatabase(JSON.parse(raw));',
    '}',
  ].join('\n');

  assert.deepEqual(rulesOf('src/lib/repositories/db.ts', clean), []);
});

test('G2 no-direct-math-random: forbids Math.random() in src/lib/** except clock.ts and *.test.ts', () => {
  const bad = [
    'export function makeId() {',
    '  return `${Math.random()}-${Math["random"]()}`;',
    '}',
  ].join('\n');

  assert.deepEqual(rulesOf('src/lib/repositories/db.ts', bad), [
    'no-direct-math-random',
    'no-direct-math-random',
  ]);
  assert.deepEqual(rulesOf('src/lib/integrations/notifications.ts', bad), [
    'no-direct-math-random',
    'no-direct-math-random',
  ]);
  assert.deepEqual(rulesOf('src/lib/hooks/useSessionToken.ts', bad), [
    'no-direct-math-random',
    'no-direct-math-random',
  ]);

  assert.deepEqual(rulesOf('src/lib/clock.ts', bad), []);
  assert.deepEqual(rulesOf('src/lib/repositories/db.test.ts', bad), []);

  const clean = [
    'import { randomUUID } from "node:crypto";',
    'export function makeId() {',
    '  return randomUUID();',
    '}',
  ].join('\n');

  assert.deepEqual(rulesOf('src/lib/repositories/db.ts', clean), []);
});

test('G2 dependency-graph: src/lib/clock.ts allows node:crypto and blocks React/Next/Supabase/repositories', () => {
  const cleanClock = [
    'import { randomUUID, randomBytes } from "node:crypto";',
    'export function nextId() {',
    '  return randomUUID() + randomBytes(2).toString("hex");',
    '}',
  ].join('\n');

  assert.deepEqual(rulesOf('src/lib/clock.ts', cleanClock), []);

  const badClock = [
    'import React from "react";',
    'import { NextResponse } from "next/server";',
    'import { createClient } from "@supabase/supabase-js";',
    'import { getSnapshot } from "@/lib/repositories/db";',
    'export const refs = [React, NextResponse, createClient, getSnapshot];',
  ].join('\n');

  assert.deepEqual(rulesOf('src/lib/clock.ts', badClock), [
    'dependency-graph',
    'dependency-graph',
    'dependency-graph',
    'dependency-graph',
  ]);
});

test('M3 checkSeedParity: passes on synced demo-seed.ts + seed.sql and catches slug/price/comment drift', () => {
  const demoSeed = fs.readFileSync('src/lib/demo-seed.ts', 'utf-8');
  const seedSql = fs.readFileSync('supabase/seed.sql', 'utf-8');

  const okRes = checkSeedParity(demoSeed, seedSql);
  assert.equal(okRes.ok, true);
  assert.deepEqual(okRes.diffs, []);
  assert.equal(okRes.counts.staff, 3);
  assert.equal(okRes.counts.services, 9);
  assert.equal(okRes.counts.coupons, 2);

  const driftedSql = seedSql
    .replace("'GIFT500'", "'GIFT999'")
    .replace('35000', '36000');
  const driftRes = checkSeedParity(demoSeed, driftedSql);
  assert.equal(driftRes.ok, false);
  assert.ok(driftRes.diffs.some((d) => d.includes('GIFT500')));
  assert.ok(driftRes.diffs.some((d) => d.includes('rubber')));
});

test('W5 no-localhost-in-seo: forbids literal localhost URLs in SEO/metadata files and allows getSiteOrigin() and tests', () => {
  const badSeo = [
    'export const fallbackA = "http://localhost:3000";',
    'export const fallbackB = "https://localhost";',
    'export const sitemapUrl = `http://localhost:3000/sitemap.xml`;',
    'export const dynamicUrl = `http://localhost:3000${"/reservar"}`;',
  ].join('\n');

  const guardedSeoFiles = [
    'src/app/robots.ts',
    'src/app/sitemap.ts',
    'src/app/layout.tsx',
    'src/lib/seo/site-url.ts',
    'src/lib/seo/structured-data.ts',
  ];

  for (const rel of guardedSeoFiles) {
    assert.deepEqual(rulesOf(rel, badSeo), [
      'no-localhost-in-seo',
      'no-localhost-in-seo',
      'no-localhost-in-seo',
      'no-localhost-in-seo',
    ]);
  }

  assert.deepEqual(rulesOf('src/lib/seo/site-url.test.ts', badSeo), []);
  assert.deepEqual(rulesOf('src/lib/seo/structured-data.test.ts', badSeo), []);
  assert.deepEqual(rulesOf('src/lib/env.ts', badSeo), []);

  const cleanSeo = [
    'const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1"]);',
    'export function resolveOrigin(host: string) {',
    '  if (LOOPBACK_HOSTS.has(host) || host.endsWith(".localhost")) {',
    '    return "https://laikonanails.com";',
    '  }',
    '  return `https://${host}`;',
    '}',
  ].join('\n');

  for (const rel of guardedSeoFiles) {
    assert.deepEqual(rulesOf(rel, cleanSeo), []);
  }
});

test('W5 no-sensitive-admin-secrets-in-api: blocks raw admin secrets and unsanitized settings/calendarConnections in NextResponse.json, allows DTO sanitizers', () => {
  const badDirectSecrets = [
    'import { NextResponse } from "next/server";',
    'import { requireAdmin } from "@/lib/auth/admin-session";',
    'import { getRepository } from "@/lib/repositories/db";',
    'export async function GET() {',
    '  await requireAdmin();',
    '  const db = await getRepository().getSnapshot();',
    '  const pin = db.settings.ownerPinHash;',
    '  const conn = db.calendarConnections[0];',
    '  return NextResponse.json({',
    '    ownerPinHash: pin,',
    '    accessTokenEncrypted: conn?.accessTokenEncrypted,',
    '    refreshTokenEncrypted: conn?.refreshTokenEncrypted,',
    '  });',
    '}',
  ].join('\n');

  assert.deepEqual(
    rulesOf('src/app/api/admin/overview/route.ts', badDirectSecrets).filter(
      (r) => r === 'no-sensitive-admin-secrets-in-api',
    ),
    [
      'no-sensitive-admin-secrets-in-api',
      'no-sensitive-admin-secrets-in-api',
      'no-sensitive-admin-secrets-in-api',
    ],
  );

  const badRawModels = [
    'import { NextResponse } from "next/server";',
    'import { requireAdmin } from "@/lib/auth/admin-session";',
    'import { getRepository, updateSalonSettings, updateCalendarConnection, saveOnboardingSetup } from "@/lib/repositories/db";',
    'function scopeByStaff<T>(items: T[]) { return items; }',
    'export async function POST() {',
    '  await requireAdmin();',
    '  const db = await getRepository().getSnapshot();',
    '  const updatedSettings = await updateSalonSettings({});',
    '  const updatedConn = await updateCalendarConnection("s1", {});',
    '  const scopedConns = scopeByStaff(db.calendarConnections);',
    '  const onboarding = await saveOnboardingSetup({});',
    '  return NextResponse.json({',
    '    rawDbSettings: db.settings,',
    '    updatedSettings,',
    '    updatedConn,',
    '    scopedConns,',
    '    onboarding,',
    '  });',
    '}',
  ].join('\n');

  assert.deepEqual(
    rulesOf('src/app/api/admin/brand/route.ts', badRawModels).filter(
      (r) => r === 'no-sensitive-admin-secrets-in-api',
    ),
    [
      'no-sensitive-admin-secrets-in-api',
      'no-sensitive-admin-secrets-in-api',
      'no-sensitive-admin-secrets-in-api',
      'no-sensitive-admin-secrets-in-api',
      'no-sensitive-admin-secrets-in-api',
    ],
  );

  const cleanSanitizedApi = [
    'import { NextResponse } from "next/server";',
    'import { requireAdmin } from "@/lib/auth/admin-session";',
    'import { ADMIN_PRIVATE_HEADERS } from "@/lib/http/admin-headers";',
    'import { toAdminCalendarConnectionDTO, toAdminSettingsDTO, toPublicSettingsDTO } from "@/lib/public-dto";',
    'import { getRepository, saveOnboardingSetup, updateCalendarConnection, updateSalonSettings } from "@/lib/repositories/db";',
    'function scopeByStaff<T>(items: T[]) { return items; }',
    'export async function POST() {',
    '  await requireAdmin();',
    '  const db = await getRepository().getSnapshot();',
    '  const pinGate = Boolean(db.settings.ownerPinEnabled && db.settings.ownerPinHash);',
    '  const baseSettings = toAdminSettingsDTO(db.settings);',
    '  const safeSettings = { ...baseSettings, defaultCommissionPercent: 0 };',
    '  const updated = await updateSalonSettings({ ownerPinHash: null });',
    '  const connection = await updateCalendarConnection("s1", {});',
    '  const scopedConnections = scopeByStaff(db.calendarConnections).map(toAdminCalendarConnectionDTO);',
    '  const onboarding = await saveOnboardingSetup({});',
    '  return NextResponse.json({',
    '    ...onboarding,',
    '    pinGate,',
    '    salonName: db.settings.name,',
    '    settings: toAdminSettingsDTO(onboarding.settings),',
    '    overviewSettings: safeSettings,',
    '    publicSettings: toPublicSettingsDTO(updated),',
    '    connection: toAdminCalendarConnectionDTO(connection),',
    '    calendarConnections: scopedConnections,',
    '  }, { headers: ADMIN_PRIVATE_HEADERS });',
    '}',
  ].join('\n');

  assert.deepEqual(
    rulesOf('src/app/api/admin/overview/route.ts', cleanSanitizedApi),
    [],
  );

  assert.deepEqual(
    rulesOf('src/app/api/security.test.ts', badDirectSecrets),
    [],
  );
});

test('no-sync-snapshot-in-app: blocks sync getSnapshot import in src/app/** and allows getRepository().getSnapshot()', () => {
  const badSyncImport = [
    'import { getSnapshot } from "@/lib/repositories/db";',
    'export async function GET() {',
    '  const db = getSnapshot();',
    '  return Response.json({ count: db.services.length });',
    '}',
  ].join('\n');

  assert.deepEqual(rulesOf('src/app/api/public/bootstrap/route.ts', badSyncImport), [
    'no-sync-snapshot-in-app',
  ]);
  assert.deepEqual(rulesOf('src/app/api/security.test.ts', badSyncImport), []);

  const goodAsyncImport = [
    'import { getRepository } from "@/lib/repositories/db";',
    'export async function GET() {',
    '  const db = await getRepository().getSnapshot();',
    '  return Response.json({ count: db.services.length });',
    '}',
  ].join('\n');

  assert.deepEqual(rulesOf('src/app/api/public/bootstrap/route.ts', goodAsyncImport), []);
});

test('css-scroll-driven-unguarded: animation-timeline must live inside @supports + reduced-motion no-preference', async () => {
  const { checkCssText } = await import('./check-guardrails.mjs');
  const cssRules = (css) => checkCssText('src/app/landing.css', css).map((v) => v.rule);

  assert.deepEqual(cssRules('.a { animation: up linear both; animation-timeline: view(); }'), [
    'css-scroll-driven-unguarded',
  ]);
  assert.deepEqual(
    cssRules('@supports (animation-timeline: view()) { .a { animation-timeline: view(); animation-range: entry 0% entry 50%; } }'),
    ['css-scroll-driven-unguarded', 'css-scroll-driven-unguarded'],
  );
  assert.deepEqual(
    cssRules('@media (prefers-reduced-motion: no-preference) { .a { view-timeline-name: --x; } }'),
    ['css-scroll-driven-unguarded'],
  );
  assert.deepEqual(
    cssRules('@media (prefers-reduced-motion: no-preference) { @supports (animation-timeline: view()) { .a { animation: up linear both; animation-timeline: view(); } } }'),
    [],
  );
  assert.deepEqual(
    cssRules('@supports (animation-timeline: view()) { @media (prefers-reduced-motion: no-preference) { .a { animation-timeline: view(); } } }'),
    [],
  );
  assert.deepEqual(
    cssRules('@media (prefers-reduced-motion: reduce) { .a { animation-timeline: auto !important; } }'),
    [],
  );
  assert.deepEqual(
    cssRules('@keyframes up { from { opacity: 0; } to { opacity: 1; } } .b { content: "{"; opacity: 0; }'),
    [],
  );
});

test('css-scroll-driven-hidden-start: hidden start state of a view() reveal must stay inside the guard', async () => {
  const { checkCssText } = await import('./check-guardrails.mjs');
  const css = [
    '.lk-reveal { opacity: 0; }',
    '@media (prefers-reduced-motion: no-preference) {',
    '  @supports (animation-timeline: view()) {',
    '    .lk-reveal, .lk-pop { animation: up linear both; animation-timeline: view(); }',
    '    .lk-pop { opacity: 0; }',
    '  }',
    '}',
  ].join('\n');
  const violations = checkCssText('src/app/landing.css', css);
  assert.deepEqual(violations.map((v) => [v.rule, v.line]), [['css-scroll-driven-hidden-start', 1]]);
});

test('css-hover-ungated: :hover rules must live inside @media (hover: hover)', async () => {
  const { checkCssText } = await import('./check-guardrails.mjs');
  const hoverViolations = (css) =>
    checkCssText('src/app/admin/admin.css', css)
      .filter((v) => v.rule === 'css-hover-ungated')
      .map((v) => v.line);

  assert.deepEqual(hoverViolations('.a:hover {\n  color: red;\n  background: blue;\n}'), [2]);
  assert.deepEqual(hoverViolations('.a:focus-visible, .b:hover { color: red; }\n.a:hover { color: blue; }'), [1, 2]);
  assert.deepEqual(hoverViolations('@media (max-width: 40rem) { .a:hover { color: red; } }'), [1]);
  assert.deepEqual(hoverViolations('@media (hover: hover) { .a:hover { color: red; } }'), []);
  assert.deepEqual(hoverViolations('@media (hover: hover) and (pointer: fine) { .a:hover .b { opacity: 1; } }'), []);
  assert.deepEqual(
    hoverViolations('@media (prefers-reduced-motion: reduce) { @media (hover: hover) { .a:hover { transform: none; } } }'),
    [],
  );
  assert.deepEqual(hoverViolations('.a:focus-visible, .a:active { color: red; }'), []);
});

test('css guardrails: real stylesheets under src are clean', async () => {
  const { checkCssText } = await import('./check-guardrails.mjs');
  for (const file of [
    'src/app/landing.css',
    'src/app/globals.css',
    'src/app/booking.css',
    'src/app/cita.css',
    'src/app/portal.css',
    'src/app/admin/admin.css',
  ]) {
    if (!fs.existsSync(file)) continue;
    assert.deepEqual(checkCssText(file, fs.readFileSync(file, 'utf-8')), [], file);
  }
});

test('admin-no-entrance-motion: page/tab/list entrance classes are banned in /admin only', () => {
  const rulesOf = (rel, text) =>
    checkSourceText(rel, text)
      .filter((v) => v.rule === 'admin-no-entrance-motion')
      .map((v) => v.line);
  const component = (cls) =>
    [
      "import { VStack } from '@astryxdesign/core/VStack';",
      `export function X({ ok }: { ok: boolean }) { return <VStack className=${cls} gap={2}>x</VStack>; }`,
    ].join('\n');

  assert.deepEqual(rulesOf('src/app/admin/caja/page.tsx', component('"ad-page fx-fade-up"')), [2]);
  assert.deepEqual(rulesOf('src/components/admin/caja/CajaSummaryTab.tsx', component('"fx-step-in"')), [2]);
  assert.deepEqual(rulesOf('src/components/admin/citas/WaitlistPanel.tsx', component("{ok ? 'ad-row-list fx-stagger' : 'ad-row-list'}")), [2]);
  assert.deepEqual(rulesOf('src/components/admin/citas/WaitlistPanel.tsx', component('{`fx-step-in ${ok ? "a" : "b"}`}')), [2]);
  assert.deepEqual(rulesOf('src/components/ui/PageHeader.tsx', component('{`ad-page-head fx-fade-up ${ok ? "a" : "b"}`}')), [2]);
  assert.deepEqual(rulesOf('src/components/admin/citas/CheckoutReceiptView.tsx', component('"fx-drawer-in"')), [2]);
  assert.deepEqual(rulesOf('src/components/admin/dashboard/DashboardAttentionCard.tsx', component('"ad-card ad-enter"')), [2]);
  assert.deepEqual(rulesOf('src/components/admin/citas/WaitlistPanel.tsx', component('"fx-pop fx-press"')), []);
  assert.deepEqual(rulesOf('src/components/admin/citas/WaitlistPanel.tsx', component('"fx-step-inner"')), []);
  assert.deepEqual(rulesOf('src/components/booking/ScheduleStep.tsx', component('"fx-step-in"')), []);
});

test('admin-form-dialog: raw <Dialog purpose="form"> in admin must go through FormDialog', () => {
  const raw = [
    "import { Dialog } from '@astryxdesign/core/Dialog';",
    'export function EditThing({ open }: { open: boolean }) {',
    '  return <Dialog isOpen={open} onOpenChange={() => undefined} purpose="form">x</Dialog>;',
    '}',
  ].join('\n');
  const braced = raw.replace('purpose="form"', "purpose={'form'}");
  const info = raw.replace('purpose="form"', 'purpose="info"');

  assert.deepEqual(rulesOf('src/components/admin/equipo/EditThing.tsx', raw), ['admin-form-dialog']);
  assert.deepEqual(rulesOf('src/app/admin/servicios/page.tsx', braced), ['admin-form-dialog']);
  assert.deepEqual(rulesOf('src/components/admin/equipo/EditThing.tsx', info), []);
  assert.deepEqual(rulesOf('src/components/booking/EditThing.tsx', raw), []);
  assert.deepEqual(rulesOf('src/components/admin/ajustes/OwnerPinDialog.tsx', raw), []);
});

test('no-raw-admin-links: blocks hardcoded /admin/<mod>?... query strings outside src/lib/admin-links.ts and tests, allows /api/admin/? and queryless /admin paths', () => {
  const badLinks = [
    'export function build(id: string, base: string, qs: string) {',
    '  const a = "/admin/citas?new=1";',
    '  const b = `/admin/citas?collect=${id}`;',
    '  const c = `${base}/admin/caja?tab=anticipos`;',
    '  const d = `/admin/whatsapp?${qs}`;',
    '  const e = "https://laikona.mx/admin/integraciones?google=connected";',
    '  const f = "/admin?period=7d";',
    '  return [a, b, c, d, e, f];',
    '}',
  ].join('\n');

  assert.deepEqual(rulesOf('src/components/admin/Sample.tsx', badLinks), [
    'no-raw-admin-links',
    'no-raw-admin-links',
    'no-raw-admin-links',
    'no-raw-admin-links',
    'no-raw-admin-links',
    'no-raw-admin-links',
  ]);
  assert.deepEqual(rulesOf('src/lib/cita/studio-bar.ts', badLinks), [
    'no-raw-admin-links',
    'no-raw-admin-links',
    'no-raw-admin-links',
    'no-raw-admin-links',
    'no-raw-admin-links',
    'no-raw-admin-links',
  ]);
  assert.deepEqual(rulesOf('src/lib/admin-links.ts', badLinks), []);
  assert.deepEqual(rulesOf('src/lib/admin-links.test.ts', badLinks), []);

  const cleanLinks = [
    'import { agendaHref, cajaHref } from "@/lib/admin-links";',
    'export function build(id: string) {',
    '  const a = "/admin/citas";',
    '  const b = "/api/admin/clients?inactiveDays=30";',
    '  const c = `/api/admin/bookings?from=${id}`;',
    '  const d = agendaHref({ collect: id });',
    '  const e = cajaHref({ tab: "anticipos" });',
    '  return [a, b, c, d, e];',
    '}',
  ].join('\n');

  assert.deepEqual(rulesOf('src/components/admin/Sample.tsx', cleanLinks), []);
  assert.deepEqual(rulesOf('src/lib/hooks/useAdminCache.ts', cleanLinks), []);
});

test('admin-api-no-store: every response in src/app/api/admin/**/route.ts must set private, no-store headers', () => {
  const badRoute = [
    'import { NextResponse } from "next/server";',
    'import { requireAdmin } from "@/lib/auth/admin-session";',
    'export async function GET() {',
    '  await requireAdmin();',
    '  return NextResponse.json({ ok: true });',
    '}',
    'export async function POST() {',
    '  await requireAdmin();',
    '  return new NextResponse("csv", { status: 200, headers: { "Cache-Control": "no-store" } });',
    '}',
  ].join('\n');

  assert.deepEqual(
    rulesOf('src/app/api/admin/overview/route.ts', badRoute).filter(
      (r) => r === 'admin-api-no-store',
    ),
    ['admin-api-no-store', 'admin-api-no-store'],
  );

  const badSession = [
    'import { NextResponse } from "next/server";',
    'export async function DELETE() {',
    '  return NextResponse.json({ ok: true });',
    '}',
  ].join('\n');
  assert.deepEqual(rulesOf('src/app/api/admin/session/route.ts', badSession), [
    'admin-api-no-store',
  ]);

  const goodRoute = [
    'import { NextResponse } from "next/server";',
    'import { requireAdmin } from "@/lib/auth/admin-session";',
    'import { ADMIN_PRIVATE_HEADERS, withAdminPrivateHeaders } from "@/lib/http/admin-headers";',
    'const PRIVATE_NO_STORE = ADMIN_PRIVATE_HEADERS;',
    'export async function GET() {',
    '  await requireAdmin();',
    '  return NextResponse.json({ ok: true }, { headers: PRIVATE_NO_STORE });',
    '}',
    'export async function POST() {',
    '  await requireAdmin();',
    '  const h = withAdminPrivateHeaders({ "Retry-After": "10" });',
    '  return NextResponse.json({ ok: true }, { status: 429, headers: h });',
    '}',
    'export async function DELETE() {',
    '  await requireAdmin();',
    '  return new NextResponse("csv", { status: 200, headers: { ...ADMIN_PRIVATE_HEADERS, "Content-Type": "text/csv" } });',
    '}',
  ].join('\n');

  assert.deepEqual(rulesOf('src/app/api/admin/operations/route.ts', goodRoute), []);
  assert.deepEqual(rulesOf('src/app/api/public/bootstrap/route.ts', badSession), []);
  assert.deepEqual(rulesOf('src/app/api/admin/overview/route.test.ts', badRoute), []);
});

test('no-bare-client-fetch: blocks bare fetch/window.fetch/globalThis.fetch in client UI and hooks, allows client-fetch.ts, API routes, and tests', () => {
  const badClient = [
    'export async function load() {',
    '  const a = await fetch("/api/admin/overview");',
    '  const b = await window.fetch("/api/admin/bookings");',
    '  const c = await globalThis.fetch("/api/admin/clients");',
    '  const d = await self["fetch"]("/api/admin/reports");',
    '  return [a, b, c, d];',
    '}',
  ].join('\n');

  for (const rel of [
    'src/app/admin/citas/page.tsx',
    'src/components/admin/citas/checkoutApi.ts',
    'src/lib/hooks/useAdminCache.ts',
  ]) {
    assert.deepEqual(rulesOf(rel, badClient), [
      'no-bare-client-fetch',
      'no-bare-client-fetch',
      'no-bare-client-fetch',
      'no-bare-client-fetch',
    ]);
  }

  assert.deepEqual(rulesOf('src/lib/http/client-fetch.ts', badClient), []);
  assert.deepEqual(rulesOf('src/app/api/webhooks/whatsapp/route.ts', badClient), []);
  assert.deepEqual(rulesOf('src/lib/integrations/whatsapp-cloud.ts', badClient), []);
  assert.deepEqual(rulesOf('src/lib/hooks/useAdminCache.test.ts', badClient), []);

  const goodClient = [
    'import { fetchJsonWithTimeout, fetchBlobWithTimeout, sendBestEffortRequest } from "@/lib/http/client-fetch";',
    'export async function load() {',
    '  const a = await fetchJsonWithTimeout("/api/admin/overview");',
    '  const b = await fetchBlobWithTimeout("/api/admin/operations?export=csv");',
    '  sendBestEffortRequest("/api/funnel", { method: "POST" });',
    '  return [a, b];',
    '}',
  ].join('\n');

  assert.deepEqual(rulesOf('src/components/admin/caja/cajaActions.ts', goodClient), []);
});

test('no-public-route-full-snapshot: blocks .getSnapshot() in public/portal/manage routes and allows targeted methods', () => {
  const badPublic = [
    'import { getRepository } from "@/lib/repositories/db";',
    'export default async function Page() {',
    '  const db = await getRepository().getSnapshot();',
    '  return db.settings.name;',
    '}',
  ].join('\n');

  for (const rel of [
    'src/app/page.tsx',
    'src/app/links/page.tsx',
    'src/app/sitemap.ts',
    'src/app/reservar/page.tsx',
    'src/app/reservar/[slug]/page.tsx',
    'src/app/cita/[token]/page.tsx',
    'src/app/mis-citas/page.tsx',
    'src/app/api/bookings/manage/[token]/route.ts',
    'src/app/api/client-portal/profile/route.ts',
  ]) {
    assert.deepEqual(rulesOf(rel, badPublic), ['no-public-route-full-snapshot'], rel);
  }

  assert.deepEqual(rulesOf('src/app/admin/page.tsx', badPublic), []);
  assert.deepEqual(rulesOf('src/app/reservar/page.test.ts', badPublic), []);

  const goodPublic = [
    'import { getRepository } from "@/lib/repositories/db";',
    'export default async function Page() {',
    '  const data = await getRepository().getPublicBootstrap();',
    '  return data.settings.name;',
    '}',
  ].join('\n');
  assert.deepEqual(rulesOf('src/app/page.tsx', goodPublic), []);
});

test('no-lazy-low-fetchpriority: blocks loading="lazy" + fetchPriority="low" unless data-above-fold-slide="true"', () => {
  const badImg = [
    'export function Section() {',
    '  return <img src="/a.webp" alt="" width={100} height={100} loading="lazy" fetchPriority="low" />;',
    '}',
  ].join('\n');
  const goodLazy = [
    'export function Section() {',
    '  return <img src="/a.webp" alt="" width={100} height={100} loading="lazy" />;',
    '}',
  ].join('\n');
  const goodHeroSlide = [
    'export function HeroSlide() {',
    '  return <img src="/a.webp" alt="" width={800} height={1000} loading="lazy" fetchPriority="low" data-above-fold-slide="true" />;',
    '}',
  ].join('\n');

  assert.deepEqual(rulesOf('src/components/landing/LandingTeam.tsx', badImg), [
    'no-lazy-low-fetchpriority',
  ]);
  assert.deepEqual(rulesOf('src/components/landing/LandingTeam.tsx', goodLazy), []);
  assert.deepEqual(rulesOf('src/components/landing/LandingHeroSlides.tsx', goodHeroSlide), []);
});

test('pure-domain: src/lib/attribution.ts cannot import React, Next, Supabase, or repositories', () => {
  const badDomain = [
    'import React from "react";',
    'export const x = React;',
  ].join('\n');
  assert.deepEqual(rulesOf('src/lib/attribution.ts', badDomain), ['dependency-graph']);
});

test('admin-human-errors: blocks raw Zod issues[0].message and technical jargon in admin API routes and Error HTTP in client helpers', () => {
  const badAdminRoute = [
    'import { NextResponse } from "next/server";',
    'import { requireAdmin } from "@/lib/auth/admin-session";',
    'import { ADMIN_PRIVATE_HEADERS } from "@/lib/http/admin-headers";',
    'export async function POST(err: { issues: { message: string }[] }) {',
    '  await requireAdmin();',
    '  if (!err) {',
    '    return NextResponse.json({ error: "Solicitud JSON inválida." }, { status: 400, headers: ADMIN_PRIVATE_HEADERS });',
    '  }',
    '  if (err.issues.length === 1) {',
    '    return NextResponse.json({ error: "No disponible en Supabase para (Owner)." }, { status: 403, headers: ADMIN_PRIVATE_HEADERS });',
    '  }',
    '  if (err.issues.length === 2) {',
    '    return NextResponse.json({ error: "Error en Cloud API y Workflow" }, { status: 500, headers: ADMIN_PRIVATE_HEADERS });',
    '  }',
    '  return NextResponse.json({ error: err.issues[0]?.message ?? "Permisos insuficientes" }, { status: 400, headers: ADMIN_PRIVATE_HEADERS });',
    '}',
  ].join('\n');

  assert.deepEqual(rulesOf('src/app/api/admin/brand/route.ts', badAdminRoute), [
    'admin-human-errors',
    'admin-human-errors',
    'admin-human-errors',
    'admin-human-errors',
    'admin-human-errors',
  ]);

  const goodAdminRoute = [
    'import { NextResponse } from "next/server";',
    'import { requireAdmin } from "@/lib/auth/admin-session";',
    'import { ADMIN_PRIVATE_HEADERS } from "@/lib/http/admin-headers";',
    'import { ADMIN_ERROR_MESSAGES, formatAdminValidationError } from "@/lib/http/admin-errors";',
    'import { logError } from "@/lib/logger";',
    'export async function POST(err: unknown) {',
    '  await requireAdmin();',
    '  logError("supabase_workflow_error", { error: "Supabase Cloud API failed" });',
    '  if (!err) {',
    '    return NextResponse.json({ mode: "supabase", error: ADMIN_ERROR_MESSAGES.forbidden }, { status: 403, headers: ADMIN_PRIVATE_HEADERS });',
    '  }',
    '  return NextResponse.json({ error: formatAdminValidationError(err, "Revisa los datos e intenta de nuevo.") }, { status: 400, headers: ADMIN_PRIVATE_HEADERS });',
    '}',
  ].join('\n');

  assert.deepEqual(rulesOf('src/app/api/admin/brand/route.ts', goodAdminRoute), []);

  const badClientHelper = [
    'export function buildErr(status: number): string {',
    '  return `Error HTTP ${status}`;',
    '}',
  ].join('\n');
  assert.deepEqual(rulesOf('src/lib/hooks/useAdminCache.ts', badClientHelper), [
    'admin-human-errors',
  ]);
  assert.deepEqual(rulesOf('src/lib/http/client-fetch.ts', badClientHelper), [
    'admin-human-errors',
  ]);
  assert.deepEqual(rulesOf('src/lib/http/client-fetch.test.ts', badClientHelper), []);

  const extraJargonRoute = [
    'import { NextResponse } from "next/server";',
    'import { requireAdmin } from "@/lib/auth/admin-session";',
    'import { ADMIN_PRIVATE_HEADERS } from "@/lib/http/admin-headers";',
    'export async function GET(q: string) {',
    '  await requireAdmin();',
    '  if (q === "csv") return NextResponse.json({ error: "Exportar reporte CSV" }, { status: 403, headers: ADMIN_PRIVATE_HEADERS });',
    '  if (q === "oauth") return NextResponse.json({ error: "Estado OAuth o CSRF expirado" }, { status: 403, headers: ADMIN_PRIVATE_HEADERS });',
    '  if (q === "mime") return NextResponse.json({ error: "Formato MIME o base64 inválido" }, { status: 400, headers: ADMIN_PRIVATE_HEADERS });',
    '  if (q === "date") return NextResponse.json({ error: "Parámetros de rango YYYY-MM-DD inválidos" }, { status: 400, headers: ADMIN_PRIVATE_HEADERS });',
    '  return NextResponse.json({ error: "Acceso: No autorizado para esta cuenta" }, { status: 401, headers: ADMIN_PRIVATE_HEADERS });',
    '}',
  ].join('\n');
  assert.deepEqual(rulesOf('src/app/api/admin/operations/route.ts', extraJargonRoute), [
    'admin-human-errors',
    'admin-human-errors',
    'admin-human-errors',
    'admin-human-errors',
    'admin-human-errors',
  ]);
});

test('no-worker-cross-request-promise-cache: blocks Promise properties in Worker cache interfaces, allows method signatures', () => {
  const badCache = [
    'interface CacheEntry<T> {',
    '  inFlight: Promise<T> | null;',
    '  byKey: Map<string, Promise<T>>;',
    '}',
  ].join('\n');

  assert.deepEqual(
    rulesOf('src/lib/public/public-cache.ts', badCache),
    ['no-worker-cross-request-promise-cache', 'no-worker-cross-request-promise-cache'],
  );

  const okInterface = [
    'interface EdgeRateLimiter {',
    '  limit(options: { key: string }): Promise<{ success: boolean }>;',
    '  loader: () => Promise<string>;',
    '}',
    'interface PureValueCache<T> {',
    '  value: T;',
    '  fetchedAtMs: number;',
    '}',
  ].join('\n');

  assert.deepEqual(rulesOf('src/lib/security/rate-limit.ts', okInterface), []);
  assert.deepEqual(rulesOf('src/lib/public/public-cache.ts', okInterface), []);
});

test('shallow-history-null-state: requires null first arg in window.history.pushState/replaceState', () => {
  const badShallow = [
    'export function go(href: string) {',
    '  window.history.replaceState(window.history.state, "", href);',
    '  window.history.pushState({}, "", href);',
    '}',
  ].join('\n');

  assert.deepEqual(
    rulesOf('src/lib/hooks/useShallowUrlSync.ts', badShallow),
    ['shallow-history-null-state', 'shallow-history-null-state'],
  );

  const okShallow = [
    'export function go(href: string) {',
    '  window.history.replaceState(null, "", href);',
    '  window.history.pushState(null, "", href);',
    '}',
  ].join('\n');

  assert.deepEqual(rulesOf('src/lib/hooks/useShallowUrlSync.ts', okShallow), []);
});

test('no-server-import-client-hooks: blocks runtime hook imports from Server Components and server libs while allowing type-only and use client files', () => {
  const badServerPage = [
    "import { parseClientPortalTabParam } from '@/lib/hooks/useClientPortalTabSync';",
    'export default function Page() { return parseClientPortalTabParam("datos"); }',
  ].join('\n');

  const badMixedImport = [
    "import { type ClientPortalTab, parseClientPortalTabParam } from '@/lib/hooks/useClientPortalTabSync';",
    'export const x: ClientPortalTab = parseClientPortalTabParam("datos");',
  ].join('\n');

  const badServerLibRelative = [
    "import { buildUrl } from './hooks/useClientPortalTabSync';",
    'export const url = buildUrl();',
  ].join('\n');

  const badReexport = [
    "export { parseClientPortalTabParam } from '@/lib/hooks/useClientPortalTabSync';",
  ].join('\n');

  assert.deepEqual(rulesOf('src/app/mis-citas/page.tsx', badServerPage), [
    'no-server-import-client-hooks',
  ]);
  assert.deepEqual(rulesOf('src/app/mis-citas/page.tsx', badMixedImport), [
    'no-server-import-client-hooks',
  ]);
  assert.deepEqual(rulesOf('src/lib/server-helper.ts', badServerLibRelative), [
    'no-server-import-client-hooks',
  ]);
  assert.deepEqual(rulesOf('src/lib/server-helper.ts', badReexport), [
    'no-server-import-client-hooks',
  ]);

  const okUseClient = [
    "'use client';",
    "import { useClientPortalTabSync } from '@/lib/hooks/useClientPortalTabSync';",
    'export function Panel() { return String(typeof useClientPortalTabSync); }',
  ].join('\n');

  const okTypeOnly = [
    "import type { ClientPortalTab } from '@/lib/hooks/useClientPortalTabSync';",
    "import { type ClientPortalTab as AliasTab } from '@/lib/hooks/useClientPortalTabSync';",
    "export type { ClientPortalTab as ExportedTab } from '@/lib/hooks/useClientPortalTabSync';",
    'export const ok: AliasTab | ClientPortalTab = "upcoming";',
  ].join('\n');

  assert.deepEqual(rulesOf('src/app/admin/citas/page.tsx', okUseClient), []);
  assert.deepEqual(rulesOf('src/app/mis-citas/page.tsx', okTypeOnly), []);
  assert.deepEqual(rulesOf('src/lib/hooks/useOtherHook.ts', badServerLibRelative), []);
});


test('admin-form-dialog-fixed-footer: submit buttons in FormDialog content are banned, submitFooter is required', () => {
  const linesOf = (rel, text) =>
    checkSourceText(rel, text)
      .filter((v) => v.rule === 'admin-form-dialog-fixed-footer')
      .map((v) => v.line);
  const inlineSubmit = [
    "import { Button } from '@astryxdesign/core/Button';",
    "import { FormDialog } from '@/components/ui/FormDialog';",
    'export function X() {',
    '  return (',
    '    <FormDialog isOpen onOpenChange={() => {}} title="Editar">',
    '      {() => <form id="f"><Button type="submit" label="Guardar" /></form>}',
    '    </FormDialog>',
    '  );',
    '}',
  ].join('\n');
  const footerSubmit = [
    "import { FormDialog } from '@/components/ui/FormDialog';",
    'export function X() {',
    '  return (',
    "    <FormDialog isOpen onOpenChange={() => {}} title=\"Editar\" submitFooter={{ formId: 'f', submitLabel: 'Guardar' }}>",
    '      {() => <form id="f" />}',
    '    </FormDialog>',
    '  );',
    '}',
  ].join('\n');
  const noDialogSubmit = [
    "import { Button } from '@astryxdesign/core/Button';",
    'export function X() { return <form><Button type="submit" label="Entrar" /></form>; }',
  ].join('\n');

  assert.deepEqual(linesOf('src/components/admin/inventario/InventoryItemForm.tsx', inlineSubmit), [6]);
  assert.deepEqual(linesOf('src/components/admin/inventario/InventoryItemForm.tsx', footerSubmit), []);
  assert.deepEqual(linesOf('src/app/admin/login/page.tsx', noDialogSubmit), []);
  assert.deepEqual(linesOf('src/components/booking/BookingForm.tsx', inlineSubmit), []);
});

test('no-floating-void-in-api: bans void expressions in API routes while allowing VoidKeyword return types and post-commit helpers', () => {
  const voidCallInApi = [
    'export async function POST(notify: () => Promise<void>) {',
    '  void notify();',
    '  return new Response("ok");',
    '}',
  ].join('\n');
  const safeApi = [
    'export function helper(): void {}',
    'export async function POST(runPostCommitSideEffects: (label: string, task: () => Promise<void>) => Promise<void>) {',
    '  await runPostCommitSideEffects("notify", () => Promise.resolve());',
    '  return new Response("ok");',
    '}',
  ].join('\n');
  const voidInUi = [
    'export function Panel(fn: () => Promise<void>) {',
    '  void fn();',
    '  return null;',
    '}',
  ].join('\n');

  assert.deepEqual(rulesOf('src/app/api/bookings/route.ts', voidCallInApi), [
    'no-floating-void-in-api',
  ]);
  assert.deepEqual(rulesOf('src/app/api/bookings/route.ts', safeApi), []);
  assert.deepEqual(rulesOf('src/app/api/bookings/route.test.ts', voidCallInApi), []);
  assert.deepEqual(rulesOf('src/components/View.tsx', voidInUi), []);
});
test('css-unused-admin-class: flags admin classes no component uses, honoring template prefixes', () => {
  const css = ['.ad-used { color: red; }', '.ad-dead, .ad-used:focus-visible { gap: 0; }', '.ad-nav-sec-x { gap: 0; }'].join('\n');
  const sources = ['<VStack className="ad-used" />', 'const c = `ad-nav-sec-${id}`;'];
  const violations = checkUnusedAdminClasses('src/app/admin/admin.css', css, sources);
  assert.deepEqual(violations.map((v) => [v.rule, v.line, v.message.includes('.ad-dead')]), [
    ['css-unused-admin-class', 2, true],
  ]);
  assert.equal(checkUnusedAdminClasses('src/app/admin/admin.css', '.ad-usedx { gap: 0; }', sources).length, 1);
});

test('admin-proxy-csrf-guard: enforces /api/admin/:path* matcher and assertSameOriginAdminRequest in src/proxy.ts', () => {
  const missingCsrf = [
    'export function proxy() { return null; }',
    "export const config = { matcher: ['/admin', '/admin/:path*'] };",
  ].join('\n');
  const safeProxy = [
    "import { assertSameOriginAdminRequest } from './lib/http/admin-csrf';",
    'export function proxy(req: unknown) { return assertSameOriginAdminRequest(req); }',
    "export const config = { matcher: ['/admin', '/admin/:path*', '/api/admin/:path*'] };",
  ].join('\n');

  assert.deepEqual(rulesOf('src/proxy.ts', missingCsrf), ['admin-proxy-csrf-guard']);
  assert.deepEqual(rulesOf('src/proxy.ts', safeProxy), []);
});

test('admin-font-no-preload: requires preload: false on admin-only next/font/google calls', () => {
  const badAdminLayout = [
    "import { Inter } from 'next/font/google';",
    "const inter = Inter({ subsets: ['latin'], display: 'swap' });",
    'export default function AdminLayout() { return inter.variable; }',
  ].join('\n');
  const okAdminLayout = [
    "import { Inter } from 'next/font/google';",
    "const inter = Inter({ subsets: ['latin'], display: 'swap', preload: false });",
    'export default function AdminLayout() { return inter.variable; }',
  ].join('\n');

  assert.deepEqual(rulesOf('src/app/admin/layout.tsx', badAdminLayout), ['admin-font-no-preload']);
  assert.deepEqual(rulesOf('src/app/admin/layout.tsx', okAdminLayout), []);
});

test('no-raw-html-interpolation: also guards notifications-email.ts after module split', () => {
  const badEmail = 'export function html(raw: string) { return `<div>${raw}</div>`; }';
  const okEmail = 'export function html(safeName: string) { return `<div>${escapeHtml(safeName)}</div>`; }';
  assert.deepEqual(rulesOf('src/lib/integrations/notifications-email.ts', badEmail), [
    'no-raw-html-interpolation',
  ]);
  assert.deepEqual(rulesOf('src/lib/integrations/notifications-email.ts', okEmail), []);
});

test('edge-assets-cache-headers & sw-private-routes-never-cached: protect Cloudflare Workers _headers and /sw.js', () => {
  assert.equal(checkPublicEdgeHeaders('').length, 1);
  const realHeaders = fs.readFileSync('public/_headers', 'utf-8');
  assert.deepEqual(checkPublicEdgeHeaders(realHeaders), []);

  const badSw = "function isNeverCachePath(p) { return p.startsWith('/api/'); }";
  assert.equal(checkServiceWorkerPrivacy(badSw).length, 4);
  const realSw = fs.readFileSync('public/sw.js', 'utf-8');
  assert.deepEqual(checkServiceWorkerPrivacy(realSw), []);
});

test('css-unused-public-class: flags unused lk-/rb-/ck-/pt- classes while honoring dynamic template prefixes', () => {
  const css = [
    '.lk-used, .rb-hero { color: black; }',
    '.ck-orphan, .pt-ghost:focus-visible { gap: 0; }',
    '.rb-srv-panel-1 { display: block; }',
  ].join('\n');
  const sources = [
    '<VStack className="lk-used rb-hero" />',
    'const id = `rb-srv-panel-${idx}`;',
  ];
  const violations = checkUnusedPublicClasses('src/app/booking.css', css, sources);
  assert.deepEqual(
    violations.map((v) => [v.rule, v.line]),
    [
      ['css-unused-public-class', 2],
      ['css-unused-public-class', 2],
    ],
  );
});

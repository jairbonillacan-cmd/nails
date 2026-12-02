# Plan y handoff — `nails`

Punto de entrada para retomar el trabajo desde cualquier máquina (oficina, laptop, otro agente IA).

**Última actualización:** 2026-12-01 · **Estado:** `main` verde (`npm run verify` = 0 errores, 0 warnings + `npm run cf:build` + `npm run test:e2e` verde) · **Código 100% completo para producción** (Fases 0–3B, Wave 2–6, WhatsApp Hub `/admin/whatsapp`, hubs `/admin/fidelizacion` y `/admin/ajustes`, Runtime 100% Supabase con migraciones `0001`–`0023`, caché SWR sin blanqueos y guardias de cambios sin guardar en `/admin`, Cloudflare Workers + R2 + Retención 12 meses + Logs/Traces + `runPostCommitSideEffects`, cero `getSnapshot()` repo-wide y Atribución UTM/QR en `/admin/reportes`).

## Documentos

| Documento | Contenido |
|---|---|
| [implementation_plan.md](./implementation_plan.md) | Plan original de arquitectura e implementación (decisiones acordadas con el cliente, stack, módulos, anti-colisión, WhatsApp, multi-admin, SMS) |
| [architecture_review.md](./architecture_review.md) | Revisión de arquitectura #1: hallazgos críticos C1–C8, concurrencia A1–A7, frontend F1–F5, harness H1–H6 |
| [super_mejoras.md](./super_mejoras.md) | Revisión #2 (complementa a la #1): bugs de dominio D1–D7, seguridad S1–S8, rendimiento medido P1–P4, datos M1–M6, integraciones, UX, funciones U1–U8, nuevas reglas de guardrail y **roadmap unificado** |
| [plan-mejora-7-fases.md](./plan-mejora-7-fases.md) | Plan integral de mejora en 7 fases (dic 2026): lanzamiento seguro, rendimiento público, embudo de reservas, post-reserva, admin de operación y configuración, sistema de diseño y mantenibilidad |
| [bench-availability.md](./bench-availability.md) | Benchmark reproducible del motor de disponibilidad (129 ms → 18 ms) |
| [../feature-map.md](../feature-map.md) | Mapa determinista de rutas, selectores y flujos críticos para la verificación en navegador |
| [../screenshots/README.md](../screenshots/README.md) | Capturas de pruebas en navegador de Nails y referencias competitivas de Cal.com y AgendaPro |

## Qué está hecho

1. **Fase 0 · Blindaje:** Sesiones firmadas + RBAC multi-rol (`owner` / `admin` / `specialist`), protección CSRF/cabeceras CSP, validación estricta Zod, `Idempotency-Key`, optimización 7× del motor de disponibilidad y harness AST + `oxlint` + `knip` + `astryx doctor`.
2. **Fase 1 · Fundamentos de Datos y Seguridad:** Adaptador `SupabaseSalonRepository` (`src/lib/repositories/supabase-repo.ts` con tests), 7 migraciones SQL (`supabase/migrations/0001`–`0007` + `seed.sql` con `EXCLUDE USING gist`, RPC atómica y RLS), Supabase Auth, Storage de comprobantes/inspo, cookies `httpOnly` firmadas y SSR sin FOUC.
3. **Fase 2 · Identidad LAIKONA NAILS & Arquitectura Modular:** Identidad editorial *LAIKONA NAILS by Karla* (Puebla), turnos fijos (`Karla`, `Paty`, `Tere`), anticipo SPEI `$200 MXN`, `BookingWidget` modular con `bookingMachine`, y asistente `/admin/onboarding`.
4. **Fase 3A y 3A+ · Operación, Fidelidad y UX tipo Cal.com:** Cobro dividido (`paymentSplits`) y alerta de fuga de ingresos (`sin-cobrar`), Tarjeta de Sellos LAIKONA (`8 sellos -> 50%`), popover rápido, búsqueda rápida de hora, filtro inverso CRM, exportación ARCO + `/aviso-de-privacidad`, bio-link `/links`, SEO local (`NailSalon` JSON-LD + `/sitemap.xml` + `/robots.txt`), sincronización bidireccional en URL, Troubleshooter Visual de disponibilidad, días festivos oficiales MX, enlaces VIP privados (`isPrivate`), validador WCAG AA y generador QR SVG/PNG.
5. **Fase 3B · Integraciones Reales & Confiabilidad:** Google Calendar OAuth 2.0 bidireccional (tokens cifrados AES-256-GCM + webhooks), Mercado Pago (preferencias + verificación HMAC de webhooks), `.ics` estricto RFC 5545, lista de espera automática, cascada de notificaciones, pruebas de concurrencia `fc.scheduler`, suite E2E (`e2e/nails.e2e.mjs`) y CI en `.github/workflows/verify.yml`.
6. **Pulido UI/UX de Producción:** Sistema de micro-interacciones (`prefers-reduced-motion`), skeletons de carga, modo oscuro persistente y panel `/admin` minimalista con barra lateral retraíble (`Ctrl+B`), búsqueda rápida (`Ctrl+K`) y paridad claro/oscuro/móvil.
7. **Wave 2 · Plataforma, Portal Cliente, PWA, Analítica y Crecimiento:**
   - **Seguridad y Observabilidad:** Rate limiting por ventana deslizante (`429 RATE_LIMITED`), logger JSON estructurado con redacción automática de PII/secretos/PIN/OTP y **PIN de autorización de Dueña** (`scrypt` + `timingSafeEqual`) para cancelar citas, anular precios y exportar CSV.
   - **Portal OTP `/mis-citas` y PWA Offline:** Portal sin contraseñas con OTP de 6 dígitos (cookie `httpOnly` `nails_client_portal`, fail-closed en producción) y Service Worker `/sw.js` (`laikona-v1`) con caché offline para `/cita/*`, `/mis-citas` y `/links`.
   - **Analítica Ejecutiva (`/admin/reportes`):** Ocupación y retención por especialista, mapa de calor 7×12 (`09:00–20:00`), rentabilidad por servicio (`$/min`) y motivos de cancelación con aislamiento RBAC (`specialist` solo ve sus propios datos).
   - **Crecimiento y Retención:** Política automática de anticipo por inasistencias (`noShowDepositThreshold`), reservas recurrentes (2/3/4 semanas, 2–6 citas) + retoque 1 clic `+21 días`, paquetes de sesiones prepagados (`/api/admin/packages`), campañas de cumpleaños (7 días) y reactivación 45+ días (`/api/admin/campaigns`), generador de incrustación en 3 modos (`Inline`, `Botón flotante`, `Popup modal` -> `/reservar?embed=1`), inventario optimista y property tests de DST en `fast-check`.
   - **Wave 6 · Paridad Supabase, SWR y Pulido UX Anti-SLOP:** Migración `0023` (`owner_pin_hash`, `owner_pin_enabled`, `no_show_deposit_threshold`, `client_packages` `ON DELETE RESTRICT` y paridad de RPCs), efecto post-commit en Edge con `runPostCommitSideEffects` + guardrail AST `no-floating-void-in-api`, caché SWR en `/admin` sin blanqueos al invalidar, `useUnsavedChangesGuard` y formularios desanidados con validación en envío/`blur` en `/admin/marca`, `/admin/ajustes`, `/admin/fidelizacion`, `/admin/disponibilidad`, `/admin/integraciones` y `/admin/onboarding`, foco accesible de encabezado de paso (`useStepHeadingFocus`) y 404 estricto en `/reservar/[slug]`.

> [!TIP]
> **Código 100% listo para producción:** `SupabaseSalonRepository`, las **migraciones SQL (`0001`–`0023`)**, el cableado completo en `src/lib/repositories/db.ts`, cero `getSnapshot()` en todo el código de producción (público, portal, `/cita/[token]` y `/admin`), Cloudflare Workers + R2 + Logs/Traces y las integraciones (Resend, Meta WhatsApp Coexistence, Google Calendar, Mercado Pago) están terminados y verificados. Lo único pendiente es el **aprovisionamiento externo de cuentas y credenciales** descrito en [`../deploy-cloudflare-supabase.md`](../deploy-cloudflare-supabase.md).

## Roadmap (estado real)

| Fase | Alcance | Estado |
|---|---|---|
| **0 · Blindaje** | C2–C8, D1, D2, D6, S1–S4, P1, H1–H3 + guardrails AST/`oxlint` | **Completada** |
| **1 · Datos y Seguridad** | `SupabaseSalonRepository`, migraciones `0001`–`0023`, RPC atómica, Supabase Auth, Storage R2, `Clock`, cookies `httpOnly`, RLS endurecido | **Completada** |
| **2 · Estructura y Marca** | Identidad LAIKONA NAILS (`fotos-v2`), paleta conmutable, `BookingWidget` modular en 5 pasos + `bookingMachine`, `/admin/onboarding` | **Completada** |
| **3A / 3A+ · Operación y UX** | Cobro dividido, sellos, CRM inverso, ARCO, SEO local Puebla + tarjetas OG PNG, URL sync, Troubleshooter, festivos MX, VIP links, WCAG AA, QR con ubicación | **Completada** |
| **3B · Integraciones y Confianza** | Google Calendar AES-GCM, Mercado Pago HMAC, Resend + ICS RFC 5545, WhatsApp Hub (`/admin/whatsapp`, Coexistence + 9 plantillas `es_MX`), lista de espera rollover 30 min, `fc.scheduler`, E2E + CI | **Completada** |
| **UI/UX Polish & Olas 1–6** | Librería atómica `src/components/ui/`, contratos Zod puros `src/lib/contracts/`, panel `/admin` SSR minimalista (`Ctrl+B` / `Ctrl+K`, `/admin/fidelizacion`, `/admin/ajustes`), modo oscuro WCAG AA, horarios 12 h AM/PM | **Completada** |
| **Wave 2 · Crecimiento y Plataforma** | Rate limit, logger PII-safe, PIN de Dueña, política no-show, recurrencia, `/mis-citas` OTP, PWA `/sw.js`, `/admin/reportes` (embudo + atribución UTM/QR), paquetes, campañas, embed 3 modos, DST tests | **Completada** |
| **Producción Edge (Cloudflare + Supabase)** | `worker.ts` + `wrangler.jsonc` (Logs + Traces), R2 privado + retención 12 meses, backups diarios PostgreSQL → R2, cero `getSnapshot()` repo-wide (blindado por tests y AST) | **Completada** |
| **Lanzamiento externo (cuentas/credenciales)** | Proyecto Supabase prod (`0001`–`0023` + seed), buckets R2, secretos Wrangler/GitHub, DNS Resend y Meta WhatsApp Embedded Signup ([runbook](../deploy-cloudflare-supabase.md)) | **Pendiente externo** |

Detalle histórico completo en [super_mejoras.md §9](./super_mejoras.md#9-roadmap-unificado-ambos-documentos).

## Cómo retomar en otra máquina

```bash
git clone https://github.com/jairbonillacan-cmd/nails.git
cd nails
npm install
npx @astryxdesign/cli init

# Skills obligatorias (globales, para todos los agentes IA)
npx skills add https://github.com/cloudflare/security-audit-skill --skill security-audit --global
npx skills add https://github.com/GoogleChrome/modern-web-guidance --skill modern-web-guidance --global
npx skills ls -g

# Correr en modo demo (no requiere credenciales)
npm run dev            # http://localhost:3000

# Gatekeeper y E2E (deben pasar con 0 errores y 0 warnings antes de cualquier commit)
npm run verify
npm run test:e2e       # contra servidor local levantado (E2E_BASE_URL=http://127.0.0.1:3000)
```

- `.env.local` **no** está en el repo (está en `.gitignore`); copia `.env.example` si necesitas credenciales reales.
- `.nails-demo-db.json` se genera solo al arrancar; bórralo para volver a los datos limpios de fábrica (incluyendo paquetes y cohortes de Wave 2).
- Las vistas previas `themes/*/sheet*.html` (~13 MB) no se suben; se regeneran con `astryx experimental theme editor show nails --png`.

## Reglas de trabajo (resumen de AGENTS.md)

- Nada se da por terminado si `npm run verify` no pasa con 0 errores y 0 warnings; los cambios de UI además se verifican en el navegador siguiendo `docs/feature-map.md`.
- Cero comentarios en `src/**` (solo `// INVARIANT:` auditado), cero `useEffect`/`setTimeout` en UI, cero `<div>`/`<span>`/hex/px crudos, cero `any`.
- Cada bug se corrige en el sistema: tipos → regla de guardrail → property test.
- Primero tipos y contratos Zod, después UI; simplificar antes de agregar capas.

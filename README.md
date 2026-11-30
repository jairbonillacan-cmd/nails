# LAIKONA NAILS — Plataforma Web Brandeada & Agenda en Tiempo Real

Plataforma web editorial, portal de clientas y sistema de citas diseñado para salones de uñas (**LAIKONA NAILS by Karla**), construido **100% con `@astryxdesign/core` (Astryx de Meta)**, Next.js 16 (App Router + React 19 + TypeScript) y listo para operar con Supabase, Google Calendar, Mercado Pago, Resend, Meta WhatsApp Cloud API y Twilio SMS.

---

## Requisitos Obligatorios (Astryx de Meta + Agent Skills)

> [!IMPORTANT]
> Cualquier persona o agente de IA que trabaje en este repositorio **debe instalar obligatoriamente** **Astryx de Meta** junto con las skills de **Cloudflare Security Audit** y **Google Chrome Modern Web Guidance** antes de desarrollar o abrir PRs.

| Requisito obligatorio | Propósito | Fuente oficial |
| :--- | :--- | :--- |
| **Astryx de Meta** | Sistema de diseño, componentes atómicos, temas y validación `astryx doctor` | `@astryxdesign/core`, `@stylexjs/stylex`, `@astryxdesign/theme-neutral`, `@astryxdesign/cli` |
| **Cloudflare `security-audit`** | Guía y auditoría determinista de seguridad (APIs, autenticación, webhooks, aislamiento de datos) | [github.com/cloudflare/security-audit-skill](https://github.com/cloudflare/security-audit-skill) |
| **Google Chrome `modern-web-guidance`** | Mejores prácticas modernas de HTML/CSS, APIs nativas web, accesibilidad y Core Web Vitals | [developer.chrome.com/docs/modern-web-guidance](https://developer.chrome.com/docs/modern-web-guidance?hl=es-419) · [GitHub](https://github.com/GoogleChrome/modern-web-guidance) |

### Instalación obligatoria (para todos los agentes IA)

```bash
# 1. Dependencias del proyecto (incluye Astryx de Meta: @astryxdesign/core, @stylexjs/stylex, @astryxdesign/theme-neutral, @astryxdesign/cli)
npm install
npx @astryxdesign/cli init

# 2. Skill obligatoria de seguridad (Cloudflare) — instalación global para todos los agentes
npx skills add https://github.com/cloudflare/security-audit-skill --skill security-audit --global

# 3. Skill obligatoria de estándares web modernos (Google Chrome) — instalación global para todos los agentes
npx skills add https://github.com/GoogleChrome/modern-web-guidance --skill modern-web-guidance --global
# (Alternativa interactiva oficial: npx modern-web-guidance@latest install)

# 4. Verificar que las skills quedaron instaladas globalmente
npx skills ls -g
```

---

## Estado Actual del Proyecto

El sistema ya cuenta con todas las fases de arquitectura, operación, integraciones reales, pulido UI/UX y crecimiento implementadas y verificadas:

- **Fase 0 · Blindaje:** Sesiones firmadas + RBAC (`owner` / `admin` / `specialist`), validación estricta Zod, `Idempotency-Key`, motor de disponibilidad optimizado (7× más rápido) y guardrails mecánicos AST + `oxlint`.
- **Fase 1 · Datos, Storage y Seguridad:** Adaptador `SupabaseSalonRepository` (`src/lib/repositories/supabase-repo.ts`) cableado de punta a punta en `src/lib/repositories/db.ts`, migraciones SQL en `supabase/migrations/` (`EXCLUDE USING gist`, RPC atómica, RLS endurecido, retención R2, embudo, WhatsApp Hub/Inbox, plantillas WhatsApp y atribución UTM), Supabase Auth, Cloudflare R2 privado para comprobantes/inspo, sesiones de clienta `httpOnly` y SSR sin FOUC.
- **Fase 2 · Identidad LAIKONA NAILS & Arquitectura Modular:** Identidad editorial *LAIKONA NAILS by Karla*, galería y hero `fotos-v2`, paleta pública conmutable, turnos fijos por artista (`Karla`, `Paty`, `Tere`), anticipo SPEI de `$200 MXN`, `BookingWidget` modular en **5 pasos** (`bookingMachine`) y asistente inicial `/admin/onboarding`.
- **Fase 3A y 3A+ · Operación, Fidelidad y UX tipo Cal.com:** Cobro dividido (`paymentSplits`) con detección de citas sin cobrar (`sin-cobrar`), **Tarjeta de Sellos LAIKONA** (`8 sellos -> 50%`), popover rápido, búsqueda rápida de hora, CRM con filtro inverso y exportación ARCO (`/aviso-de-privacidad`), bio-link `/links`, SEO local Puebla (`NailSalon` / `FAQPage` / `Service` JSON-LD, tarjetas OG/Twitter dinámicas `1200×630` PNG, `/sitemap.xml`, `/robots.txt`), sincronización bidireccional en URL, Troubleshooter Visual, festivos oficiales MX, enlaces VIP privados (`isPrivate`), validador WCAG AA y generador QR SVG/PNG con etiquetas de ubicación (`Mostrador` / `Mesa` / `Instagram`).
- **Fase 3B · Integraciones Reales & Confiabilidad:** Google Calendar OAuth 2.0 bidireccional (tokens cifrados AES-256-GCM + webhooks), Mercado Pago (preferencias + verificación HMAC de webhooks), Resend (plantillas sincronizables + `.ics` RFC 5545), Meta WhatsApp Cloud API + Coexistence (**9 plantillas oficiales `es_MX`** con cuota mensual monitoreada de `500/mes` y webhook HMAC idempotente), lista de espera con rollover automático (30 min), pruebas de concurrencia con `fast-check` (`fc.scheduler`) y suite E2E + CI.
- **Pulido UI/UX y Rendimiento Edge:** Sistema atómico 100% `@astryxdesign/core` (`src/components/ui/`), contratos Zod puros (`src/lib/contracts/`), panel `/admin` hidratado SSR (incluyendo `/admin/whatsapp`, `/admin/fidelizacion` y `/admin/ajustes`) con barra lateral retraíble (`Ctrl+B`), búsqueda rápida (`Ctrl+K`), modo oscuro WCAG AA, prioridad móvil de agenda/pendientes, horarios en formato 12 h AM/PM y **cero `getSnapshot()` en todo el repositorio** (consultas acotadas dentro del presupuesto de subrequests de Cloudflare Workers).
- **Wave 2 & Producción Cloudflare Workers:**
  - **Seguridad y Observabilidad:** Rate limiting por ventana deslizante (`429 RATE_LIMITED` + `Retry-After`), logger JSON estructurado PII-safe, Workers Logs + Traces en `wrangler.jsonc`, retención contable automática de 12 meses en R2 (`/api/cron/retention`), respaldos diarios PostgreSQL → R2 (`.github/workflows/supabase-backup.yml`) y **PIN de autorización de Dueña** (`scrypt` + `timingSafeEqual`) para cancelaciones, ajustes de precio y exportación CSV.
  - **Portal de Clientas y PWA Offline:** Portal `/mis-citas` con acceso OTP de 6 dígitos (cookie `httpOnly`, sin contraseñas, aislamiento estricto por teléfono) y Service Worker `/sw.js` (`laikona-v1`) con soporte offline para citas guardadas.
  - **Analítica Ejecutiva y Atribución (`/admin/reportes`):** Ocupación y retención por especialista, mapa de calor de demanda 7×12 (`09:00–20:00`), rentabilidad por servicio (`$/min`), embudo de reservas, **atribución de origen de citas sin cookies** (`De dónde llegan tus citas`: Instagram Bio `/links`, Reels, QR mostrador/mesa, Retoque `+21 días`, WhatsApp, Google) y motivos de cancelación con aislamiento RBAC.
  - **Crecimiento y Retención:** Política automática de anticipo por inasistencias (`noShowDepositThreshold`), reservas recurrentes (cada 2/3/4 semanas, 2–6 citas) + enlace de retoque `+21 días`, paquetes de sesiones prepagados (`/api/admin/packages`), campañas de cumpleaños próximos (7 días) y reactivación 45+ días (`/api/admin/campaigns`), botón 1 clic de reseña en Google en citas completadas, generador de incrustación en 3 modos (`Inline`, `Botón flotante`, `Popup modal` -> `/reservar?embed=1`), inventario con feedback optimista y property tests de cambios de horario DST (`fast-check`).

> [!TIP]
> **Runtime 100% listo para producción (Cloudflare Workers + R2 + Supabase):** `SupabaseSalonRepository`, las **migraciones SQL (`0001`–`0021`)**, el cableado completo en `src/lib/repositories/db.ts`, cero `getSnapshot()` en todo el código de producción y el runbook de despliegue viven listos en [`docs/deploy-cloudflare-supabase.md`](docs/deploy-cloudflare-supabase.md). Solo resta aprovisionar los servicios externos (proyecto Supabase, buckets R2, secretos en Wrangler/GitHub Actions, verificación DNS en Resend y Embedded Signup de Meta WhatsApp Coexistence).

---

## Arranque Rápido (Modo Demo Local)

No necesitas configurar ninguna credencial para probar el sistema completo en local:

```bash
npm install
npm run dev
```

Abre `http://localhost:3000`:
- **`/`** — Landing brandeada del salón (catálogo, extras, galería *"Creaciones"*, equipo, reseñas verificadas, políticas y ubicación).
- **`/reservar`**, **`/reservar/[slug]`** y **`/reservar?embed=1`** — Flujo de reserva en tiempo real (horario antes que artista, vistas **Mes / Semana**, extras dinámicos, apartado temporal de **5 minutos**, foto *inspo*, cupones `BIENVENIDA10` / `GIFT500`, lista de espera, recuperación ante colisiones `409` y modo compacto embebible).
- **`/mis-citas`** — Portal de clientas con código OTP por WhatsApp (en demo local: prueba con `222 412 3987` de Sofía Ramírez) para ver citas próximas, historial, tarjeta de sellos y paquetes activos.
- **`/cita/demo-token-sofia-1042`** — Link mágico de clienta (sin cuenta): agregar a Google / Apple `.ics` / Outlook, enviar por WhatsApp, reagendar, cancelar, tarjeta `6 / 8` sellos y retoque `+21 días`.
- **`/cita/demo-token-paula-1039`** — Cita completada con encuesta de satisfacción y redirección a reseña en Google Maps.
- **`/links`** y **`/aviso-de-privacidad`** — Bio-link de Instagram y Aviso de Privacidad LFPDPPP (Derechos ARCO).
- **`/admin`** y **`/admin/reportes`** — Panel multi-usuario minimalista con roles demo (**Dueña**, **Admin / Recepción** y **Especialista**), agenda visual, cobro dividido, paquetes, campañas de retención, generador de embed, PIN de autorización y analítica ejecutiva.

---

## Plan, Roadmap y Handoff

Todo el plan, las revisiones de arquitectura y el roadmap viven en [`docs/plan/`](docs/plan/README.md). Empieza por [`docs/plan/README.md`](docs/plan/README.md) para retomar el trabajo y por [`docs/feature-map.md`](docs/feature-map.md) para la guía determinista de verificación en navegador.

---

## Cotización y Migración a Producción

El apartado comercial y técnico de entrega para **Laikona Nails** vive en [`docs/cotizacion/`](docs/cotizacion/README.md):
- [`docs/cotizacion/cotizacion-laikona-nails.pdf`](docs/cotizacion/cotizacion-laikona-nails.pdf) — Propuesta comercial final (devand · 3 páginas).
- [`docs/cotizacion/prompt-migracion-produccion.md`](docs/cotizacion/prompt-migracion-produccion.md) — Prompt maestro de migración a Cloudflare Workers + Supabase Free + Cloudflare R2 + Meta WhatsApp Cloud API (Coexistence) + Resend + GitHub Actions.

---

## Pasar a Producción (Cloudflare Workers + R2 + Supabase + Resend + Meta WhatsApp)

Consulta el runbook completo paso a paso en [`docs/deploy-cloudflare-supabase.md`](docs/deploy-cloudflare-supabase.md). Resumen de aprovisionamiento externo:

1. **Secretos de sesión y cron:** copia `.env.example` a `.env.local` (o cárgalos en Cloudflare Workers con `npx wrangler secret put`) con `ADMIN_SESSION_SECRET`, `CLIENT_SESSION_SECRET`, `GOOGLE_TOKEN_ENCRYPTION_KEY` y `CRON_SECRET`. En producción (`NODE_ENV=production`) la autenticación falla cerrado (`fail-closed`) si faltan credenciales.
2. **Supabase:** crea el proyecto en [supabase.com](https://supabase.com), ejecuta en orden estricto todas las migraciones de `supabase/migrations/` (`supabase db push`) y `supabase/seed.sql`, da de alta el usuario `owner` en Supabase Auth + `public.admin_users`, y configura `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` y `SUPABASE_SERVICE_ROLE_KEY`.
3. **Cloudflare R2 + Workers (`wrangler.jsonc` + `worker.ts`):** crea los buckets privados `laikona-nails-media` y `laikona-nails-media-preview`, configura `RETENTION_NOTICE_EMAIL` (retención automática de 12 meses), agrega los 5 secretos de respaldo diario en GitHub Actions (`.github/workflows/supabase-backup.yml`) y despliega con `npm run cf:deploy` (los Cron Triggers nativos `*/15 * * * *` y `0 9 * * *` ejecutan recordatorios/keep-alive y retención automáticamente).
4. **Correos con `.ics` RFC 5545 (Resend):** verifica el dominio en Resend (SPF/DKIM/DMARC en Cloudflare DNS), configura `RESEND_API_KEY` y `RESEND_FROM_EMAIL`, y sincroniza plantillas con `npm run resend:sync-templates`.
5. **WhatsApp Business Cloud + Coexistence:** vincula el número en Meta Embedded Signup, apunta el webhook `{NEXT_PUBLIC_APP_URL}/api/webhooks/whatsapp` (`messages`, `statuses`, `smb_message_echoes`), carga `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_BUSINESS_ACCOUNT_ID`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET` y aprueba las **9 plantillas `es_MX`** con `npm run whatsapp:sync-templates`.
6. **Integraciones opcionales:** Google Calendar OAuth 2.0 (`{NEXT_PUBLIC_APP_URL}/api/integrations/google/callback`), Mercado Pago (`{NEXT_PUBLIC_APP_URL}/api/webhooks/mercadopago`) o Twilio SMS desde `/admin/integraciones`.

---

## Scripts de Verificación

Ningún cambio se considera terminado hasta que el gatekeeper completo pase con **0 errores y 0 warnings**, acompañado de la suite E2E:

```bash
npm run verify             # Gatekeeper completo: typecheck + guardrails + deadcode + test + build + doctor
npm run test:e2e           # Suite E2E: rutas públicas, SEO, PWA /sw.js, embed, OTP /mis-citas, concurrencia 409 y RBAC
npm run typecheck          # Verificación estricta de TypeScript
npm run guardrails         # Reglas AST (cero comentarios, cero useEffect/setTimeout en UI, Astryx) + seed parity + oxlint
npm run deadcode           # Detección de archivos/exports/dependencias sin uso (knip)
npm test                   # Motor de disponibilidad, DST, concurrencia, seguridad, analítica, paquetes y property tests (fast-check)
npm run db:test            # Migraciones 0001→última + seed desde base vacía (PGlite, sin Docker) + tests SQL de supabase/db-tests (RLS, anti-colisión, privilegios RPC)
npm run doctor             # Validación Astryx (astryx doctor --built .next)
npm run build              # Build de producción Next.js
```

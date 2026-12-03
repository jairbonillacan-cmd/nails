# Plan de mejora integral en 7 fases — LAIKONA NAILS

**Fecha:** 2 dic 2026 · **Revisión:** 2 (segunda pasada de análisis) · **Base:** `main` en `cbf4a0c`

**Alcance:**
- Público: landing, `/links`, reservas (`/reservar`, `/reservar/[slug]`).
- Clienta: `/cita/[token]`, portal `/mis-citas`.
- `/admin` completo (16 módulos).
- API (47 rutas), datos (Supabase, migraciones `0001`–`0024`) e infraestructura (Cloudflare Workers + R2).

Este plan parte de lo que ya está hecho (ver [README.md](./README.md), [super_mejoras.md](./super_mejoras.md) y [admin-auditoria-2026-11-30.md](./admin-auditoria-2026-11-30.md)) y **no repite** trabajo cerrado. Cada hallazgo indica su evidencia (archivo:línea o medición). Lo que todavía no está confirmado se marca **Verificar**.

---

## Qué cambió en esta revisión

La segunda pasada leyó el código de cada punto que la primera versión daba por supuesto. Resultado:

**Corregido: ya existía, así que se quitó o se reencuadró**
- **Embudo de reservas:** ya existe, con 6 etapas (`page_view → booking_started → slot_held → details_completed → deposit_submitted → booking_confirmed`) en `src/lib/contracts/enums.ts:68` y una sección en Reportes (`reportes/page.tsx:323`). La Fase 3 ahora lo **amplía**; no lo crea.
- **Apartado con cuenta regresiva y "más tiempo":** ya existe (`HoldExtendDialog.tsx`, `BookingHelpDialog.tsx`).
- **Reprogramar y cancelar desde `/cita/[token]`:** ya existe, con política de ventana (`ManageBookingView.tsx:268`).
- **`noindex`:** ya está en `/cita` y `/mis-citas`.
- **`state` de Google OAuth:** ya se verifica (`google/callback/route.ts:84`).
- **Límite en el login del admin:** ya existe (`session/route.ts`, 25 por ventana). `analytics/events` y `media` también tienen límite.
- **Portal:** ya tiene pestaña de recompensas (`PortalRewardsTab.tsx`).
- **Web Push:** ya se envía (`integrations/web-push.ts`).
- **Service Worker:** ya está versionado (`laikona-v2`).
- **JSON-LD:** ya incluye `aggregateRating` y `OfferCatalog`.
- **E2E:** son ~5 bloques de escenarios (rutas públicas + SEO, reserva SPEI + ICS, carrera de doble reserva, RBAC, flujo en navegador), no 4 pruebas sueltas.

**Nuevo: hallazgos que la primera versión no vio**
- **N1 · Bug de SEO.** La landing llama a `buildHomeStructuredData` **sin horarios** (`LandingView.tsx:110`). El JSON-LD cae en `DEFAULT_OPENING_HOURS` (`structured-data.ts:186`), un horario fijo que no sale de Horarios. Google puede mostrar un horario distinto al real. Es la misma clase de duplicado que se corrigió en `cbf4a0c`.
- **N2 · Dos derivaciones del mismo dato.** `deriveOpeningHoursSpecification` (`structured-data.ts`) y `src/lib/availability/weekly-hours.ts` calculan el horario por separado. Deben salir de una sola función.
- **N3 · Privacidad.** GA4 y Meta Pixel se cargan sin consentimiento en cuanto existen sus IDs (`SalonThemeProvider.tsx:201-223`), como scripts inline. Esto:
  - choca con el aviso de privacidad;
  - obliga a mantener `script-src 'unsafe-inline'` en la CSP;
  - le cuesta rendimiento a la landing.
- **N4 · La caché de la landing la rompe una cookie.** `page.tsx:70` lee `cookies()` solo para decidir si mostrar la intro (`lk_intro`). Esa lectura impide servir la landing desde caché.
- **N5 · Caché de OpenNext sin configurar.** `open-next.config.ts` es `defineCloudflareConfig()` vacío, sin *incremental cache* ni *tag cache*. Hay que configurarlo antes de esperar ISR en Workers.

**Reordenado**
- Se agregó una **Fase 1.0 de victorias rápidas** (2 días, alto impacto, bajo riesgo).
- Cada tarea lleva prioridad **P0/P1/P2** y esfuerzo **S/M/L**.
- Se agregó la sección **Decisiones de la Dueña**: lo que el código no puede decidir solo.

---

## 0. Diagnóstico

### Lo que ya está fuerte (no tocar sin motivo)

- **Dominio y concurrencia.**
  - Motor de disponibilidad optimizado (129 ms → 18 ms).
  - `EXCLUDE USING gist`, apartados con extensión, `Idempotency-Key` y máquina de estados de cita.
- **Seguridad.**
  - RBAC `owner/admin/specialist`, sesiones firmadas y PIN de Dueña con `scrypt`.
  - OTP con límite por IP y teléfono.
  - Webhooks con HMAC, tokens de Google cifrados (AES-256-GCM) y `state` de OAuth verificado.
  - Bindings de rate limit en Workers (`PUBLIC_WRITE_LIMITER`, `OTP_WRITE_LIMITER`) y límite en login, media y analítica.
  - CSP, HSTS, COOP/CORP y `X-Frame-Options`.
- **Calidad.**
  - `npm run verify` en verde con 0 errores y 0 advertencias.
  - 816 tests unitarios en 132 archivos, con property tests.
  - `db:test` (PGlite), guardrails AST, `oxlint`, `knip`, `astryx doctor` y E2E con Playwright.
- **Producto.**
  - Los 16 módulos de admin, con navegación móvil (`AdminMobileNav`).
  - Portal OTP con recompensas, PWA, Web Push, embudo en Reportes y atribución UTM/QR.
  - SEO local con JSON-LD.

### Hallazgos vigentes

| # | Área | Hallazgo | Evidencia | Prioridad |
|---|---|---|---|---|
| N1 | SEO | El JSON-LD de la landing usa un horario fijo, no el de Horarios. | `LandingView.tsx:110`, `structured-data.ts:186` | **P0 · S** |
| N2 | Datos | Dos funciones derivan el horario semanal por separado. | `structured-data.ts` vs `availability/weekly-hours.ts` | P0 · S |
| N3 | Privacidad / seguridad | GA4 y Meta Pixel cargan sin consentimiento, inline. | `SalonThemeProvider.tsx:201-223` | **P0 · M** |
| H1 | Rendimiento | **Todas** las rutas son dinámicas (`ƒ`), incluidas `/`, `/links`, `/aviso-de-privacidad`, `robots`, `sitemap`, `manifest` y las imágenes OG. El `layout.tsx` raíz declara `force-dynamic`. | Tabla de `next build`; `layout.tsx:17`, `page.tsx:18` | P1 · L |
| H2 | Rendimiento / costo | Cada visita a la landing consulta Supabase (bootstrap + reseñas). `getCachedPublicBootstrap` usa `React.cache`, que solo dura una petición. | `src/app/page.tsx` | P1 (con H1) |
| N4 | Rendimiento | La cookie de la intro obliga a renderizar en cada visita. | `page.tsx:70` | P1 · S |
| N5 | Infraestructura | OpenNext sin *incremental cache* ni *tag cache*. | `open-next.config.ts` | P1 · M |
| H3 | Rendimiento | DM Sans y Source Serif se cargan dos veces: `next/font` en `layout.tsx` y `@fontsource` (4 pesos, todos los subconjuntos) en `src/themes/*/…fonts.css`. El admin suma Inter y Plus Jakarta Sans. **Verificar** qué familia usa realmente el tema Astryx. | `layout.tsx:3`, `astryx-themes.ts:8,11`, `admin/layout.tsx:3` | P1 · S |
| H4 | Rendimiento | Solo 4 de 14 componentes de la landing con `<img>` usan `srcSet`/`sizes`. `public/` pesa 5.6 MB. | `src/components/landing/*.tsx` | P1 · M |
| H5 | Rendimiento admin | 16/16 páginas de `/admin` son `'use client'`, con cascada HTML → JS → `fetch`. | `src/app/admin/**/page.tsx` | P2 · L |
| H6 | Seguridad | La CSP permite `script-src 'unsafe-inline'`. Lo provocan sobre todo los píxeles inline (N3) y el JSON-LD. | `next.config.ts` | P1 · M |
| H7 | Seguridad | Las rutas sin limitador propio son todas de admin con `requireAdmin`, crons con secreto o webhooks firmados. Riesgo bajo. **Hecho:** límite por sesión en endpoints costosos con `limitAdminExpensiveRequest` (reportes, velocidad del sitio y exportación CSV en `operations`). | Barrido de `src/app/api/**/route.ts` | P2 · S |
| H8 | Operación | El respaldo diario falla porque faltan secretos de GitHub. No hay rastreo de errores externo ni alertas. | Workflow de respaldo; sin Sentry ni alertas | **P0 · M** |
| H9 | Mantenibilidad | Archivos gigantes. | `supabase-repo.ts` 12,794 · `db.ts` 10,336 · `notifications.ts` 2,122 · `engine.ts` 1,287 · `fidelizacion/page.tsx` 1,055 · `port.ts` 1,037 | P2 · L |
| H10 | Diseño | `admin.css` tiene 5,419 líneas y 387 clases `ad-*`, 16 sin uso. `landing.css` 1,602 y `globals.css` 1,834. | Conteo contra `src/**` | P2 · L |
| H11 | Calidad | E2E en un solo archivo, sin pruebas automáticas de accesibilidad (axe), sin regresión visual y sin Lighthouse CI. | `e2e/nails.e2e.mjs` | P1 · M |
| H12 | UX reservas (375 px) | Pestañas de categoría cortadas ("Pies…") sin indicar que hay más. **Hecho en 1.0.** Descartado al verificar: los dos `h2` "Tu cita" están ocultos a lectores de pantalla en móvil, y la barra fija no tapa la última tarjeta. | Navegador, `/reservar` a 375×812 | ~~P1~~ Hecho |
| H13 | Coherencia admin | La cola "Citas sin cobrar" de Caja no respeta la búsqueda. "Total gastado" ($350) en el perfil vs "Cobrado" ($200) en Caja parecen contradecirse. | Navegador, cuenta demo | P1 · S |
| H14 | Seguridad / producto | ~~Simuladores activos en producción.~~ **Descartado:** ambas rutas devuelven 403 en producción salvo `WHATSAPP_SIMULATOR_ENABLED=true`, la UI se oculta con `simulatorAllowed`, y está cubierto en `whatsapp-api.test.ts` y `security.test.ts`. | `src/app/api/admin/**/simulate` | — |

> Las mediciones de tiempo en `next dev` no representan producción. La **línea base oficial** se toma con `npm run cf:preview` + Lighthouse móvil y, ya en producción, con Web Vitals reales (Fase 2).

---

## Principios

1. **Lanzar seguro y medir antes de optimizar.** Sin datos reales de clientas no se sabe qué duele.
2. **Una fuente de verdad por dato.** Si un dato se muestra en dos lugares, sale de una sola función y tiene test de paridad (`cross-module-parity.test.ts`). N1/N2 son el siguiente caso.
3. **Restar antes de sumar.** Cada fase empieza borrando código muerto, CSS sin uso o rutas sobrantes.
4. **Sistema antes que parche.** Cada bug repetido se convierte en tipo, regla de guardrail o property test (regla del repo).
5. **Terminado =**
   - `npm run verify` en 0 errores y 0 advertencias, más E2E en verde.
   - Navegador a 375, 768 y 1280 px, en claro y oscuro.
   - Métrica de la fase anotada en este documento.

**Leyenda:**
- **P0** bloquea el lanzamiento o es un error visible.
- **P1** es de alto impacto.
- **P2** es mejora de fondo.
- Esfuerzo: **S** < 1 día · **M** 1–3 días · **L** > 3 días.

---

## Fase 1 — Lanzamiento seguro, privacidad y observabilidad

**Objetivo:** que la app esté en producción, sea legal, esté respaldada y vigilada, y que los errores visibles de hoy desaparezcan.

**Duración:** 1 semana (incluye 1.0).

### 1.0 Victorias rápidas — **completada el 2 dic 2026**

Resultado:
- **JSON-LD:** publicaba "cierra 19:00" con un horario fijo. Ahora sale de Horarios: lunes a sábado, 10:00–20:30.
  - `WeeklyHours.dailyHours` es la única fuente; se borró `DEFAULT_OPENING_HOURS`.
  - Sin horarios configurados, el JSON-LD se omite en vez de inventarse.
- **Visítanos:** dice "Citas de 10:00 a.m. a 6:00 p.m." (rango de inicio de cita), para no contradecir el horario de apertura que ve Google.
- **Caja:** la cola "Citas sin cobrar" respeta la búsqueda ("N de M coinciden").
- **Perfil:** dice "Valor de sus visitas" y "Por cobrar", calculado desde la misma cola, con test de paridad.
- **Reservas:** las pestañas de categoría se desvanecen en el borde mientras hay más (scroll-driven, con `@supports` y `prefers-reduced-motion`).
- **CSS:** se borraron 16 clases `ad-*` sin uso (−150 líneas); el guardrail `css-unused-admin-class` evita que vuelvan.

Tareas originales:

| Tarea | Prioridad | Esfuerzo | Detalle |
|---|---|---|---|
| Horario real en JSON-LD (N1, N2) | P0 | S | `deriveOpeningHoursSpecification` pasa a usar `salonWeeklyHours`/`summarizeWeeklyRules` de `weekly-hours.ts`. La landing le pasa los `weeklyHours` del equipo, que ya llegan en el bootstrap gracias a `0024`. Se borra `DEFAULT_OPENING_HOURS` o queda solo para "sin horarios". Se agrega un test de paridad: el JSON-LD y la sección Visítanos muestran los mismos días y horas. |
| Caja respeta la búsqueda (H13) | P1 | S | La cola "Citas sin cobrar" se filtra con `q`. Test en `cajaActions`. |
| Nombres que no se contradicen (H13) | P1 | S | Perfil: "Valor de sus citas"; Caja: "Cobrado"; y "Por cobrar" donde haya diferencia. Test de paridad. |
| Simuladores apagados en producción (H14) | P1 | S | 404 salvo modo demo o flag explícita. Test en `security.test.ts`. |
| Pestañas de categoría en móvil (H12) | P1 | S | Degradado más flecha, o chips que envuelven a 375 px. |
| Encabezado duplicado y barra fija (H12) | P1 | S | Un solo `h2` accesible por paso. `padding-block-end` igual a la altura de la barra. |
| CSS muerto (H10) | P2 | S | Borrar las 16 clases `ad-*` sin uso y agregar un guardrail que las detecte. |

### Avance del código de la Fase 1 — 2 dic 2026

- **1.2 hecho en código:**
  - GA4 y Meta Pixel cargan solo tras "Aceptar". Ya no son scripts inline: `public/analytics/ga4.js` (Consent Mode v2) y `public/analytics/meta-pixel.js`, con `strategy="lazyOnload"`.
  - Aviso de cookies con "Solo necesarias" y "Aceptar" del mismo peso (`AnalyticsConsentBanner`). La elección se guarda en `localStorage`, así no rompe la caché de la Fase 2.
  - El admin ya no carga píxeles.
  - El aviso de privacidad lista los encargados reales y tiene una sección `#cookies`.
  - Verificado en navegador: sin elegir o con "Solo necesarias" no hay peticiones a Google ni a Meta.
- **1.4 hecho en código:**
  - Guardrail `api-route-protected`.
  - Límite por sesión en reportes (30/min) y exportación CSV (10/5 min).
  - Dependabot semanal con versiones mayores ignoradas.
  - `npm audit --omit=dev --audit-level=high` en CI.
- **Pendiente, fuera del código:** 1.1 (secretos, Supabase prod, restauración), 1.3 (cuenta de Sentry o Logpush, alertas, monitor externo) y las decisiones de la Dueña sobre el texto legal.
- **CSP sin `unsafe-inline` (1.4), pospuesta a propósito:** Next inyecta scripts inline (payload RSC). Quitarlo exige nonces por petición, y eso obliga a render dinámico, lo que choca con la caché pública de la Fase 2. Se retoma con nonces solo en `/admin`, `/cita` y `/mis-citas` cuando la Fase 2 deje lo público en caché.

### 1.1 Puesta en producción (P0)
- Supabase prod: aplicar `0001`–`0024` y `seed.sql`; crear la Dueña en Auth y vincularla como `owner`.
- R2, DNS, Resend (SPF/DKIM/DMARC), Meta WhatsApp Coexistence y secretos de Wrangler y GitHub, según el §8 de [deploy-cloudflare-supabase.md](../deploy-cloudflare-supabase.md).
- Arreglar el respaldo diario (H8) y **probar una restauración** en un proyecto vacío; anotar la fecha aquí. Un respaldo que no se ha restaurado no cuenta.

### 1.2 Privacidad y consentimiento (N3, P0)
- Aviso de cookies mínimo (Astryx `Banner`), con "Aceptar" y "Solo necesarias" del mismo peso visual.
- GA4 y Meta Pixel **solo** después de aceptar:
  - GA4 en *Consent Mode v2* (por defecto `denied`).
  - Meta Pixel cargado desde un archivo propio, no inline, para que la CSP pueda quitar `unsafe-inline` (Fase 1.4).
- `aviso-de-privacidad`:
  - Listar los encargados reales: Supabase, Cloudflare, Resend, Meta (WhatsApp y Pixel), Google (Calendar y Analytics) y Mercado Pago.
  - Finalidades primarias y secundarias.
  - Derechos ARCO (ya hay exportación).
- Consentimiento de marketing por WhatsApp separado del de recordatorios. Se guarda con fecha y se respeta en las campañas de cumpleaños y reactivación.
- Cron `retention` (12 meses): confirmar que corre en producción y deja registro.

### 1.3 Observabilidad (H8, P0)
- Rastreo de errores en cliente y servidor (Sentry Free o Workers Logs + Logpush) con versión de release y PII redactada; reusar el redactor del logger.
- Alertas:
  - 5xx > 1% en 5 min.
  - Fallo de webhook de Mercado Pago o WhatsApp.
  - Cron `reminders` sin correr en 30 min.
  - Cuota de WhatsApp al 80%.
  - Respaldo fallido.
  - Subrequests de Workers cerca del límite del plan.
- Monitor externo de `/`, `/reservar` y `/api/public/bootstrap`.
- "Salud del sistema" en `/admin/integraciones`: a los contadores del outbox que ya existen, sumar la última corrida de cada cron y el último respaldo.

### 1.4 Endurecimiento (P1)
- **CSP sin `unsafe-inline` en scripts (H6):**
  1. Píxeles fuera de inline (1.2).
  2. JSON-LD con hash o como `<script type="application/ld+json">`. El JSON-LD no se ejecuta, pero hay que confirmar cómo lo trata la CSP en los navegadores objetivo; **verificar**.
  3. Nonces en rutas dinámicas (`/admin`, `/cita`, `/mis-citas`).
  4. Una semana en `Content-Security-Policy-Report-Only` con endpoint de reportes; después, aplicarla.
- Límite por sesión en endpoints costosos de admin (reportes, exportación CSV, campañas) (H7).
- Guardrail: toda `route.ts` fuera de `cron/` y `webhooks/` llama a `checkRateLimit` o a `requireAdmin`, con una lista de excepciones explícita.
- Correr el skill `security-audit` de Cloudflare sobre:
  - `/api/media/[...path]` (path traversal y autorización de comprobantes).
  - `/api/bookings/manage/[token]`: el token es un UUID v4 sin guiones (122 bits, suficiente); **verificar** si expira o rota al reprogramar.
  - Exportación ARCO (quién y con qué registro).
- Dependencias: `npm audit` en CI, Renovate o Dependabot semanal, y fijar versiones menores de `next`, `@supabase/*`, `@astryxdesign/*` y `@opennextjs/cloudflare`.
- Procedimiento de rotación de secretos (sesión, cifrado de tokens, VAPID, webhooks) en 1 página.

**Criterios de aceptación**
- Una reserva real de punta a punta en producción: anticipo SPEI → comprobante → confirmación → recordatorio por WhatsApp y email.
- Restauración probada, con fecha anotada.
- Un error provocado aparece en el rastreador en menos de 1 minuto y dispara una alerta.
- Sin consentimiento, la pestaña Network no muestra peticiones a Google ni a Facebook.
- El JSON-LD muestra el horario de Horarios, con un test que lo confirma.

---

## Fase 2 — Rendimiento público: landing, `/links` y `/reservar`

**Objetivo:** primera impresión instantánea en un Android de gama media con 4G y menos costo por visita.

**Duración:** 1–1.5 semanas.

**Metas (móvil, p75 real):**
- LCP < 2.0 s
- INP < 150 ms
- CLS < 0.05
- TTFB de la landing < 200 ms desde caché
- JS inicial de `/reservar` < 120 KB gzip
- 0 subrequests a Supabase por visita a la landing con la caché caliente

### Avance de la Fase 2 — 2 dic 2026

- **N4 resuelto restando:** la intro ya no se mostraba (`LandingIntro` siempre salía con `data-phase="done"`). Se borraron `LandingIntro`, `useIntroCurtain`, `lib/intro.ts`, la lectura de `cookies()` en `page.tsx` y ~90 líneas de CSS de la cortina. La landing ya no depende de cookies.
- **H3 verificado:** la parte pública solo descarga las 4 fuentes de `next/font` (DM Sans 400/500/700 y Source Serif 500). Los `@fontsource` del tema solo entran por `astryx-themes.ts`, que carga el admin. La duplicación queda en el admin (Inter + Jakarta + `@fontsource`) y depende de la decisión de tipografía de la Dueña.
- **Pendiente:**
  - 2.2 página completa en caché (ISR): bloqueado. Sin `force-dynamic`, `next build` genera la landing con los datos del entorno de build, y `.env.production.local` no tiene `SUPABASE_SERVICE_ROLE_KEY`. La landing saldría con datos demo. Requiere decidir si el build usa la llave de servicio, o generar la landing solo en la primera visita.
- **2.1 hecho (2 dic):**
  - Bucket R2 `laikona-nails-cache` (*incremental cache*) y base D1 `laikona-nails-tag-cache` (*tag cache* `d1-next-tag-cache`, el recomendado en la versión 1.20.19 instalada). Ambos están en `open-next.config.ts` y `wrangler.jsonc`. `cf:deploy` crea la tabla `revalidations`.
  - Plan B de 2.2 aplicado: el bootstrap público y las reseñas del estudio se guardan con `unstable_cache` (60 s, tag `public-catalog`), compartido entre aislados del Worker. `invalidatePublicEdgeCache('all')`, que ya llaman las rutas del admin que cambian catálogo, marca el tag con `revalidateTag(…, { expire: 0 })`. Solo se activa en producción; en desarrollo y pruebas no hay caché compartida.
  - Desplegado en la versión `45ce21a8`. Las rutas públicas responden 200; la landing en caliente tarda de 400 a 500 ms.
  - Comprobado en R2: la entrada que sube `cf:deploy` se lee desde el bucket remoto y es idéntica al archivo del build. El conteo de `r2 bucket info` tarda en actualizarse.
  - **Comprobado que cada visita usa la caché (2 dic):** con `NEXT_PRIVATE_DEBUG_CACHE` activo un momento (versión `a19c9e80`, ya retirado en `1cbdbb33`), cada visita a `/` lee de R2 las dos entradas (bootstrap y reseñas) con tag `public-catalog`, y D1 responde `hasBeenRevalidated -> false` e `isStale -> false`, así que se sirven desde caché. La segunda visita tardó 225 ms contra 913 ms de la primera.
  - Invalidación al guardar: `public-cache-tag.test.ts` comprueba que en producción `invalidatePublicEdgeCache('all')` expira el tag `public-catalog` con `{ expire: 0 }`, que los cambios solo de disponibilidad no lo tocan y que las rutas `services`, `team`, `brand`, `packages` y `onboarding` lo llaman. Los cambios de horarios no invalidan y tardan hasta 60 s (dentro del criterio de 2.2). Falta la prueba de punta a punta en producción: requiere iniciar sesión en el admin real y guardar un cambio.
- **2.4 revisado:** las fotos de la landing ya pasan por `landingPhoto()` (`srcSet` 480 + original y `sizes`), con `width`/`height`, `decoding="async"` y `fetchPriority="high"` solo en el hero. Los `<img>` restantes son íconos SVG, que no necesitan variantes. Falta generar variantes al subir desde Mi página: un Worker no puede redimensionar sin Cloudflare Images (binding `IMAGES`), que es un servicio de la cuenta.
- **2.5 revisado:** los pasos del widget, los diálogos de la landing y los paneles pesados del admin ya cargan con `next/dynamic`.
- **Pendiente de Fase 2:**
  - 2.2 ISR (ver arriba).
  - 2.4 variantes al subir (requiere activar Cloudflare Images).
  - 2.6 panel "Velocidad de tu página": hecho. Migración `0026_web_vitals.sql` aplicada en producción el 2026-12-03 (RLS activo, `anon` sin acceso); las visitas reales ya guardan muestras en `web_vital_samples`.
- **2.6 panel de velocidad (2 dic):** tabla `web_vital_samples` (migración 0026: RLS, sin acceso `anon`, solo owner/admin leen, checks de métrica, valor, calificación y ruta; prueba en `supabase/db-tests/005_web_vitals.sql`). `/api/analytics/vitals` guarda cada muestra además del log; si falla, solo registra `web_vital_store_failed`. `/api/admin/reports/vitals` (owner/admin, no especialistas) devuelve el p75 de los últimos 28 días por métrica con los umbrales de Core Web Vitals y las 3 páginas con LCP más lento (mínimo 5 muestras). Tarjeta "Velocidad de tu página" en Reportes. El cron de retención borra muestras de más de 35 días. Probado en local con visitas reales del navegador.
- **2.6 Web Vitals reales (2 dic, versión `7da9168e`):** las páginas públicas mandan LCP, INP, CLS, FCP y TTFB con `sendBeacon` a `/api/analytics/vitals`. La ruta valida con Zod (`RecordWebVitalSchema`), limita por IP y escribe un log estructurado `web_vital` que se consulta en Workers Logs (Cloudflare → Workers → laikona-nails → Logs, filtrando `web_vital`). No guarda IP, sesión ni query string; `/cita/<token>` queda como `/cita/[token]` (property test con fast-check) y `/admin` no se reporta. Comprobado en producción con `wrangler tail`.
- **2.6 Lighthouse CI hecho (2 dic):** flujo `Lighthouse` (push a `main` y manual), móvil, mediana de 3 corridas, con reportes en el artefacto `lighthouse-reports`.
  - Línea base de laboratorio: `/` LCP 6.1 s, rendimiento 54–56, JS 420 KB; `/reservar` LCP 3.3–3.9 s, rendimiento 76–81, JS 545 KB. Accesibilidad ≥ 95 y CLS ≤ 0.05 pasan.
  - Trinquete: el flujo falla si LCP pasa de 7 s (`/`) o 4.5 s (`/reservar`), o si el JS crece. Bajar los límites conforme mejore.
  - Causa medida en `/`: no es la red (TTFB < 60 ms; la imagen LCP tiene `fetchpriority=high` y es descubrible). Es el hilo principal con CPU 4× más lenta: ~2.4 s de hidratación de React (`react-dom`), 1.5 s de estilo y layout, y 65 KB de un parser ICU de `@formatjs` que viaja a la landing.
  - **Landing como componente de servidor (2 dic, versión `a859ab68`):** `LandingView` ya no viaja al navegador. `LandingConnect`, `LandingReviews`, `LandingFooter` y `LandingParts` se arman en el servidor; el *reveal* al hacer scroll es la isla `LandingRevealOnScroll`. En `/`: bloqueo del hilo principal de ~840 a ~350 ms, rendimiento de ~55 a ~70, JS de 410 a 393 KB. El trinquete ahora incluye TBT ≤ 600 ms y JS ≤ 415 KB en `/`.
  - El parser ICU viene de `@astryxdesign/core` (su i18n), no del código del salón; quitarlo requiere cambiar Astryx.
  - **`/reservar` bimodal resuelto en parte:** en las corridas lentas el LCP era el título serif del encabezado, que se repintaba al llegar la fuente. `next/font` precargaba 6 archivos (`latin` y `latin-ext`) por el header `Link`, compitiendo con imágenes y JS. Ahora solo se precarga `latin` (las caras `latin-ext` siguen en el CSS por `unicode-range`). Con eso `/`: de 6.1 a 5.8 s. `/reservar` sigue alternando (3.4 s o 6.6 s según la corrida): en todas las corridas fuentes e imágenes llegan en menos de 125 ms, pero en las lentas el encabezado (`Reserva tu cita` y `Paso 1 de 4`) se vuelve a pintar después de la hidratación. Se probó `display: optional` en ambas fuentes (versiones `13133c49` y `1ae9e6e`): no quitó las corridas lentas (siguieron 1 a 3 de cada 3) y se revirtió a `swap` para no arriesgar la fuente de marca en la primera visita. Lo que sí se mide: en las corridas lentas el LCP observado cae ~100 ms después del FCP, y Lighthouse lo simula después de todo el JS; en las rápidas FCP y LCP coinciden. En el navegador real el LCP es el texto "Elige un servicio" a 40 ms del FCP, así que la variación parece de la simulación (Lantern) más que de usuarias reales. Las Web Vitals reales (2.6) lo confirmarían. Límite de `/reservar` en 7.5 s.
  - `npm run doctor` también aparta `.wrangler`: el estado local de R2/D1 de `cf:preview` hacía que `astryx doctor` se quedara sin memoria.

### 2.1 Prueba de concepto de caché en Workers (N5; hacer primero)
- Configurar en `open-next.config.ts` un *incremental cache* (R2) y un *tag cache* (D1 o el recomendado por la versión instalada de `@opennextjs/cloudflare`; **verificar** en su documentación).
- Probar en `cf:preview` con una página que se revalida por tag. Si falla, plan B: caché de datos con TTL de 60 s más purga manual al guardar.

### 2.2 Landing y páginas públicas en caché (H1, H2, N4)
- Quitar `force-dynamic` del `layout.tsx` raíz y de `/`, `aviso-de-privacidad`, `sitemap`, `robots`, `manifest` y las imágenes OG.
- Mover la decisión de la intro (`lk_intro`) al cliente: el HTML la incluye oculta y un script pequeño o `:has()` la muestra si no existe la cookie. Así la página queda cacheable.
- Revalidar por etiqueta (`revalidateTag('public-bootstrap')`) al guardar Mi página, Servicios, Equipo, Horarios, Galería o Ajustes de anticipo, y al aprobar reseñas. Los puntos de guardado ya existen en las rutas `api/admin/*`.
- `/reservar`: el catálogo llega cacheado y solo `/api/availability` y los apartados siguen dinámicos.

### 2.3 Tipografías (H3)
- Una sola vía: `next/font` (autohospeda, `size-adjust`, sin CLS). Quitar los `@fontsource` del tema público y apuntar los tokens de fuente del tema a las variables de `next/font`.
- Solo los pesos usados y los subconjuntos `latin` + `latin-ext`.
- Admin: decidir si Inter + Plus Jakarta aportan o si DM Sans da coherencia con la marca y ahorra 2 familias (ver Decisiones de la Dueña).
- `knip` confirma si `@fontsource/*` puede salir de `package.json`.

### 2.4 Imágenes (H4)
- Componente `<ResponsiveImage>` en `src/components/ui/`:
  - `srcSet` en 3 anchos, `sizes` y AVIF/WebP.
  - `width`/`height` obligatorios y `decoding="async"`.
  - `fetchPriority="high"` solo en el hero.
- Guardrail: prohibido `<img>` crudo en `src/components/landing/**`.
- Variantes al subir desde Mi página (480, 960 y 1600 px en R2) y un script de una sola vez para `public/landing`.
- El lightbox descarga la imagen grande solo al abrir.

### 2.5 JavaScript
- Analizar el bundle y fijar presupuestos por ruta en CI.
- `BookingWidget` (851 líneas): `dynamic()` para los pasos 2–4, el cargador de comprobante y los diálogos (`HoldExtendDialog`, `BookingHelpDialog`).
- Landing: menú móvil, lightbox, diálogo de servicio y perfil de especialista se cargan al interactuar.
- Píxeles de terceros (después del consentimiento) con `strategy="lazyOnload"`.

### 2.6 Medición continua
- Web Vitals reales enviados a `/api/analytics/events`, que ya existe y tiene límite, con un panel "Velocidad del sitio" en Reportes.
- Lighthouse CI en `verify.yml` con presupuestos: LCP de laboratorio < 2.5 s y JS por ruta.

**Criterios de aceptación**
- `next build` muestra `/`, `/links`, `/aviso-de-privacidad`, `sitemap`, `robots` y `manifest` como estáticas o ISR, no `ƒ`.
- E2E: cambiar Horarios se refleja en la landing en menos de 60 s.
- Lighthouse móvil ≥ 95 en las 4 categorías para `/` y `/reservar`.

---

## Fase 3 — Reservas: el embudo de conversión

**Objetivo:** que más visitas terminen en una cita confirmada, con menos dudas y menos "¿sí quedó?".

**Duración:** 1.5 semanas.

### Avance de la Fase 3 — 2 dic 2026

- **Bug corregido:** `deposit_submitted` nunca se enviaba, así que "Mandaron su comprobante" siempre salía en 0. Ahora se registra al subir el comprobante en `/cita/[token]`, con la misma sesión del embudo (`lib/funnel-client.ts`).
- **3.1 hecho:**
  - Etapas `service_selected`, `staff_selected`, `slot_conflict` y `hold_expired`, con migración `0025` (CHECK ampliado) y prueba en `db-tests`.
  - El embudo es monótono: quien llegó a una etapa posterior cuenta en las anteriores, así las sesiones viejas sin `service_selected` no distorsionan.
  - Reportes marca "Aquí se van más" y muestra una línea de fricción.
  - El orden refleja el flujo real: confirmar la cita → mandar comprobante.
- **3.5:** "Copiar monto" junto a "Copiar CLABE". El enlace de Google Calendar ya existía (Google, Outlook, Office 365 e ICS).
- **3.4 verificado:** `autocomplete` (`name`, `tel-national`, `email`, `bday`) ya estaba.
- **Aplicar en producción:** `supabase db push` con `0025` antes de desplegar este código. Si no, Supabase rechaza los eventos nuevos (best-effort; no rompe la reserva).

### 3.1 Ampliar el embudo que ya existe
- Agregar etapas a `FunnelEventTypeSchema`:
  - `service_selected` y `staff_selected` (antes de `slot_held`).
  - `slot_conflict` y `hold_expired` (fricción).
  - `proof_uploaded` (si no coincide con `deposit_submitted`).
- Dimensiones: dispositivo, origen (UTM/QR, ya existe), servicio y especialista.
- Reportes: caída por etapa, comparación entre periodos y "dónde se van" con la etapa de mayor pérdida resaltada.
- Migración si la columna del tipo de evento tiene `CHECK` o enum en la base (**verificar** en `schema.ts`).

### 3.2 Paso 1 · Servicios
- Corrección de pestañas a 375 px (ya en 1.0).
- Llegar desde la landing con el servicio preseleccionado (`/reservar?servicio=<slug>`) y saltar al paso 2. **Verificar** si el diálogo de servicio de la landing ya pasa el parámetro.
- Tarjeta de servicio: foto real, "incluye" y una etiqueta "Más pedido" calculada desde Reportes, no escrita a mano.

### 3.3 Paso 2 · Especialista y horario
- "Cualquier especialista": primera hora disponible del equipo, con el nombre asignado visible antes de confirmar.
- Semana visible, días sin espacio atenuados y "Próximo disponible: jue 10:00 a.m." cuando el día está lleno.
- Sin horarios en 14 días: lista de espera en el mismo lugar.

### 3.4 Paso 3 · Datos
- Teléfono con máscara MX y validación en `blur`, más `autocomplete` (`tel`, `name`, `email`).
- Clienta con sesión del portal: datos prellenados.
- Recuperar el progreso si recarga o cambia de app: estado del asistente en `sessionStorage`, reanudando con el apartado vigente. Hoy solo sobrevive dentro de la misma pestaña sin recargar.
- Comprimir la foto de inspiración en el cliente antes de subirla.

### 3.5 Paso 4 · Anticipo y confirmación
- Botones "Copiar CLABE" y "Copiar monto" (**verificar** si ya existen en `ClientConfirmStep.tsx`).
- Estado del comprobante: "Recibido, Karla lo revisa en menos de 2 h".
- Pantalla final:
  - Resumen
  - "Agregar a mi calendario" (`.ics` ya existe; agregar enlace de Google Calendar)
  - Enlace a `/cita/[token]`
  - Política de cancelación en una línea
- Correo y WhatsApp de confirmación con el mismo contenido (ver 4.3).

### 3.6 Accesibilidad del flujo
- Un `h2` por paso.
- Foco al encabezado (`useStepHeadingFocus`, ya existe).
- `aria-live` en el cambio de paso y en la cuenta regresiva del apartado.

**Criterios de aceptación**
- Embudo ampliado con datos de 2 semanas.
- Meta orientativa: +15% en `booking_confirmed / booking_started` frente a la primera quincena.
- E2E: reserva normal, conflicto, "cualquier especialista", lista de espera y recarga a mitad del flujo.

---

## Fase 4 — Experiencia de la clienta después de reservar

**Objetivo:** que la clienta resuelva sola y regrese.

**Duración:** 1 semana.

### Avance de la Fase 4 — 2 dic 2026

- **4.1 token:** el enlace de la cita caduca 90 días después de que termina (`lib/cita/manage-link.ts`, con prueba de propiedad). Aplica a la lectura (`GET /api/bookings/manage/[token]`, el `.ics` y la página `/cita`). El equipo con sesión sigue viendo citas viejas desde la barra del estudio. **No se rota** al reprogramar: los recordatorios ya enviados apuntan al mismo enlace, y rotarlo los rompería.
- **4.1 acción principal:** ya existía. La pantalla pone primero lo que toca hacer (`data-action-first`): anticipo cuando está pendiente, asistencia cuando está confirmada, reseña cuando está completada y "Reservar de nuevo" cuando está cancelada o no llegó. "Cómo llegar" ya estaba (`CitaLocationCard`).
- **4.4:** ya existía como flujo "Encuesta post-cita y reseña Google (2 horas después)" en el seed, más la tarjeta de reseña con desvío a Google.
- **4.5:** la versión del service worker se genera en el build (`NEXT_PUBLIC_SW_VERSION`: el SHA de Git en CI o un sello de tiempo). Se registra como `/sw.js?v=…`, y cada deploy instala cachés nuevos y borra los viejos. *Network-first* para `/cita/*` ya existía.
- **4.2 hecho:**
  - "Mis datos" en `/mis-citas` tiene la casilla "Avísame de mi retoque, promociones y en mi cumpleaños".
  - Cada cambio se guarda como un registro nuevo en `consents`, así queda el historial para LFPDPPP. Manda la respuesta más reciente (`lib/marketing-consent.ts`, con prueba de propiedad).
  - Las campañas de cumpleaños y reactivación ya excluyen a quien dijo que no.
  - Quien nunca respondió (clientas anteriores al consentimiento) sigue apareciendo. Cambiar eso es decisión de la Dueña.
  - "Reservar de nuevo" con servicio y especialista ya existía (`lastServiceSlug`/`lastStaffSlug`).
- **4.3 hecho:**
  - `resend-templates.contract.test.ts` revisa las 11 plantillas. Cada `{{{VARIABLE}}}` que muestra una plantilla debe estar declarada y debe enviarla la app; si falta, la clienta ve el texto de ejemplo ("Sofía", "NL-DEMO01"). Además hay un snapshot por mensaje.
  - **Bug encontrado:** el recordatorio de 24 h mandaba `CONFIRM_URL` y `RESCHEDULE_URL`, pero la plantilla no los declaraba ni los usaba. Ahora el botón principal es "Confirmar asistencia" y hay un enlace "reagenda aquí".
  - **Aplicar en producción:** `npm run resend:sync-templates`.
  - Pendiente: guía de voz y unificar el texto base de email y WhatsApp. Es trabajo de contenido con la Dueña.

### 4.1 `/cita/[token]` (ya permite reprogramar y cancelar con política)
- Estado en una línea grande y **una** acción principal según el estado:
  - Pendiente de anticipo → "Subir comprobante".
  - Confirmada → "Agregar al calendario".
  - Pasada → "Dejar reseña" o "Reservar de nuevo".
- Fuera de la ventana de política: explicar por qué y ofrecer WhatsApp con el mensaje ya escrito.
- Mapa y cómo llegar (los datos de Visítanos ya existen).
- Token: expirar N días después de la cita y rotar al reprogramar (si 1.4 confirma que no lo hace).

### 4.2 `/mis-citas`
- "Reservar de nuevo" prellena servicio y especialista.
- Recompensas (ya existe): mostrar el progreso de sellos y el saldo de paquetes en la portada, no solo en su pestaña.
- Preferencias: canal de recordatorio, cumpleaños y **baja de marketing** (de 1.2).

### 4.3 Mensajes (`notifications.ts`, 2,122 líneas)
- Catálogo único de plantillas: confirmación, recordatorios de 24 h y 2 h, comprobante recibido, anticipo aprobado o rechazado (con motivo), reprogramación, cancelación, reseña, retoque (`touch_up_days`) y reactivación.
- Un texto base para email y WhatsApp, con vista previa en `/admin/whatsapp` y `resend:preview-templates`.
- Pruebas snapshot por plantilla.
- Guía de voz de 1 página: tú, cálido, breve.

### 4.4 Reseñas
- Pedir la reseña 2 h después de `completed`: con 4–5 estrellas, enlace a Google; con 1–3, formulario privado que avisa a la Dueña (ya existe `clicked_google_review`).

### 4.5 PWA
- `sw.js` (`laikona-v2`):
  - Versión generada en el build, no escrita a mano.
  - *Network-first* para `/cita/*`.
  - Página offline con la última cita guardada.

**Criterios de aceptación**
- Evento `self_service_reschedule` medido.
- Todas las plantillas con snapshot y vista previa.
- Lighthouse PWA sin errores.

---

## Fase 5 — Admin del día a día: Resumen, Agenda, Caja, Clientas y WhatsApp

**Objetivo:** que Karla y el equipo resuelvan el día desde el celular, rápido, sin saltar entre pantallas.

**Duración:** 2 semanas.

### 5.1 Velocidad (H5)
- Primera carga en el servidor (RSC) para Resumen, Agenda, Caja y Clientas, en ese orden: lectura del repositorio con la sesión, e hidratación del caché SWR (`useAdminCache`) con esos datos.
- Diálogos, filtros y mutaciones siguen en cliente. Se quita la cascada HTML → JS → API.
- Prefetch de la siguiente pantalla probable (Resumen → Agenda de hoy).
- **Meta:** Agenda usable en menos de 1.5 s en un celular de gama media.
- **Riesgo:** romper el SWR o los guardias de cambios sin guardar. Va una página por PR, con E2E antes y después.

### 5.2 Resumen
- "Hoy" primero: próximas citas, anticipos por revisar, sin cobrar y mensajes sin leer, con deep links tipados (`admin-links.ts`).
- Una acción primaria por tarjeta.
- El checklist de lanzamiento (6.2) se muestra aquí hasta completarse.

### 5.3 Agenda
- Móvil: vista de día por especialista, deslizando entre especialistas.
- Acciones desde la fila:
  - Llegó
  - Terminada → Cobrar
  - No llegó
  - Reprogramar arrastrando (escritorio)
- "Bloquear resto del día", junto a la sugerencia existente (`resolveSuggestedBlockWindow`).

### 5.4 Caja (`caja/page.tsx` 780 + `cajaActions.ts` 816)
- Corte imprimible o PDF con quién cierra y a qué hora.
- Anticipos: comprobante y datos lado a lado; el rechazo lleva motivo y se envía a la clienta (plantilla 4.3).

### 5.5 Clientas
- Ficha con línea de tiempo única: citas, pagos (ya enlaza a Caja), mensajes, notas y fotos de diseño.
- Detectar y combinar duplicados (mismo teléfono normalizado).
- Etiquetas libres, además de los segmentos automáticos ("Con alertas", "Regresan", "Inactivas 45+").

### 5.6 WhatsApp (`useWhatsAppWorkspace`, 958 líneas)
- Filtros: sin leer, con cita hoy y anticipo pendiente.
- Respuestas rápidas con variables (`{nombre}`, `{hora}`).
- Desde el hilo: "Crear cita" y "Ver ficha" con la clienta ya ligada.

### 5.7 Transversal
- `Ctrl+K` con acciones ("Nueva cita", "Cobrar a…"), no solo navegación.
- Preferencias de Web Push por usuario y evento (el envío ya existe).
- Modo Especialista con menú reducido: Mi agenda, Mis clientas y Mi ocupación.

**Criterios de aceptación**
- Las 4 páginas sin `fetch` inicial desde el cliente (pestaña Network).
- E2E "día típico": Resumen → aprobar anticipo → llegó → cobrar → corte.
- Verificado a 375 y 1280 px.

---

## Fase 6 — Admin de configuración, crecimiento y reportes

**Objetivo:** configurar guiado y sin duplicados, y reportes que digan qué hacer.

**Duración:** 1.5 semanas.

### 6.1 Cada dato en un solo lugar

| Módulo | Es dueño de | Enlaza a |
|---|---|---|
| Servicios | Catálogo, precios, duración, extras | Mi página |
| Horarios | Turnos, bloqueos, festivos | Mi página y JSON-LD (derivados, 1.0) |
| Equipo | Personas, roles, comisiones, foto y bio | Horarios, Reportes, landing |
| Mi página | Textos, fotos, orden de secciones | Servicios, Horarios |
| Ajustes | Anticipo, políticas, PIN | Caja (anticipos, ya enlazado) |
| Fidelización | Sellos, paquetes, campañas | Clientas (segmentos) |
| Inventario | Productos y consumo | Caja (venta retail) |
| Integraciones | Google, Mercado Pago, WhatsApp, salud del sistema | — |

Anotar en `feature-map.md` y revisar que ningún ajuste se edite en dos módulos.

### 6.2 Onboarding = checklist "Listo para recibir citas"
- Estado real, no casillas manuales:
  - Servicios con precio
  - Horarios con al menos un turno
  - Anticipo configurado
  - Mi página con foto
  - WhatsApp conectado
  - Primera reserva de prueba
- Visible en Resumen hasta completarse, con un test por condición.

### 6.3 Servicios y Equipo
- Reordenar con arrastre y teclado, y duplicar servicio.
- Vista previa de cómo se ve en la landing.

### 6.4 Fidelización (`fidelizacion/page.tsx`, 1,055 líneas)
- Dividir por sección siguiendo el patrón de `components/admin/*`.
- Campañas:
  - Vista previa y número de destinatarias antes de enviar.
  - Excluir a quien no dio consentimiento de marketing (1.2).
  - Resultado: enviados, respuestas y citas generadas.

### 6.5 Reportes (`analytics/reports.ts`, 932 líneas)
- Cada KPI con comparación contra el periodo anterior y una acción sugerida. Ejemplo: "Ocupación de Tere 42% los martes → Crear campaña de martes".
- Embudo ampliado (3.1) y velocidad del sitio (2.6).
- Exportación protegida con el PIN (ya existe) y con límite (1.4).

### 6.6 Inventario
- Stock bajo en Resumen.
- Consumo por servicio opcional, para mostrar el costo real en Reportes.

**Criterios de aceptación**
- Checklist con datos reales y tests.
- Tabla de responsabilidades en `feature-map.md`.
- Comparación y acción en cada KPI.

---

## Fase 7 — Profesionalidad, sistema de diseño, accesibilidad y mantenibilidad

**Objetivo:** todo se ve de un mismo estudio, el código se cambia sin miedo y la calidad no retrocede.

**Duración:** 2 semanas, intercalada con las fases 2, 5 y 6.

### Avance de las fases 5–7 — 2 dic 2026

- **7.4 hecho:** regla `file-size` en `check-guardrails.mjs`. Ningún archivo nuevo de `src/app/**` o `src/components/**` puede pasar de 800 líneas. Los cuatro que ya pasaban quedan congelados en su tamaño actual y no pueden crecer: `fidelizacion/page.tsx` 1,056, `BookingWidget.tsx` 862, `ClientProfileDialog.tsx` 846 y `cajaActions.ts` 817. Es un error, no un aviso, porque `verify` exige 0 advertencias.
- **Ya existía (verificado en el código):**
  - 5.4: rechazo de anticipo con motivo (`DepositProofReviewDialog`).
  - 6.2: checklist de arranque con estado real en Resumen (`overview-loader.ts`).
  - 6.5: exportación con límite (de la Fase 1).
- **7.2 hecho:**
  - axe-core está en `devDependencies`. El E2E con navegador (`E2E_BROWSER=1`) revisa cada ruta pública y falla con violaciones *serious* o *critical*. `E2E_REQUIRE_AXE=1` exige que axe esté instalado.
  - Auditoría manual del 2 dic con axe 4.14 (WCAG 2.2 AA) sobre las 7 rutas públicas y las 16 del admin. Se corrigió:
    - Marquesina con `aria-label` sin rol.
    - Buscador del admin, filtros por especialista, filtros de WhatsApp y Servicios, mosaicos de Caja y botones de cuentas de prueba: el nombre accesible no incluía el texto visible.
    - Contraste del código de cita en Resumen (4.38:1) y de "Descanso" en Disponibilidad (3:1). Causa: `opacity` sobre texto secundario; ahora usa el color secundario. Lo mismo en filas pasadas, citas completadas y mosaicos atenuados.
  - Queda 1 hallazgo aceptado: `target-size` en las franjas del calendario cubiertas por citas. La acción equivalente, "Nueva cita", cumple el tamaño (excepción de WCAG 2.5.8).
- **7.4 avance:** los 40 mapeadores de filas de Supabase y sus helpers (1,045 líneas) pasaron a `supabase-mappers.ts` sin cambiar lógica. `supabase-repo.ts` bajó de 12,180 a 11,130 líneas.
  - Segundo corte: los ensambladores puros y los constructores de respaldo pasaron a `supabase-assemblers.ts`, y las consultas sueltas `fetchSupabase*` a `supabase-lookups.ts`. `supabase-repo.ts` queda en 10,329 líneas.
  - Tercer corte (bandeja de WhatsApp): los 9 métodos de la bandeja (`listWhatsAppThreads` … `getWhatsAppUnreadSummary`) pasaron tal cual a `supabase-whatsapp-inbox.ts` (`createSupabaseWhatsAppInboxMethods(getClient, clock)`), y `createSupabaseRepository` los compone. Un script comprobó que las 1,103 líneas movidas son idénticas byte a byte y que el resto del archivo solo cambió en imports. `supabase-repo.ts` baja de 10,956 a 9,842 líneas.
- **7.3 avance:** `npm run test:visual` (`e2e/visual.e2e.mjs`) captura 10 pantallas clave: inicio, servicio, Mis citas, cita y acceso al admin, en 375 y 1280 px, con la hora fija. Compara contra `e2e/__visual__/baseline/` en el propio Chromium, sin dependencias nuevas, y deja capturas y diffs en `e2e/__visual__/output/`. El flujo manual `Visual regression` de GitHub Actions instala Playwright. Con `update` genera las baselines como artefacto, para revisarlas y subirlas.
  - Con `VISUAL_MATRIX=full` (o `matrix: full` en el flujo) recorre 360, 375, 414, 768, 1024, 1280 y 1440 px, en claro y en oscuro.
- **5.1 revisado en navegador (2 dic):** el layout del admin ya arma en el servidor los datos de Resumen (`buildAdminOverviewPayload`), y Resumen, Caja y Clientas pintan con ellos sin llamar a la API de datos. Agenda pintaba con esos datos, pero luego pedía tres rangos de citas: uno de 14 días antes de saber el ancho de pantalla, otro repetido y el de la vista Día. Ahora espera a conocer la vista y hace una sola petición.
- **7.4 en `db.ts`:** el almacén demo (archivo, caché, candado de escritura, `getSnapshot`) pasó a `demo-store.ts`, y la bandeja de WhatsApp demo a `db-whatsapp.ts`. `db.ts` reexporta las funciones públicas y baja de 10,350 a 8,940 líneas.
- **7.1 primer paso:** 35 radios de `admin.css` que equivalían a `--radius-container`, `--radius-element` y `--radius-inner` ahora usan esos tokens del tema `nails-admin`, sin cambio visual (10, 8 y 5 px medidos en el navegador).
- **7.1 paleta y partes:**
  - `admin.css` ya no redefine la paleta. Sus 57 tokens de color, foco y sombra (109 valores en claro y oscuro) viven en el tema `nails-admin` y se pusieron con `theme editor set`. Medí cada token resuelto en el navegador antes y después: 0 diferencias en claro y en oscuro.
  - Botones, control segmentado y tablas toman su estilo del tema (`--on segmented-control`, `segmented-control-item`, `table-header-cell`, `table-cell`). Los estilos calculados no cambiaron en ningún modo.
  - Siete variables `--ad-*` que copiaban un token (fondo, superficie, borde, borde fuerte, tinte, texto de acento) se reemplazaron por el token en el CSS y en 4 componentes de `ui/`.
  - Se queda en CSS la sombra del segmento elegido, porque cambia entre claro y oscuro y el tema acepta una sola sombra. También se quedan las fuentes del admin, que esperan la decisión de tipografía.
  - `admin.css` pasó de 5,269 a 5,174 líneas. Lo que queda es el diseño propio de cada pantalla (calendario, WhatsApp, agenda, caja, acceso), que no corresponde al tema. Bajar de 1,500 líneas requiere rehacer esas pantallas con componentes y props de Astryx, pantalla por pantalla.
- **7.1 Caja con componentes:** los mosaicos "Cobrado por forma de pago" usan `Grid` (3 columnas que se apilan en móvil) y `SelectableCard` (casilla nativa con etiqueta "Filtrar por …") en vez de un `<button>` con CSS propio. El borde suave sale del tema (`set nails-admin border … --on selectable-card --when variant:muted`). La seleccionada se marca con el anillo de acento de Astryx en lugar del fondo cereza. Se borraron las reglas `ad-caja-method*`: `admin.css` baja de 5,175 a 5,099 líneas. Revisado en el navegador en 1280 y 375 px, en claro y en oscuro, con el filtro funcionando.
- **7.3 baselines:** las 10 capturas de referencia que generó el flujo `Visual regression` en CI ya están en `e2e/__visual__/baseline/`. El flujo sigue siendo manual, porque los datos demo cambian con la fecha y en cada PR darían falsos positivos.
- **1.1 simulacro de restauración:** el flujo `Supabase Restore Drill` corre el día 1 de cada mes y a mano. Baja el respaldo más reciente de R2 y falla si tiene más de 2 días. Lo restaura en un Postgres desechable y comprueba que haya ajustes del salón y servicios. Depende de que el respaldo diario funcione, y hoy falla porque el repositorio no tiene los secretos `SUPABASE_DB_URL` y `R2_*`.
- **Pendiente:**
- **Producción al día (2 dic):** migraciones `0024` y `0025` aplicadas en Supabase de producción, las 11 plantillas de Resend sincronizadas y publicadas, y despliegue en Cloudflare (versión `aaee1200`). Inicio, reservar, Mis citas, acceso al admin, bootstrap y `sw.js` responden 200, y el horario semanal sale de los horarios del admin.
  - Refactors grandes, cada uno en su propio PR con E2E antes y después:
    - 7.1 `admin.css` hacia el tema.
    - Seguir dividiendo `supabase-repo.ts` y `db.ts` por agregado.
  - Esperan decisiones de la Dueña: tipografía del admin, textos legales, política de cancelación y fotos reales.

### 7.1 Sistema de diseño (H10)
- Mover estilos de `admin.css` al tema Astryx `nails-admin`: densidad, radios, estados y estilos por parte (`editor set … --on <part>`), revisando con `theme editor show --png`.
- **Meta:** `admin.css` < 1,500 líneas. Lo mismo para `landing.css` y `globals.css` contra los tokens del tema público.
- Guardrail de clases `ad-*` sin uso (de 1.0).

### 7.2 Accesibilidad (WCAG 2.2 AA)
- `@axe-core/playwright` en el E2E sobre todas las rutas públicas y las 16 del admin; falla con violaciones *serious* o *critical*.
- Revisión manual:
  - Foco en diálogos
  - Objetivos táctiles ≥ 24 px
  - `prefers-reduced-motion` (ya existe)
  - Contraste en oscuro
  - Nombres accesibles de iconos
  - Carrusel y marquesina pausables (la marquesina ya tiene botón)

### 7.3 Responsividad
- Matriz por página: 360, 375, 414, 768, 1024, 1280 y 1440 px, en claro y oscuro, con capturas en `docs/screenshots/`.
- Regresión visual (Playwright `toHaveScreenshot`) en 10 pantallas clave.
- Prueba en un Android de gama media real y en un iPhone con Safari, no solo emulado.

### 7.4 Código (H9)
- `supabase-repo.ts` y `db.ts` → un archivo por agregado (`bookings`, `clients`, `caja`, `whatsapp`, `public`, `reports`…), detrás del mismo `port.ts`.
- `notifications.ts` → plantillas, cascada y transporte.
- Mover sin cambiar lógica, con los 816 tests como red.
- Guardrail de tamaño: aviso desde 800 líneas en `src/app/**` y `src/components/**`.
- Contratos Zod en `src/lib/contracts/` para todas las rutas, con un test que confirme que cada `route.ts` valida su entrada.

### 7.5 Pruebas (H11)
- E2E en archivos por área, ~25 escenarios:
  - Reservas (5)
  - Cita (4)
  - Portal (3)
  - Admin, día típico (6)
  - Configuración (4)
  - Seguridad (3)
- `k6` ligero sobre `/api/availability` y `/api/slot-holds` para confirmar los límites y el presupuesto de subrequests.
- Ensayo de restauración trimestral.

### 7.6 Contenido y marca
- Guía de voz aplicada a la UI, a los errores (`errors/humanize.ts`) y a los mensajes.
- Formato consistente: `a.m./p.m.`, `$350 MXN` y acentos.
- OG con foto real.
- Una ADR por cada decisión grande: caché pública, RSC en admin, partición del repositorio y consentimiento.

**Criterios de aceptación**
- 0 violaciones *serious* o *critical* de axe.
- Regresión visual en verde.
- Ningún archivo > 2,000 líneas en `src/lib/repositories/`.
- `admin.css` < 1,500 líneas.
- E2E ≥ 25 escenarios en CI.

---

## Decisiones de la Dueña (antes o durante cada fase)

| Decisión | Fase | Por qué importa |
|---|---|---|
| ¿Se usan GA4 y Meta Pixel? Si no, se quitan y se simplifica la CSP. | 1.2 | Privacidad, rendimiento y seguridad |
| Texto final del aviso de privacidad y del aviso de cookies. | 1.2 | Legal (LFPDPPP) |
| Política de cancelación y reprogramación (horas de anticipación, qué pasa con el anticipo). | 3.5, 4.1 | Se muestra en una línea en todo el flujo |
| Tiempo prometido para revisar comprobantes ("menos de 2 h"). | 3.5 | Es una promesa a la clienta |
| Tipografía del admin: Inter/Jakarta o la de la marca. | 2.3 | Coherencia vs costo de cambio |
| Fotos reales por servicio y del equipo. | 3.2, 6.3 | Conversión y profesionalidad |
| Guía de voz (ejemplos de "sí" y "no"). | 4.3, 7.6 | Consistencia de mensajes |

---

## Calendario y dependencias

| Fase | Semanas | Depende de | En paralelo con |
|---|---|---|---|
| 1 · Lanzamiento seguro (incluye 1.0) | 1 | — | — |
| 2 · Rendimiento público | 1–1.5 | 1 (línea base en producción), 2.1 primero | 7.1, 7.4 |
| 3 · Embudo de reservas | 1.5 | 2.6 (medición) | 4 |
| 4 · Post-reserva | 1 | 1 (mensajería real) | 3 |
| 5 · Admin día a día | 2 | 7.4 ayuda | 6 |
| 6 · Admin configuración | 1.5 | 5.1 (patrón RSC) | 5 |
| 7 · Profesionalidad | 2 (intercalada) | — | 2, 5, 6 |

**Total:** 8–10 semanas con una persona; 5–6 semanas con las fases 3/4 y 5/6 en paralelo. La **Fase 1.0 se puede empezar hoy**.

## Métricas de éxito

| Métrica | Fuente | Meta |
|---|---|---|
| Conversión | `booking_confirmed / booking_started` (embudo existente) | +15% vs primera quincena |
| LCP móvil p75 | Web Vitals reales (2.6) | < 2.0 s |
| INP p75 | Web Vitals reales | < 150 ms |
| Subrequests por visita a la landing | Logs de Workers | 0 con caché caliente |
| Autogestión | Reprogramaciones y cancelaciones en `/cita` vs WhatsApp | > 60% |
| Inasistencias | `no_show / citas` | −30% |
| Cierre del día | "Terminada" → corte de caja | < 5 min |
| Errores en producción | Rastreador (1.3) | 0 sin atender > 24 h |
| Calidad | `verify` + E2E + axe + Lighthouse CI | Verde en cada commit |

## Riesgos

- **ISR en Workers (N5).** Depende del adaptador. Mitigación: la prueba de concepto 2.1 va primero; plan B con TTL.
- **RSC en admin.** Puede romper el SWR o los guardias. Mitigación: una página por PR, con E2E antes y después.
- **CSP estricta.** Puede romper terceros. Mitigación: modo report-only una semana.
- **Consentimiento.** Baja el volumen medido en GA4. Mitigación: el embudo propio (`/api/analytics/events`) no depende de cookies de terceros y sigue midiendo.
- **Partición del repositorio.** Mitigación: movimiento mecánico, sin cambiar lógica, con la suite completa.
- **Límites del plan Free.** Mitigación: la Fase 2 baja el consumo y las alertas de 1.3 avisan antes del tope.

## Fuera de alcance

- Multi-sucursal o multi-tenant.
- App nativa: la PWA cubre el caso.
- Cambiar de Supabase o Cloudflare.
- Pagos con tarjeta automáticos: Mercado Pago queda listo y se activa cuando el negocio lo pida.
- Facturación CFDI: requiere un PAC y una decisión fiscal; se evalúa aparte si la Dueña lo pide.

# Auditoría integral de `/admin` — foco en `/admin/citas`

- **Fecha:** 2026-11-27
- **Base:** commit `57eb4c3` (main)
- **Método:** lectura de código (15 páginas, ~45 000 líneas en `src/components/admin/**`, 24 rutas `/api/admin/**`), mapa de enlaces entre módulos y revisión en Chromium (1280×800 y 390×844) con la base demo.
- **Alcance:** qué mejorar en Agenda y en cada módulo, qué redundancias eliminar y cómo conectar los módulos para que funcionen como un solo sistema.

---

## 1. Resumen ejecutivo (lo más importante)

1. **El mismo dato significa cosas distintas según la pantalla.** "Por cobrar" vale **$910** en Resumen (solo citas terminadas sin cobro) y **$2,310** en Caja (citas + anticipos). "Anticipos · 7 comprobantes por revisar" cuenta citas que **aún no tienen comprobante**. El selector del Resumen dice **"Esta semana"** pero calcula **últimos 7 días** (`src/app/admin/page.tsx:39`). Hay **3 motores de métricas** independientes: `dashboardMetrics.ts`, `cajaMetrics.ts` y `/api/admin/reports`.
2. **Un anticipo aprobado no cuenta como pagado.** En la cita NL-1042 el detalle muestra "Anticipo SPEI verificado · Comprobante subido · Anticipo $200" y al mismo tiempo "**Falta cobrar $460**" (el total completo); Caja muestra "Pagado $0". Hay que confirmar si es un problema de la semilla demo o del flujo `approveDeposit → cash_entries`, pero hoy la UI se contradice.
3. **Cuatro lugares para bloquear tiempo con cuatro formularios distintos:** `BlockDayDialog` y `BlockTimeDialog` (Agenda), y `DateOverrideFormCard` y `RecurringBlocksSection` (Horarios).
4. **Tres visores de comprobante de anticipo:** `BookingProofModal` (Agenda), `DepositProofPreviewDialog` (Resumen) y el modal de `CajaDepositsTab` (Caja). Solo el de Caja tiene visor vertical y botones de WhatsApp/llamada.
5. **Tres "agendas":** la tabla "Agenda del día" del Resumen, la vista Lista y la vista Horario de Agenda. Cada una tiene sus propias filas, botones y estados.
6. **La configuración de un mismo tema está repartida:** fidelización entre *Mi página* (config), *Clientas* (sellos y asignación de paquetes), *Caja* (catálogo de paquetes) y el cobro (canje). WhatsApp entre *WhatsApp › Conexión*, *Conexiones › WhatsApp* y *Conexiones › Ajustes técnicos* (simulador, SMS). Anticipo/CLABE entre *Mi página* y *Conexiones*. El % de comisión entre *Equipo* y *Caja*.
7. **Módulos aislados:** Servicios, Horarios, Equipo, Inventario y Mi página no enlazan a ningún otro módulo. Equipo no lleva a la agenda, los horarios ni las comisiones de cada profesional.
8. **Agenda pierde el contexto:** pestaña, vista, rango, día y profesional no viven en la URL (se leen una vez y se hace `router.replace('/admin/citas')`). No se pueden compartir ni recuperar con "Atrás".
9. **Rendimiento:** `/api/admin/reports` usa `getRepository().getSnapshot()` (`src/app/api/admin/reports/route.ts:30`), lo que contradice ADR-0001 (consultas puntuales por presupuesto de subrequests en Workers).
10. **Enlace roto:** *Clientas › Sellos y paquetes* enlaza a `/admin/caja?tab=promos` (`ClientLoyaltyTab.tsx:267`), pero Caja solo entiende `cupones|coupons|paquetes|packages` y abre *Resumen*.

---

## 2. `/admin/citas` (Agenda) — hallazgos y mejoras

### 2.1 Errores y deuda (P0)

| # | Hallazgo | Evidencia | Mejora |
|---|---|---|---|
| C1 | Anticipo aprobado no reduce "Falta cobrar" | Detalle de NL-1042 y Caja `Pagado $0` | Una sola función de saldo `computeBookingBalance(booking, splits, cashEntries)` en `src/lib/` usada por Agenda, Caja, Resumen y Clientas; revisar que aprobar un anticipo registre el asiento `deposit` y que ese asiento cuente como pagado. Test de propiedad: `pagado + saldo = total`. |
| C2 | Citas pasadas siguen "Confirmada" sin aviso en Agenda | NL-1042 10:00–12:15 vista a las 2:59 p.m. | Estado derivado "Pasada sin cerrar" (el mismo que usa Caja) visible en la tarjeta, el popover y la lista, con acciones de 1 toque: *Cobrar*, *Terminada*, *No llegó*. |
| C3 | Retoque duplicado y con días fijos | `useCitasWorkspace.ts:288` (`handleScheduleRetouch`, 21 días fijos) no se usa; la página reimplementa con `touchUpDays` (`page.tsx:444`) | Borrar el del workspace; un solo helper `buildRetouchPrefill(booking, settings)` en `src/lib/booking/recurrence.ts`. |
| C4 | Al bloquear desde un hueco se ignora el horario del salón | `page.tsx:486` limita a 8:00–21:00 en duro | Usar el horario real de la profesional o del día (`schedules`/`dateOverrides`) para el inicio y fin sugeridos. |
| C5 | Parpadeo Horario → Lista en móvil | `useIsNarrowScreen` resuelve después de hidratar; en 390 px se ve "Horario" y luego "Lista" | Decidir la vista por defecto con CSS/`matchMedia` en el primer render o recordarla en la URL/`localStorage`; nunca renderizar la grilla en móvil para luego cambiarla. |

### 2.2 UX y simplificación (P1)

- **Demasiado "chrome" antes del contenido.** En 390 px la primera cita empieza a más de la mitad de la pantalla (título, 2 botones, tira de KPIs, pestañas, buscador, selector de vista, rango y profesional). En escritorio la grilla empieza al ~45 % de la altura.
  - Unificar en **una barra**: `[‹ Hoy ›] [Día|Semana|Lista] [Profesional ▾] [🔍]`, y mover *Buscar hora libre* y *Bloquear* a un menú "+" junto a *Nueva cita*.
  - Convertir las pestañas *Próximas / Por confirmar / Pasadas / Canceladas / Lista de espera* en **filtros de estado** (chips) que funcionen en Lista y en Horario. Hoy *Pasadas* y *Canceladas* fuerzan Lista y *Lista de espera* reemplaza toda la vista.
  - La tira de KPIs (7 citas hoy · 7 por confirmar · 2 falta cobrar) ya existe en el Resumen; en Agenda dejar solo chips accionables ("7 por confirmar" filtra; "2 falta cobrar" filtra en la misma agenda, sin salir a Caja).
- **Filtros de profesional duplicados:** la barra lateral (*Profesionales: Karla 2 hoy…*) y las píldoras de la grilla. Que la barra lateral solo enlace con `?staff=` y que la grilla sea la fuente de verdad, sincronizada con la URL.
- **Estado en la URL:** `?view=day|week|list&date=YYYY-MM-DD&staff=<id>&status=<filtro>&q=` leído y **escrito** (con `router.replace` superficial), para que "Atrás", recargar y compartir funcionen. Hoy `collect`/`new`/`q` se consumen una vez y se borran.
- **Popover de la cita como centro de conexiones:** agregar ficha técnica (forma, largo, alertas de Clientas), sellos y paquete activo, historial de inasistencias, último servicio y nota de la clienta; *Abrir chat* ya existe. Botones primarios según estado (por confirmar → *Confirmar anticipo*; pasada → *Cobrar*; terminada → *Agendar retoque*).
- **Nueva cita:** el selector de horario de `NewBookingDialog` y *Buscar hora libre* (`QuickSlotFinderDialog`) calculan huecos por separado; usar un solo motor (`useNewBookingSlots`) y que el buscador abra la nueva cita ya prellenada.
- **Lista de espera:** sacarla de la Agenda como pestaña y mostrarla como panel lateral/chip "1 en espera para hoy". Cuando se libera un hueco (cancelación/reagenda) ofrecer "Avisar a la lista de espera".
- **Cobro (`CheckoutDrawerDialog`):** tras cobrar, sugerir el retoque y enviar el recibo por WhatsApp en el mismo paso; mostrar el sello sumado.

### 2.3 Rendimiento y arquitectura (P2)

- `VisualScheduleGrid.tsx` tiene **1128 líneas**: separar geometría (ya en `scheduleGridGeometry.ts`), columnas, tarjeta de evento y arrastre/redimensionado.
- `page.tsx` + `CitasDialogsHost` pasan ~40 props; mover acciones a un `CitasActionsContext` o a un reducer tipado.
- La Agenda descarga **todas** las reservas en el overview; paginar por rango de fechas (`/api/admin/bookings?from&to&staff`) para salones con historial grande.

---

## 3. Los demás módulos

### Resumen (`/admin`)
- **Coherencia de periodos:** el selector dice "Esta semana" y calcula 7 días móviles (`page.tsx:39`, `dashboardMetrics.ts:224`). Si hoy no hay movimientos, el cálculo usa en silencio todo el histórico (`dashboardMetrics.ts:195-197`).
- **KPIs con nombres ambiguos:** "Por cobrar" ≠ Caja; "Anticipos · Comprobantes por revisar" incluye citas sin comprobante. Separar "Sin comprobante" de "Por revisar".
- **Duplica Agenda y Caja:** "Agenda del día" (tabla propia), "Pendientes de hoy" (confirma anticipos con su propio visor) y "Caja y cobros". Mantener el Resumen como **tablero de decisiones**: 4 KPIs con la misma definición que su módulo de origen y una lista "Qué hacer ahora" (por confirmar, por cobrar, sin respuesta, stock bajo, WhatsApp fallido) donde cada fila abre el módulo correcto con el filtro ya aplicado.

### Caja (`/admin/caja`)
- Recién rediseñada (ADR-0007). Pendiente: que "Pasada sin cerrar" y el saldo usen el helper único (C1); que cada fila de movimiento enlace a su cita (`?q=<código>`) y a la ficha de la clienta; aceptar `?tab=promos` como alias.
- Las pestañas *Anticipos* y *Pendientes de hoy* del Resumen son la misma cola: una sola cola de revisión.

### Clientas (`/admin/clientas`)
- **Enlace roto** a `/admin/caja?tab=promos` (`ClientLoyaltyTab.tsx:267`).
- La asignación de paquetes vive aquí, pero el catálogo está en Caja › Promos y la configuración de sellos en *Mi página*. Proponer **"Fidelización"** como sección única (sellos, paquetes, cupones/tarjetas, campañas) o, como mínimo, enlaces bidireccionales con el filtro ya aplicado.
- La ficha técnica de uñas debería aparecer en el popover de la cita y en el cobro.

### WhatsApp (`/admin/whatsapp`)
- La configuración está repartida en *WhatsApp › Conexión*, *Conexiones › WhatsApp* (`WhatsAppSection`) y *Conexiones › Ajustes técnicos* (simulador, SMS, enlaces de soporte). Dejar todo en *WhatsApp › Conexión*; en *Conexiones* solo una tarjeta de estado con enlace.
- Desde un hilo con `bookingId` mostrar la cita y acciones (confirmar, reagendar, cobrar).

### Reportes (`/admin/reportes`)
- `getSnapshot()` en `/api/admin/reports` (ADR-0001).
- Ingresos y comisiones calculados de forma distinta a Caja; usar el mismo motor de métricas.
- Solo enlaza a Agenda y Horarios: agregar drill-down a Caja (ingresos por método), Clientas (retención) y Servicios (rentabilidad → editar servicio).

### Servicios (`/admin/servicios`)
- Sin enlaces salientes. Agregar: "Ver citas de este servicio" (`/admin/citas?q=`), rentabilidad desde Reportes, insumos de Inventario que consume, paquetes que lo incluyen.

### Horarios (`/admin/disponibilidad`)
- Es el **dueño natural** de bloqueos, vacaciones y descansos: los diálogos de Agenda deberían reutilizar sus mismos formularios y contratos (`DateOverrideFormCard`, `RecurringBlocksSection`) en modo modal, con un único `BlockTimeForm`.
- El "Revisor visual" debería abrirse desde Agenda cuando una clienta "no ve horarios".

### Equipo (`/admin/equipo`)
- El % de comisión se edita aquí y en Caja: un solo formulario y que Caja lo muestre como lectura con enlace (o el mismo componente).
- Por profesional, accesos a su agenda (`/admin/citas?staff=`), sus horarios (`/admin/disponibilidad?staff=`) y sus comisiones (`/admin/caja?tab=comisiones&staff=`).

### Inventario (`/admin/inventario`)
- **"Vender" de 1 toque** (`inventario/page.tsx:272-284`) registra una venta retail sin forma de pago, sin profesional y sin confirmación: duplica (en peor) la venta de Caja. Cambiarlo para que abra el modal *Registrar movimiento* de Caja con el producto preseleccionado.
- Sin margen visible (costo vs. venta) y sin vínculo con los servicios que consumen insumos.

### Mi página, Conexiones y Guía inicial
- *Mi página* mezcla marca/landing con operación: anticipo y CLABE, política de inasistencia, PIN de dueña, sellos. Mover lo operativo a "Ajustes del salón" (cobro y anticipos, políticas, seguridad) y dejar *Mi página* solo para lo que ve la clienta.
- *Conexiones* repite la CLABE (`PaymentsAnalyticsSection`) y la configuración de WhatsApp.
- *Guía inicial*: cada paso debería llevar a la pantalla exacta con el campo resaltado (`?focus=`).

---

## 4. Redundancias a consolidar (con propuesta de dueño único)

| Tema | Hoy vive en | Dueño propuesto | Los demás… |
|---|---|---|---|
| Saldo / "por cobrar" / pagado | Agenda, Caja, Resumen, Clientas (cálculos propios) | `src/lib/booking/balance.ts` (nuevo, puro) | Importan el helper; mismas etiquetas. |
| Métricas de ingresos y periodos | `dashboardMetrics.ts`, `cajaMetrics.ts`, `/api/admin/reports` | `src/lib/metrics/` (puro) con un único `Period` (`today|7d|month|last_month|custom|all`) y etiquetas comunes | Resumen, Caja y Reportes consumen lo mismo. |
| Visor y revisión de comprobantes | 3 modales | `ui/DepositProofReview` (el de Caja como base) | Agenda, Resumen y Caja lo reutilizan. |
| Bloqueos y cierres | 4 formularios | `disponibilidad/BlockTimeForm` + contrato único | Agenda lo abre en modal. |
| Agenda del día | Resumen, Agenda Lista, Agenda Horario | Agenda | El Resumen muestra solo "próximas 3" + enlace. |
| % de comisión | Equipo y Caja | Equipo (o componente compartido) | Caja reutiliza. |
| Fidelización | Mi página, Clientas, Caja, Cobro | Sección "Fidelización" | Enlaces con filtro. |
| WhatsApp (ajustes) | WhatsApp, Conexiones (×2) | WhatsApp › Conexión | Conexiones solo estado. |
| Anticipo / CLABE | Mi página, Conexiones | "Ajustes del salón › Cobro" | Lectura con enlace. |
| Venta de producto | Inventario (1 toque), Caja | Caja (`CashMovementDialog`) | Inventario lo abre prellenado. |
| Retoque | `useCitasWorkspace` (muerto), `page.tsx`, Cobro | `recurrence.ts` | Un solo helper. |

---

## 5. Cómo conectar los módulos

### 5.1 Contrato de enlaces profundos (deep links)

Definir en `src/lib/admin-links.ts` (puro) **constructores tipados** y **parsers** por módulo, en lugar de strings sueltos (hoy hay ~70 `href` armados a mano y al menos uno roto):

- `agendaHref({ view, date, staff, status, q, new, collect, prefill })`
- `cajaHref({ tab: 'resumen'|'anticipos'|'comisiones'|'promos', sub, period, staff })`
- `clientasHref({ tab, q, clientId })`, `whatsappHref({ tab, phone, bookingId, filter })`, `horariosHref({ staff, tab, date })`, `serviciosHref({ id })`, `inventarioHref({ filter, itemId })`.

Con pruebas que verifiquen que cada builder produce algo que su parser entiende (ida y vuelta), y una regla de guardrail que prohíba literales `"/admin/…?"` fuera de `admin-links.ts`.

### 5.2 Recorridos que deben fluir sin "buscar de nuevo"

1. **Reserva → confirmación:** WhatsApp/Resumen "por confirmar" → mismo visor de comprobante → *Confirmar* → la cita se actualiza en Agenda y Caja (anticipo pagado).
2. **Día de la cita:** Agenda → popover con ficha técnica, sellos y notas → *Cobrar* → cobro con sello y retoque sugerido → recibo por WhatsApp.
3. **Cierre del día:** Resumen "Qué hacer ahora" → Agenda filtrada en "Pasadas sin cerrar" → cobrar o marcar → Caja › Corte.
4. **Retención:** Clientas › Traerlas de vuelta → *Agendar* (Agenda prellenada) o *Abrir chat* (WhatsApp con plantilla).
5. **Equipo:** Equipo › Karla → su agenda, sus horarios, sus comisiones y su pago.
6. **Catálogo:** Servicios → citas de ese servicio, rentabilidad, insumos y paquetes.
7. **Inventario:** stock bajo → *Compré* / *Vender* (abre Caja) → margen visible.

### 5.3 Datos compartidos en un solo lugar

- `AdminOverviewPayload` es el "bus" de datos de casi todo el panel. Formalizar su contrato (Zod) y exponer selectores puros memoizados (`selectUncollected`, `selectPendingDeposits`, `selectTodayAgenda`) para que ningún módulo recalcule a su manera.

---

## 6. Plan por fases

| Fase | Contenido | Resultado verificable |
|---|---|---|
| **0 · Corrección** | C1 saldo/anticipo, C2 pasada sin cerrar, enlace roto `?tab=promos`, etiquetas de periodo y KPIs, fallback silencioso del Resumen, retoque duplicado, clamp 8–21 | Mismo "Por cobrar" en Resumen, Agenda y Caja; tests de propiedad del saldo |
| **1 · Fuentes únicas** | `balance.ts`, `src/lib/metrics/`, `admin-links.ts` + guardrail, visor de comprobante único, `BlockTimeForm` único | 0 literales `/admin/…?` fuera del módulo de enlaces; 1 solo visor; 1 solo formulario de bloqueo |
| **2 · Agenda** | Barra única, filtros de estado en ambas vistas, estado en URL, popover conectado, móvil sin parpadeo, lista de espera como panel | En 390 px la primera cita visible sin scroll; "Atrás" restaura la vista |
| **3 · Conexiones** | Enlaces salientes en Servicios, Horarios, Equipo e Inventario; drill-down en Reportes; "Qué hacer ahora" en Resumen | Cada módulo enlaza al menos a 2 relacionados con filtro aplicado |
| **4 · Reorganización** | Fidelización, Ajustes del salón (cobro, políticas, seguridad), WhatsApp concentrado, Inventario vende vía Caja | ADR nuevo + feature-map actualizado |
| **5 · Rendimiento** | Reportes sin `getSnapshot()`, reservas por rango, dividir `VisualScheduleGrid` | Presupuesto de subrequests respetado; e2e verde |

---

## 7. Prompt para Gemini

Ver el bloque de abajo; está pensado para pegarse tal cual.

````text
Eres el ingeniero principal de este repositorio (Next.js en Cloudflare Workers + Supabase, UI con Astryx). Tu tarea es ejecutar una mejora integral del panel `/admin`, con prioridad en `/admin/citas`, a partir de una auditoría ya hecha.

## 0. Lectura obligatoria antes de tocar código
1. `AGENTS.md` (reglas no negociables del repo).
2. `docs/plan/admin-auditoria-integral.md` (la auditoría completa: hallazgos con archivo y línea, tabla de redundancias, recorridos entre módulos y plan por fases). Es tu fuente de verdad; si algo del código ya no coincide, verifícalo y anótalo.
3. `docs/feature-map.md` y todos los ADR en `docs/adr/` (en especial 0001 presupuesto de subrequests, 0002 sistema de diseño y guardrails, 0005 y 0007 caja).
4. `src/app/admin/**`, `src/components/admin/**`, `src/components/ui/**`, `src/lib/**` relevantes y `src/app/api/admin/**`.

## 1. Verifica la auditoría en navegador real
Levanta la app en local (modo demo, `npm run dev` en el puerto 1717; cuentas demo en `docs/feature-map.md`) y abre en Chromium, en 1280×800 y 390×844, en claro y oscuro (`localStorage['laikona.themeMode']='dark'`): `/admin`, `/admin/citas` (Horario, Lista, popover de cita, Nueva cita, Buscar hora libre, Bloquear día, bloqueo desde hueco, Cobrar, Lista de espera), `/admin/caja`, `/admin/clientas`, `/admin/whatsapp`, `/admin/reportes`, `/admin/servicios`, `/admin/disponibilidad`, `/admin/equipo`, `/admin/inventario`, `/admin/marca`, `/admin/integraciones`. Confirma (o refuta, con evidencia) cada hallazgo del documento antes de cambiarlo. En particular reproduce:
- "Por cobrar" distinto entre Resumen ($910) y Caja ($2,310) con la misma base.
- NL-1042: anticipo verificado pero "Falta cobrar $460" y "Pagado $0".
- Selector "Esta semana" que calcula 7 días móviles.
- Enlace `/admin/caja?tab=promos` que abre Resumen.
- Parpadeo Horario→Lista en móvil.

## 2. Ejecuta por fases, en este orden, verificando al final de cada una
Sigue la sección "6. Plan por fases" del documento:
- **Fase 0 · Corrección:** saldo y anticipo coherentes (`src/lib/booking/balance.ts`, puro, con tests fast-check `pagado + saldo = total` y saldo ≥ 0); estado "Pasada sin cerrar" visible y accionable en Agenda; alias `?tab=promos` en Caja; etiquetas y definiciones únicas de KPIs ("Por cobrar", "Sin comprobante" vs "Por revisar", periodos); quitar el fallback silencioso a histórico del Resumen; borrar `handleScheduleRetouch` muerto y unificar el retoque en `recurrence.ts`; usar el horario real en el bloqueo desde hueco.
- **Fase 1 · Fuentes únicas:** `src/lib/metrics/` (periodo único `today|7d|month|last_month|custom|all` + etiquetas) usado por Resumen, Caja y Reportes; `src/lib/admin-links.ts` con builders y parsers tipados por módulo y test de ida y vuelta, más una regla nueva en `scripts/check-guardrails.mjs` (con su test en `check-guardrails.test.mjs`) que prohíba literales `"/admin/<módulo>?…"` fuera de ese archivo; un solo visor de comprobante en `src/components/ui/` (parte del de `CajaDepositsTab`); un solo `BlockTimeForm` reutilizado por Agenda y Horarios.
- **Fase 2 · Agenda:** una sola barra (navegación de día, Día/Semana/Lista, profesional, búsqueda), estados como filtros que funcionan en Lista y Horario, estado completo en la URL (lectura y escritura), popover conectado (ficha técnica, sellos/paquete, inasistencias, nota) con acciones primarias según estado, vista por defecto en móvil sin parpadeo, lista de espera como panel/chip con "Avisar a la lista de espera" al liberar un hueco, y que *Buscar hora libre* y *Nueva cita* usen el mismo motor de huecos. Objetivo medible: en 390×844 la primera cita es visible sin hacer scroll.
- **Fase 3 · Conexiones:** enlaces salientes con filtro aplicado (vía `admin-links.ts`) desde Servicios, Horarios, Equipo, Inventario y Reportes; en el Resumen, una lista "Qué hacer ahora" cuyas filas abren el módulo correcto ya filtrado; Inventario › Vender abre el modal de Caja con el producto preseleccionado (nunca venta de 1 toque sin forma de pago).
- **Fase 4 · Reorganización:** propone primero (en un ADR nuevo, `docs/adr/0008-…`) la reubicación de Fidelización, Ajustes del salón (cobro/anticipo, políticas, seguridad) y configuración de WhatsApp; impleméntala sin romper enlaces existentes (redirecciones o alias de parámetros).
- **Fase 5 · Rendimiento:** quitar `getSnapshot()` de `/api/admin/reports` con consultas puntuales en ambos repos (`db.ts` y `supabase-repo.ts`) y tests de conteo de requests como los existentes; cargar reservas de Agenda por rango; dividir `VisualScheduleGrid.tsx` (1128 líneas) sin cambiar su comportamiento.

Si una fase revela que algo del documento era incorrecto o ya estaba resuelto, no lo fuerces: documenta el motivo y sigue.

## 3. Reglas no negociables (de AGENTS.md)
- Astryx obligatorio: sin `<div>`/`<span>` crudos ni `#hex`/`px` inline en `src/app/**` y `src/components/**`; tokens y clases en `src/app/admin/admin.css`. Todo `:hover` nuevo dentro de `@media (hover: hover)`. Sin animaciones de entrada en `/admin`.
- Cero comentarios en `src/**` (salvo `// INVARIANT:` justificado); sin `useEffect`/`setTimeout` en `src/app/**` y `src/components/**` (efectos solo en `src/lib/hooks/`); sin `any`, `as any`, `as unknown as`, `@ts-ignore`, `@ts-expect-error`.
- Dominio puro sin React/Next/Supabase/repos (`src/lib/booking/**`, `src/lib/metrics/**`, `src/lib/admin-links.ts`).
- Formularios en modal con `FormDialog` + `submitFooter` (pie fijo).
- Integridad contable de ADR-0005: los asientos con `bookingId !== null` son inmutables. RBAC `owner`/`admin`/`specialist` intacto (la especialista solo ve lo suyo). `AbortSignal.timeout` en toda petición de cliente. Sin migraciones SQL; si alguna es inevitable, detente y propónla en un ADR antes de escribirla.
- Errores repetidos se corrigen en el sistema (tipos → regla de guardrail → property test), no con prosa.

## 4. Verificación obligatoria (al final de cada fase y al terminar)
1. `npm run verify` con **0 errores y 0 warnings** (typecheck, guardrails, deadcode, test, build, doctor).
2. `npm run test:e2e` con el servidor local en marcha.
3. `npm run cf:build`.
4. Revisión en Chromium de las pantallas tocadas en 1280×800 y 390×844, claro y oscuro: 0 errores de consola y red, 0 px de desborde horizontal, objetivos táctiles ≥ 44 px, y cifras idénticas del mismo KPI entre módulos.
5. Actualiza `docs/feature-map.md` y crea/actualiza ADRs (índice en `docs/adr/README.md`).

## 5. Entrega
Al terminar entrega un resumen con: hallazgos confirmados y refutados, qué cambiaste por fase (archivos clave), redundancias eliminadas (antes → después), enlaces nuevos entre módulos, resultados exactos de `verify`, `test:e2e` y `cf:build`, y lo que quedó pendiente con su motivo. No hagas push ni merge; deja commits por fase con mensajes descriptivos.
````

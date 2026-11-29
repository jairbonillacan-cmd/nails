# Revisión del flujo de reservar (`/reservar`, `/reservar/[slug]`)

- **Fecha:** 2026-11-27
- **Alcance:** `BookingWidget`, `src/components/booking/**`, hooks `useBooking*`, `POST /api/slot-holds`, `POST /api/bookings`, páginas `src/app/reservar/**`.
- **Método:** lectura de código + recorrido real en Chromium (1280×800 y 375×812) sobre el demo local: Servicio → Fecha y hora → Profesional → Tus datos → Anticipo → `/cita/[token]`.
- **Datos de prueba creados:** una cita demo "Prueba Flujo" (Rubber, sáb 28 nov 10:00, Paty) en el JSON local. El apartado extra de prueba se liberó (`DELETE /api/slot-holds`).

## Resumen

El flujo funciona de punta a punta y está bien protegido (idempotencia, 409 con sugerencias, consentimiento, límite de citas activas, borrador en `sessionStorage`). Los problemas importantes son tres:

1. **El apartado de horario puede fallar en silencio:** solo un 409 se trata como error. Un 429, 400 o 500, o una respuesta que no es JSON, se toman como "apartado OK sin hold", así que la clienta avanza sin lugar garantizado y el error le llega hasta el último paso.
2. **Hay pasos y clics de más:** el paso Profesional aparece aunque solo una profesional esté libre, elegir horario pide además "Continuar", y en celular los horarios quedan debajo de la barra fija.
3. **La página carga la base completa:** `getSnapshot()` trae clientas y citas de todo el historial en la página pública con más tráfico, y en `/reservar/[slug]` lo hace dos veces.

---

## A. Correcciones (bugs)

| # | Hallazgo | Evidencia | Corrección propuesta |
|---|---|---|---|
| A1 | `requestSlotHold` solo trata `409` como error. `429 RATE_LIMITED`, `400` de `PolicyError` (servicio inactivo, fuera de ventana) y `500` devuelven `{ ok: true, holdId: null }`. Si `res.json()` lanza, `holdSlot` también lo atrapa y devuelve `ok: true`. La clienta avanza sin contador ni lugar apartado y el problema aparece al dar "Apartar mi cita". | `src/components/booking/bookingApi.ts:72-104`, `src/lib/hooks/useBookingFlowActions.ts:139-150` | Devolver una unión discriminada: `held`, `conflict`, `rate_limited`, `policy`, `unavailable` (red/500). Solo `held` avanza. En `unavailable` se puede seguir sin hold **solo** si `enableSlotHold` está apagado; si no, se muestra un banner con "Reintentar". Agregar un test por cada código de estado. |
| A2 | `?slot=` nunca se usa para preseleccionar. El enlace de **lista de espera** (`/reservar/<servicio>?date=…&slot=…&offer=…`, `db.ts:999`) deja a la clienta en el Paso 1 con 30 min de prioridad; tiene que volver a buscar el horario liberado. Lo mismo pasa al recargar en el paso 3 o 4: se pierde el horario y el hold anterior sigue bloqueando ese lugar hasta que expira. | `BookingWidget.tsx:209` (solo se reescribe en la URL), `BookingWidget.tsx:293`; probado en navegador: al recargar con `slot=` vuelve a "Paso 1 de 5" | Al montar, si llega `slot`, buscarlo en `availabilityDays` y llamar `handleSelectSlot` (auto-apartado) para saltar a Profesional/Tus datos. Si ya no existe, mostrar el banner de conflicto con sugerencias. Pendiente de verificar: que el horario ofrecido no salga oculto de `/api/availability` para la dueña del `offer` (hoy `availability` no recibe el token). |
| A3 | El paso **no está en la URL** (`replaceState`, sin entradas de historial): el botón Atrás del celular saca a la clienta de `/reservar` aunque esté en el Paso 4. | `src/lib/hooks/useBookingUrlSync.ts:67` | Agregar `?paso=` con `pushState` al avanzar y escuchar `popstate` para `GO_TO_STEP` (en un hook de `src/lib/hooks/`). Atrás debe ir al paso anterior, no al landing. |
| A4 | En el paso Anticipo viene preseleccionado "Sí, subo captura" (`web_upload`), pero sin archivo la cita se envía con `proofDeliveryMethod: 'none'`. El pie dice "Subes tu comprobante desde tu link": la opción marcada y el resultado se contradicen. | `useBookingSelectionState.ts:109`, `useBookingFlowActions.ts:350-355`, `bookingViewHelpers.ts:205-208` | Preseleccionar "La hago después" (o no marcar nada) y mostrar el `FileInput` solo al elegir subir. |
| A5 | Ya confirmada, la pista dice "Guardando tu reserva…" junto a "Abriendo tu cita…" porque `isSubmittingBooking` incluye `confirmed`. | `bookingViewHelpers.ts:203` | Usar `flow.phase === 'submitting'` para la pista. |
| A6 | El paso Profesional dice "**Horario reservado**" cuando solo está apartado por 5 min. | `StaffStep.tsx` (texto visto en navegador) | "Horario apartado · 4:51". |
| A7 | Los mensajes de error del aviso de privacidad y el checkbox quedan al borde inferior, tapados por la barra de acciones: el foco llega al checkbox (`top: 798px` en un viewport de 800). | Probado en navegador a 1280×800 | `scrollIntoView({ block: 'center' })` antes de enfocar, o mover el consentimiento arriba del bloque de comprobante. |
| A8 | Hay valores fijos que deberían venir de la configuración: el `|| 20000` del anticipo (`BookingWidget.tsx:402`, `api/bookings/route.ts:114`) y "Tienes 30 minutos" escrito a mano (`BookingWidget.tsx:448`), aunque ya existe `WAITLIST_OFFER_TTL_MINUTES`. | Citados | Usar `selection.depositAmountCents` sin respaldo fijo y la constante del dominio (o su DTO). |
| A9 | Las fotos (inspiración y comprobante) se suben a R2 **antes** de la verificación de idempotencia y de choque de horario. Un reintento o un 409 deja objetos huérfanos (`registerMediaAsset` con `bookingId: null`). | `api/bookings/route.ts:61-65` | Validar el hold y la idempotencia primero, o subir después de crear la cita y enlazar `bookingId`. Si no, que el cron de retención limpie los huérfanos. |

## B. Simplificación del flujo (UX)

1. **Saltar el paso Profesional cuando no hay elección.** Hoy `skipsStaffStep` solo considera `eligibleStaff.length <= 1` o una profesional fija (`useBookingSelectionState.ts:160`), y `handleNext` siempre va a `staff` (`BookingWidget.tsx:378`). En el recorrido, con **1 profesional libre**, el paso mostró a Paty libre y a Karla y Tere "Ocupada a esa hora". Si `slot.availableStaffIds.length === 1`, conviene ir directo a Tus datos y mostrar "Te atiende Paty" en el resumen. `backTarget` también debe saltarlo (`bookingViewHelpers.ts:157-166`).
2. **Elegir horario = avanzar.** Hoy el horario se aparta y se queda en el mismo paso (`nextStep: 'schedule'`, `useBookingFlowActions.ts:189`), así que hace falta otro clic en "Continuar". Al lograr el hold se puede avanzar solo; "Cambiar horario" sigue disponible en el resumen.
3. **Horarios visibles en celular.** A 375 px el calendario mensual muestra 27 días pasados deshabilitados y el primer horario queda en `top: 721px`, debajo de la barra fija (`812px`). Opciones: tira de 7–14 días desde hoy con "Ver mes", o colapsar las semanas pasadas. Además, quitar el selector 12h/24h en móvil.
4. **Unir "Tus datos" y "Anticipo"** cuando no hay comprobante que subir. El anticipo, la CLABE y el comprobante **ya se repiten** completos en `/cita/[token]` (`CitaDepositSection`). Propuesta: Tus datos + consentimiento + cupón en un solo paso ("Apartar mi cita") y el pago en la página de la cita. Quedan 4 pasos y el JSON del `POST /api/bookings` ya no lleva la imagen en base64 (más ligero en 4G).
5. **El apartado de 5 min es corto si el paso pide transferir y subir captura.** Con el punto 4 deja de ser problema; si no se une, conviene ampliar el hold al entrar al paso Anticipo o subir `slotHoldMinutes` por defecto.
6. **"¿Ya eres clienta?" compite con el formulario:** su botón tiene más peso visual que "Continuar", y "Es mi primera vez · Crear cuenta" confunde, porque reservar ya crea la ficha. Mejor un enlace discreto "¿Ya viniste? Llena tus datos con WhatsApp" arriba del nombre.
7. **No marcar un servicio sin que la clienta lo elija.** `/reservar` toma el primer servicio (`resolveInitialBookingSelections`, `services[0]`), lo escribe en la URL (`?servicio=rubber`) y el resumen ya muestra "Desde $350". Para una clienta nueva parece una elección hecha por ella; conviene dejarlo vacío en `/reservar` y preseleccionar solo cuando llega `servicio`/`slug`.
8. **Pila de avisos arriba del paso:** "Repetir tu última cita", "Seguimos donde te quedaste" y el aviso de lista de espera pueden aparecer juntos. Mostrar uno solo, con esta prioridad: oferta > borrador > repetir.

## C. Rendimiento y arquitectura

1. **`getSnapshot()` en páginas públicas.** `/reservar` (`src/app/reservar/page.tsx:95`) y `/reservar/[slug]` (`[slug]/page.tsx:60` y `:137`, dos veces por request) cargan la base completa. Con Supabase eso es una consulta por tabla, **incluidas `clients` y `bookings` completas**, solo para `readSignedInClientProfile`. Ya existe `getPublicBootstrap()` (settings, categorías, servicios, addons). Hay que agregar `staff` a ese bootstrap, envolverlo en `cache()` de React para compartirlo con `generateMetadata`, y hacer que `readSignedInClientProfile` consulte solo a la clienta de la sesión. Es la misma regla de ADR-0001 aplicada a páginas, y se puede blindar con un test como el de `route-states.test.ts:234`.
2. **Configuración que no hace nada:** `defaultBookingLayout` y `enabledBookingLayouts` (Mes/Semana) se editan en `/admin/marca` (`BookingAppearanceSection.tsx`) y viajan a la URL (`?layout=`), pero `ScheduleCalendarView` solo pinta el mes. Hay que elegir: implementar la vista semana (útil en móvil, ver B3) o eliminar el ajuste, el parámetro y `layoutView` (`useBookingSelectionState.ts:91`).
3. **Límite de solicitudes en memoria** (`src/lib/security/rate-limit.ts:30`, `globalThis` Map): en Workers cada isolate tiene su propio contador, así que el límite de 40/min es orientativo. Para endurecerlo: Durable Object o Rate Limiting binding de Cloudflare. Esto requiere un ADR.
4. **`sessionToken` duplicado:** el cliente lo manda en el body de `/api/slot-holds`, pero el servidor usa la cookie (`slot-holds/route.ts:42`), mientras que `/api/bookings` acepta cualquiera de los dos (`route.ts:59`). Conviene una sola fuente (la cookie httpOnly) y dejar de mandarlo en el body.

## D. Documentación desalineada (`docs/feature-map.md` §3)

- Dice "Recargar… restaura exactamente el paso y selección"; en realidad se restaura la selección, pero el paso vuelve al 1 y se pierde el horario (ver A2/A3).
- Dice `Retomamos tu avance`; la UI dice "Seguimos donde te quedaste".
- Describe `SegmentedControl` Mes/Semana y, en móvil, "tira deslizable de días + Ver mes"; nada de eso existe hoy (ver C2/B3).

## E. Plan sugerido

| Fase | Contenido | Pruebas |
|---|---|---|
| 0 · Correcciones | A1, A4, A5, A6, A7, A8 | Unit de `requestSlotHold` por status (200/400/409/429/500/no-JSON); casos de la máquina de estados; e2e: hold 429 → banner y sin avanzar |
| 1 · Navegación | A2 (auto-apartado con `slot`/`offer`), A3 (`?paso=` + popstate), B1, B2, B8 | Property test (`fast-check`): para cualquier secuencia de acciones, `step` nunca queda en `staff`/`details` sin `selectedSlot`; e2e: Atrás del navegador regresa un paso; enlace de oferta abre en Tus datos |
| 2 · Móvil y pasos | B3, B4/B5 (unir datos + confirmación; pago en `/cita`), B6, B7 | e2e a 375 px: primer horario visible sin scroll; reserva completa en 4 pasos |
| 3 · Servidor | C1 (bootstrap + `cache()` + perfil puntual), A9, C4, C2 | Test de fuente: `src/app/reservar/**` sin `getSnapshot(`; test de huérfanos de media |
| 4 · Docs | D + ADR si se toca C3 | `npm run verify`, `npm run test:e2e`, `npm run cf:build` |

Cada fase debe cerrar con `npm run verify` en 0/0 y verificación en navegador a 1280 y 375 px, según `AGENTS.md`.

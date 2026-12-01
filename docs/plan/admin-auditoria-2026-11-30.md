# Auditoría `/admin` — 30 nov 2026

Recorrido en código y navegador (1280×800, 1024×768 y 390×844; roles Dueña y Profesional; base demo de fábrica) de los 15 módulos y `Ctrl+K`. Cada hallazgo indica su estado.

## Defectos de sistema encontrados de paso

| Hallazgo | Estado |
|---|---|
| `vitest` escribía en `.nails-demo-db.json` real (pruebas dejaban anticipo en 0, citas "Clienta Con Fotos" y hacían fallar `wave1-safety` con 409 al repetirse). | Corregido: `scripts/vitest/isolate-demo-db.mjs` da una base temporal por archivo de pruebas. |
| `src/worker.test.ts` requería `.open-next/worker.js` (solo existe tras `cf:build`): CI `verify` en rojo en cada push. | Corregido con alias de Vitest a un stub. |
| `increment_whatsapp_usage` fallaba en cada llamada (`month_key` ambiguo): la cuota de WhatsApp nunca se contaba. | Corregido en migración `0022` + `supabase/db-tests/004_rpc_runtime.sql`. |

## Modales

| Hallazgo | Estado |
|---|---|
| `BookingQuickPopover` abría `ConfirmActionDialog`, `DepositProofReviewDialog` y (vía `CitasDialogsHost`) `OwnerPinDialog` encima del propio popover: hasta 3 capas. | Corregido: confirmación y PIN en línea (`InlineConfirm` + `OwnerPinField`) en el pie del mismo diálogo; la revisión de comprobante es un traspaso, no se apila. |
| `ClientProfileDialog` (borrar ficha) y `NewBookingDialog` (PIN por cambio de precio) apilaban otro modal. | Corregido: pasos en línea. |
| Tres ramas casi idénticas del bloque de comprobante y "Rechazar comprobante" duplicado (popover + revisión). | Corregido: un solo bloque; rechazar vive en la revisión. |
| `InventoryItemForm`, `AdminAccessSection` y el código de plantilla de WhatsApp tenían Guardar dentro del contenido desplazable y botón deshabilitado con aviso aparte. | Corregido: `submitFooter` fijo y validación al enviar en el propio campo. Regla nueva `admin-form-dialog-fixed-footer` lo impide a futuro. |
| Anchos mezclados `94vw`/`96vw`. | Corregido: `min(…, 94vw)` en todo `/admin`. |
| `OwnerPinDialog`: caja dentro de caja, "4 a 6 dígitos" repetido cuatro veces, `autocomplete="one-time-code"` en un PIN fijo. | Corregido. |

## Redundancias y relleno

| Hallazgo | Estado |
|---|---|
| Subtítulos de página que solo enumeran las pestañas (Ajustes, Caja, Clientas, Fidelización, Conexiones, Mi página, WhatsApp). | Eliminados. |
| Botones de encabezado que repiten el menú lateral (Fidelización → Clientas/Caja, Inventario → Caja/Servicios). | Eliminados. |
| Reportes: par de enlaces Caja/Fidelización repetido dos veces; Asistencia e Inasistencias (mismo dato al revés). | Un solo par de enlaces; una tarjeta "No llegaron". |
| Caja: "Faltan $X por cobrar" repite el KPI y el monto de cada fila; tarjeta "Comisiones del equipo → Ir a Comisiones" duplica la pestaña. | Eliminados. |
| Inventario: "Ver solo por acabarse" duplica el filtro; filas en caja dentro de caja. | Eliminados. |
| Clientas: botón primario "Agendar" en cada fila (9 primarios compitiendo). | Secundario. |
| Resumen: "Sin citas hoy" dos veces; "Expediente de diseño terminado" en la foto del resultado. | Eliminados. |
| Resumen: miniatura de comprobante rota (404) se mostraba como imagen rota. | Se oculta y queda el icono. |

## Usabilidad e integración

| Hallazgo | Estado |
|---|---|
| Agenda no mostraba qué día se ve; la etiqueta de fecha era un botón oculto que saltaba a hoy. | Fecha visible ("Hoy · lun 30 de nov") y botón "Hoy" aparte. |
| `Ctrl+K` no encontraba "agotado" ni "no sale la hora". | Sinónimos + acción "¿Por qué no sale una hora?" → Horarios › diagnóstico (con prueba). |
| `parseWhatsAppParams` sin uso: la pantalla leía los parámetros a mano. | Unificado en el parser tipado. |
| Badges del menú tras mutación (p. ej. reponer inventario). | Verificado en vivo: se actualizan sin F5. `overview` se refresca con `refresh()` del proveedor (conserva datos mientras recarga) y no vía `invalidateAdminDomain`, que borraría la entrada y mostraría el esqueleto de carga. |

## Cifras entre módulos

| Hallazgo | Estado |
|---|---|
| El chip "Por cobrar" de Agenda tenía su propio bucle (`computeBookingBalance` por cita contra todos los pagos). | Usa `selectUncollectedBookings` + `selectReceivablesSummary`, igual que Resumen y Caja. |
| Sin prueba de paridad numérica. | `src/components/admin/cross-module-parity.test.ts`: con la base demo, "Cobrado" de Resumen = Caja = Reportes en hoy/7 días/mes, y "Por cobrar"/anticipos de Agenda = Resumen = Caja. |
| "Cerca de su premio" con dos reglas: Resumen/Fidelización (`lib/loyalty/stamps.ts`: faltan ≤ 2 sellos) y Clientas (además exigía ≥ 1 sello). Con un programa de 2 sellos, una clienta sin sellos contaba en unos módulos y en otros no. | Una sola regla en `computeClientLoyaltySummary` (≥ 1 sello y faltan ≤ 2); Clientas la reutiliza. La paridad cubre Resumen = Fidelización = filtro de Clientas con la base demo, más el caso de 0 sellos. |
| Enlaces de 1 clic. | `src/lib/admin-links.roundtrip.test.ts`: los 15 constructores de enlace pasan por el parser del módulo destino sin perder contexto. |

## Acciones por fila y espacio

| Hallazgo | Estado |
|---|---|
| Inventario: cinco botones por fila (Editar, +1, +5, −1, Vender). | Quedan +1 Compré, −1 Usé y Vender; "+5 Compré" y "Editar producto" pasan a un menú "Más". |
| Resumen: "Cerca de su premio" se estiraba a la altura de Caja con una sola clienta. | La tarjeta conserva su altura natural (`ad-card-natural`) y muestra hasta 4 clientas. |
| Equipo: siete controles por fila (Editar perfil, Agenda, Horarios, Comisiones, Editar %, Copiar enlace, interruptor); "Editar perfil" repetía el clic en la fila. | Quedan Copiar enlace, "Más" (Editar perfil, Ver su agenda, Sus horarios, Sus comisiones, Cambiar % de comisión) y el interruptor. Los enlaces Agenda/Horarios/Comisiones del diálogo de edición se quitaron: sacaban del formulario sin guardar. |
| Menús "Más" en móvil: las opciones-enlace salían centradas. | La regla táctil `.ad-shell a[href]` (centraba todo enlace en `pointer: coarse`) ya no aplica a filas de lista de Astryx, que ya miden ≥ 44 px. |
| Animaciones de entrada que la regla no detectaba: `ad-enter` ("Qué hacer ahora") y `fx-drawer-in` (cobro y recibo). | Eliminadas con sus `@keyframes`; `admin-no-entrance-motion` ahora también las bloquea (con autoprueba). `fx-sheet-in` se mantiene: la regla lo reserva para avisar de cambios sin guardar. |

## Una acción primaria por pantalla

Medido con `scratchpad/sweep/primary-sweep.mjs` (botones con el fondo primario de la marca, por módulo y rol).

| Pantalla | Antes | Ahora |
|---|---|---|
| Resumen | 6 ("Qué hacer ahora": un primario por tarea) | 1: solo la tarea más urgente |
| WhatsApp | 2 ("Nuevo" + "Iniciar nueva conversación", misma acción) | 1: el estado vacío queda secundario |
| Caja | 2 ("Registrar movimiento" + "Cobrar" por fila) | 1 |
| Inventario | 2 ("Agregar producto" + "Vender" por fila) | 1 |
| Conexiones | 3 ("Conectar Google Calendar" por profesional + "Abrir panel de WhatsApp") | 0: ninguna acción domina la pantalla |

El resto de módulos ya tenía 0 o 1. En Guía inicial el paso actual del asistente usa el color primario como estado, no como acción.

Fidelización frente a Reportes: Reportes no repite ningún KPI de Fidelización (solo "repiten" por profesional y periodo). La cifra compartida, "Cerca de premio", ya está en la prueba de paridad.

## Barrido automatizado

`scratchpad/sweep/admin-sweep.mjs` (Playwright headless): 15 módulos × 3 roles (Dueña, Recepción, Profesional) × claro/oscuro × 1280×800, 1024×768 y 390×844 táctil = 270 cargas, con más de 6,000 controles medidos.

| Medición | Resultado |
|---|---|
| Errores o warnings de consola, `pageerror` | 0 |
| Respuestas ≥ 500 | 0 |
| Desborde horizontal del documento | 0 |
| Elementos fuera del viewport sin contenedor con scroll | 0 |
| Botones o pestañas con texto recortado | 0 |
| Controles < 44 px a 390 táctil | 0 |
| Tema aplicado = tema pedido | 270/270 |
| Pantallas restringidas por rol | 12 (Recepción: Mi página, Ajustes, Conexiones; Profesional: 9 módulos) muestran el aviso de acceso; Guía inicial muestra "Solo disponible para la Dueña". |

Tras los cambios de Equipo y del CSS táctil se repitió en Resumen, Agenda, Caja, Equipo e Inventario (90 cargas): 0 en todo. Se repitió completo (270) sobre `main` integrado y tras la migración de validación: 0 en todo.

## Diálogos: recorrido uno por uno

`dialog-sweep.mjs` (todo botón Agregar/Nuevo/Registrar/Editar/Cobrar/Corte/Bloquear… de los 15 módulos) y `dialog-targeted.mjs` (los que se abren desde filas, pestañas, menús "Más", enlaces `?bookingId=`/`?collect=`/`?clientId=` y `Ctrl+K`), a 390×844 táctil y 1280×800. 29 diálogos distintos:

Comprobante de anticipo · Nueva cita · Iniciar conversación por WhatsApp · Registrar movimiento · Corte de caja · Nueva clienta · Nuevo servicio · Agregar profesional · Agregar persona al panel · Editar acceso · Agregar producto · Código QR · Búsqueda `Ctrl+K` · Detalle de cita · Cobrar cita (cajón) · Buscar hora libre · Cerrar días o vacaciones · Ficha de clienta · Categorías del menú · Personalizar caja · Pagar a profesional · Editar movimiento · Nuevo cupón o tarjeta de regalo · Nuevo paquete de sesiones · Código técnico del mensaje · Editar producto · Comisión de profesional · Editar profesional · Vista previa de plantilla.

| Medición | Resultado |
|---|---|
| Más de un modal abierto a la vez | 0 (los traspasos —comprobante, código de plantilla— cierran el anterior) |
| Diálogo más ancho que la pantalla / desborde interno | 0 |
| Botón de envío fuera de la pantalla | 0 |
| Se cierra con Escape | 17/17 de los medidos en el recorrido dirigido |
| Errores de consola al abrir | 0 |

Inventario completo desde el código (`<FormDialog|FormDialogLauncher|Dialog|Drawer|ConfirmActionDialog>` en `src/app/admin`, `src/components/admin` y `src/components/ui`: 57 usos). `dialog-extra.mjs` cubrió los que faltaban, contando también `<dialog open>` anidados (el filtro anterior los ocultaba): Reagendar (traspaso desde el detalle), Lista de espera (cajón), Nuevo extra, Editar automatización, Probar envío, Vista previa de inserción web, y las confirmaciones Pausar servicio, Pausar profesional y Eliminar movimiento (traspaso desde Editar). 24/24 a 390 y 1280.

Hallazgos de esa pasada (modal encima de modal), corregidos:

| Dónde | Antes | Ahora |
|---|---|---|
| Ficha de clienta › Historial › foto de visita | `Dialog` encima de la ficha | Panel dentro de la tarjeta, con "Abrir imagen" y "Cerrar foto" |
| Ficha de clienta › Paquetes › Cancelar paquete | `ConfirmActionDialog` encima de la ficha | `InlineConfirm` en la tarjeta del paquete (verificado: 1 modal abierto) |
| Agenda › Lista de espera (cajón) › Quitar | `ConfirmActionDialog` encima del cajón | `InlineConfirm` en la fila (verificado: 1 modal abierto) |

Los 11 `ConfirmActionDialog` restantes (descontando los 3 ya cubiertos en `dialog-extra.mjs` y los 2 convertidos a `InlineConfirm`) se abrieron uno por uno en vivo sobre copia aislada de la base demo a `390×844` y `1280×800` (**22/22**): todos abren como único modal (`1`), sin desborde horizontal, con diálogo y ambos botones dentro de la pantalla, cierre con `Escape` y `0` errores de consola o HTTP ≥ 500:

| Confirmación (`ConfirmActionDialog`) | Ruta / sección | Resultado (390 y 1280) |
|---|---|---|
| `¿Rechazar este comprobante?` (`NL-1044`) | Caja › Anticipos | 2/2 OK |
| `¿Eliminar código BIENVENIDA10?` | Fidelización › Cupones | 2/2 OK |
| `¿Pausar paquete de sesiones?` (`Paquete 4 sesiones Rubber`) | Fidelización › Paquetes | 2/2 OK |
| `¿Cancelar paquete "Paquete 4 sesiones Rubber"?` (Sofía) | Fidelización › Paquetes asignados | 2/2 OK |
| `¿Mover cita de Sofía Ramírez?` (arrastre con mouse en Día) | Agenda › Calendario Día | 2/2 OK |
| `¿Quitar fecha especial (2026-12-10)?` | Horarios › Descansos y vacaciones | 2/2 OK |
| `¿Eliminar el descanso "Comida y esterilización de instrumental"?` | Horarios › Descansos fijos | 2/2 OK |
| `¿Desconectar Google Calendar de Karla?` | Conexiones › Google Calendar | 2/2 OK |
| `¿Quitar "Milky Micro French" de tu galería?` | Mi página › Galería y preguntas | 2/2 OK |
| `¿Quitar el PIN de dueña?` (con PIN demo `4826` en copia aislada) | Ajustes › Seguridad y cambios | 2/2 OK |
| `¿Cancelar el recordatorio para Andrea López?` | WhatsApp › Recordatorios | 2/2 OK |

Casos sin datos demo previos, probados en vivo sobre una copia de la base demo (`live-cases.mjs`, 390 y 1280; la base se restauró después):

| Caso | Preparación | Resultado |
|---|---|---|
| Ficha › foto de visita | Foto asignada a una visita completada | Panel dentro de la ficha, 1 modal abierto, "Cerrar foto" lo oculta |
| Caja › Descargar para Excel con PIN de dueña | PIN de prueba local activado vía `/api/admin/brand` y retirado al final | "Autorizar descarga para Excel": 1 modal, cabe en pantalla, botón visible; PIN incorrecto rechazado (403) con mensaje; pegar permitido |
| Guía inicial › avisos | Permiso de notificaciones concedido al navegador de prueba | "Entérate cuando alguien agende": 1 modal, cabe en pantalla |

## Validación de formularios (Fase 2)

Hallazgo: 13 formularios deshabilitaban "Guardar" hasta ser válidos (con un aviso aparte), en lugar de marcar el campo. Corrección en el tipo: `FormDialogSubmitFooter` ya no acepta `isSubmitDisabled`/`disabledHint`; solo `hasNoChanges` ("Aún no hay cambios por guardar") y `blockedReason` (bloqueos reales: cuota de WhatsApp agotada, sin profesionales, sin existencias). TypeScript impide volver al patrón anterior.

Migrados a error en el campo al enviar (y al salir del campo en teléfonos), que se limpia al corregir: Nueva clienta, Profesional (Equipo), Servicio, Extra, Categorías, Registrar movimiento, Pagar a profesional, Bloquear horario, Iniciar conversación de WhatsApp, Mensaje de prueba de automatización. Comisión % usa `hasNoChanges`. Ningún campo bloquea pegar; el único `autocomplete="off"` es el PIN de dueña.

## Flujos de la Fase 4 por rol

`flows.mjs`, Dueña / Recepción / Profesional, 21/21:

| Flujo | Resultado |
|---|---|
| `Ctrl+K` "corte de caja" | Dueña y Recepción lo ven; Profesional no (RBAC) |
| `Ctrl+K` con frase natural ("no sale la hora", "¿por qué no aparece la hora?", "cómo hago el corte de la caja") | Encuentra la acción. Antes fallaba: se buscaba la frase entera; ahora por palabras, ignorando artículos (prueba en `adminSearchIndex.test.ts`) |
| Horarios › diagnóstico por enlace | Abre en ~1 s para los 3 roles |
| Caja › corte de caja | Muestra fondo inicial, esperado y cuadre |
| Revisión de comprobante SPEI desde Resumen | Abre con Confirmar y Rechazar |
| Nueva clienta | Enviar vacío marca los campos; escribir limpia el error; pegar permitido |
| Reportes | 14 cifras (Dueña/Recepción) y 7 (Profesional) visibles en la primera pantalla en < 0.7 s |
| Consola | 0 errores |

## Estado

Inventario completo de diálogos (**57/57** usos) y los 11 `ConfirmActionDialog` restantes verificados en vivo (`22/22` a 390 y 1280 px). Integrado en `main` tras `verify`, Supabase real (`db:test`) y E2E completo. Nada pendiente.

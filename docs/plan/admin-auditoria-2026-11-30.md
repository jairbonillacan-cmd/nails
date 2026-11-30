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

## Pendiente (no hecho en esta pasada)

- Equipo: seis acciones por profesional ("Comisiones" y "Editar %" compiten). `StaffEditorSection.tsx` tiene cambios sin confirmar de otra persona en `main`; se dejó sin tocar para no chocar.
- Resumen: espacio vacío en "Cerca de su premio" cuando la fila iguala alturas.
- Acciones por fila en Inventario (Editar, +1, +5, −1, Vender) y Equipo: candidatas a menú de "Más".
- Recorrido completo de rol Recepción y 1024×768 en todos los módulos.

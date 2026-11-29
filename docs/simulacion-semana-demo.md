# Simulación de 1 Semana para Demo — LAIKONA NAILS

Guía operativa y lista de verificación para dejar la base de datos en **Día 0** (sin clientas ni operación previa) y poblar en un segundo paso una semana realista de citas, cobros, WhatsApp, inventario, fidelización y analítica para recorrer `/admin` con Karla.

---

## 1. Estado Día 0 (Limpieza Segura)

El reinicio de clientas (`POST /api/admin/operations` con `kind: 'reset_client_data'` y `confirmationText: 'BORRAR CLIENTAS'`, o `npm run sim:reset -- ...`) ejecuta una limpieza ordenada en base de datos y R2:

- **Tablas vaciadas (0 filas):** `clients`, `bookings`, `booking_addons`, `booking_payments`, `booking_reviews`, `payment_splits`, `cash_register_entries`, `loyalty_stamps`, `coupon_redemptions`, `consents`, `whatsapp_threads`, `whatsapp_messages`, `whatsapp_sessions`, `scheduled_notifications`, `outbox_events`, `waitlist_entries`, `slot_holds`, `public_busy_intervals`, `inventory_movements`, `media_assets` (y objetos `proofs/` e `inspo/` en R2), `funnel_events`, `audit_logs`, `date_overrides` y `webhook_events`.
- **Bloqueos:** elimina bloqueos puntuales o extraordinarios en `recurring_blocks`, **preservando el horario de comida de Karla** (`10000000-0000-4000-8000-000000001101`, `12:30–13:15`).
- **Inventario base restaurado (`4` artículos):**
  - `RB-MILKY-04` (Rubber Base Milky #04): `6` frascos (`min_stock_alert: 3`)
  - `GEL-CHERRY-08` (Gel Color Cherry Lacquer #08): `8` frascos (`min_stock_alert: 2`)
  - `OIL-CUT-BOT` (Aceite de Cutícula Botánico Reventa): `10` piezas (`min_stock_alert: 4`, `$240`)
  - `TIP-SOFT-ALM` (Tips Softgel Almendra Corta): `4` cajas (`min_stock_alert: 2`)
- **Contadores reiniciados:** `BIENVENIDA10` (`used_count = 0`), tarjetas de regalo (`used_count = 0`, `remaining_balance_cents = discount_value`, vigencia `+90 días` en `REGALO-BDPWD` o tarjetas con fecha) y `whatsapp_monthly_usage.sent_count = 0`.
- **Configuración intacta:** `salon_settings`, las 4 cuentas `admin_users`, 3 especialistas (`Karla`, `Paty`, `Tere`), 9 servicios, 5 extras, horarios base (`availability_schedules` y `availability_rules`), galería, programa de sellos, 8 flujos automáticos y 9 plantillas WhatsApp.

Comando para repetir el reinicio en cualquier momento (solo rol `owner`; si el PIN de Dueña está activo, agregar `--owner-pin <pin>`):

```bash
npm run sim:reset -- --base-url https://laikona.devand.net --admin-email karla@laikona.nails --admin-password <CONTRASEÑA>
```

---

## 2. Qué Genera la Simulación de 1 Semana (Lista para Ejecutar Cuando se Indique)

El generador determinista [`simulate-week-demo.mjs`](../scripts/simulate-week-demo.mjs) (`buildWeekSimulationPlan` + `renderWeekSimulationSql` + `runLiveActions`) produce un conjunto consistente de datos anclado al día en curso (`America/Mexico_City`, sin citas en domingo y sin traslapes de horario por especialista):

| Módulo `/admin` | Datos generados por el plan SQL (`renderWeekSimulationSql`) |
| :--- | :--- |
| **`/admin` (Inicio)** | Tarjetas activas en **`Qué hacer ahora`**: anticipos SPEI por aprobar (`pending_confirmation`), 1 cita completada con saldo pendiente por liquidar, lista de espera activa, mensajes WhatsApp sin leer / con fallo, y stock bajo en insumos (`TIP-SOFT-ALM` = `1 caja`). |
| **`/admin/citas` (Agenda)** | **31 citas** (`17` completadas, `8` confirmadas, `3` por confirmar anticipo, `2` canceladas, `1` inasistencia) con **17 extras/diseños** repartidos entre Karla, Paty y Tere en los últimos **6 días hábiles** y los próximos **5 días hábiles**, más **2 registros en lista de espera** (`Renata Castillo` y `Abril Sánchez`). |
| **`/admin/clientas` (CRM)** | **20 clientas** con fichas técnicas reales (`Forma`, `Largo`, `Base`, `Alertas`), historial de visitas, **31 consentimientos**, **9 reseñas** (`booking_reviews`) y `1` clienta en política de anticipo obligatorio (`Regina Navarro`, `no_show_count = 2`). |
| **`/admin/caja` (Caja y Finanzas)** | **41 splits de pago** conciliados 1:1 con movimientos de citas + `2` ventas en mostrador de aceite + `2` gastos de cabina (**45 movimientos** en `cash_register_entries`), además de `1` cita completada con saldo pendiente intencional (`isUncollected`). |
| **`/admin/fidelizacion` (Sellos, Cupones y Campañas)** | **22 sellos** distribuidos (clientas con **`7/8`** y **`6/8`** cerca de su premio), **3 canjes** de `BIENVENIDA10`, **2 cumpleaños en los próximos 7 días** (`Sofía Ramírez` `+2d`, `Camila Mendoza` `+5d`) y **2 clientas de reactivación 45+ días** (`Valeria Domínguez` `-54d`, `Renata Castillo` `-48d`). |
| **`/admin/whatsapp` (Mensajes y Recordatorios)** | **6 conversaciones** con **9 mensajes** (chats sin leer dentro de ventana de 24 h, eco Coexistence desde celular y 1 fallo Meta `131047` fuera de ventana para probar **`Reintentar`**), **5 recordatorios programados/históricos** y cuota `14/500`. |
| **`/admin/inventario` (Insumos)** | **4 movimientos** (`inventory_movements`) y existencias actualizadas: `TIP-SOFT-ALM` en **1 caja** (`< min_stock_alert: 2`) para disparar alerta de reposición inmediata. |
| **`/admin/reportes` (Analítica)** | **140 eventos de embudo** (`funnel_events`), canales UTM variados (`ig_bio`, `ig_reel`, `qr_mostrador`, `qr_mesa`, `retoque`, `whatsapp`, `google`, `recepcion`), reseñas, motivos de cancelación y rentabilidad por servicio/especialista. |
| **`/admin/ajustes` (Seguridad)** | **5 registros de bitácora** (`audit_logs`: aprobaciones de anticipo, cancelación, envío WhatsApp y edición de flujo). |

Adicionalmente, el paso en vivo (`npm run sim:week-http` / `runLiveActions`) ejecuta a través de los endpoints reales de producción una reserva pública completa de inicio a fin (`page_view` -> `booking_started` -> `slot-holds` -> `POST /api/bookings` -> `POST /api/waitlist` -> `status: 'confirmed'` -> `check_in` -> `checkout_split` con liquidación en tarjeta + propina -> ajuste de inventario -> verificación en `/api/admin/reports`).

---

## 3. Cómo Ejecutar la Simulación Cuando la Pidas

> **Importante:** No ejecutar estos comandos hasta que decidas poblar el entorno demo para Karla.

1. **Generar el SQL determinista (anclado a la fecha actual en Puebla / CDMX) sin comandos destructivos (`INSERT` / `UPDATE` únicamente):**

```bash
npm run sim:week-sql > tmp-week-demo.sql
```

2. **Aplicar `tmp-week-demo.sql` en Supabase (`rbbcwxvlowxtjrtwrych`)** (vía `supabase_mcp` `execute_sql` o psql/SQL Editor) y eliminar el archivo temporal local.
3. **Correr el flujo HTTP en vivo contra `https://laikona.devand.net`:**

```bash
npm run sim:week-http -- --base-url https://laikona.devand.net --admin-email karla@laikona.nails --admin-password <CONTRASEÑA>
```

---

## 4. Pruebas Automatizadas del Simulador

Validar localmente sin tocar Supabase ni producción:

```bash
npm run sim:test
```

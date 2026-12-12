import {
  agendaHref,
  ajustesHref,
  cajaHref,
  equipoHref,
  fidelizacionHref,
  horariosHref,
  inventarioHref,
  marcaHref,
} from '@/lib/admin-links';
import { roleCanAccess } from '@/lib/rbac';
import type { AdminRole } from '@/lib/types';

export type QuickSearchActionId = 'copy-booking-link' | 'toggle-theme';

export interface QuickNavTarget {
  id: string;
  label: string;
  description: string;
  href: string;
  keywords: string;
  visible: boolean;
  action?: QuickSearchActionId;
}

export function getQuickNavTargets(role: AdminRole): QuickNavTarget[] {
  return [
    {
      id: 'new-booking',
      label: 'Nueva cita',
      description: 'Registrar una cita nueva en la agenda (atajo N)',
      href: agendaHref({ new: true }),
      keywords: 'nueva cita agendar crear reserva',
      visible: true,
    },
    {
      id: 'block-time',
      label: 'Bloquear horario',
      description: 'Bloquear comida, descanso o día completo en Agenda',
      href: agendaHref({ block: true }),
      keywords: 'bloquear horario descanso comida ausencia agenda',
      visible: true,
    },
    {
      id: 'caja-movement',
      label: 'Registrar movimiento de caja',
      description: 'Anotar un ingreso, gasto, propina o venta de producto',
      href: cajaHref({ action: 'movement' }),
      keywords: 'ingreso gasto propina efectivo transferencia movimiento caja',
      visible: role === 'owner' || role === 'admin',
    },
    {
      id: 'caja-close',
      label: 'Corte de caja del día',
      description: 'Revisar arqueo de efectivo, cobros y cierre diario',
      href: cajaHref({ action: 'close' }),
      keywords: 'corte cierre arqueo efectivo caja',
      visible: role === 'owner' || role === 'admin',
    },
    {
      id: 'assign-package',
      label: 'Asignar paquete prepagado',
      description: 'Vender o acreditar un paquete de sesiones a una clienta',
      href: fidelizacionHref({ tab: 'paquetes' }),
      keywords: 'vender asignar paquete sesiones prepagado clienta',
      visible: roleCanAccess(role, 'loyalty'),
    },
    {
      id: 'copy-booking-link',
      label: 'Copiar enlace de reservas',
      description: 'Copia /reservar al portapapeles para enviar por Instagram o WhatsApp',
      href: '#copy-booking-link',
      keywords: 'copiar enlace link reservas compartir instagram bio',
      visible: true,
      action: 'copy-booking-link',
    },
    {
      id: 'toggle-theme',
      label: 'Alternar modo claro / oscuro',
      description: 'Cambia al instante la apariencia visual del panel',
      href: '#toggle-theme',
      keywords: 'tema modo oscuro claro noche apariencia dark light',
      visible: true,
      action: 'toggle-theme',
    },
    {
      id: 'pending-deposits',
      label: 'Anticipos por revisar',
      description: 'Filtra las citas con comprobante SPEI o confirmación pendiente',
      href: agendaHref({ status: 'pending' }),
      keywords: 'anticipos pendientes revisar comprobante spei transferencia',
      visible: role === 'owner' || role === 'admin',
    },
    {
      id: 'agenda',
      label: 'Agenda',
      description:
        role === 'specialist'
          ? 'Tus citas, mover horarios y cobrar (G A)'
          : 'Horarios por profesional, mover citas y cobrar (G A)',
      href: '/admin/citas',
      keywords: 'citas agenda calendario horarios',
      visible: true,
    },
    {
      id: 'whatsapp',
      label: 'WhatsApp',
      description: 'Mensajes con clientas y recordatorios automáticos (G W)',
      href: '/admin/whatsapp',
      keywords: 'whatsapp mensajes inbox chat recordatorios meta simulador',
      visible: roleCanAccess(role, 'whatsapp'),
    },
    {
      id: 'overview',
      label: 'Resumen',
      description: 'Resumen del día, pendientes y tus citas de hoy (G R)',
      href: '/admin',
      keywords: 'inicio resumen hoy citas pendientes',
      visible: true,
    },
    {
      id: 'clients',
      label: 'Clientas',
      description: 'Directorio, ficha técnica e historial de visitas (G C)',
      href: '/admin/clientas',
      keywords: 'clientas directorio ficha tecnica historial cumpleanos notas',
      visible: roleCanAccess(role, 'clients'),
    },
    {
      id: 'cash',
      label: 'Caja',
      description:
        role === 'specialist'
          ? 'Tus cobros, comisiones y propinas (G J)'
          : 'Corte del día, cobros, anticipos y comisiones (G J)',
      href: '/admin/caja',
      keywords: 'caja cobros gastos corte anticipos comisiones propinas',
      visible: roleCanAccess(role, 'cash'),
    },
    {
      id: 'services',
      label: 'Servicios y productos',
      description: 'Precios, duraciones, extras e inventario del estudio (G S)',
      href: '/admin/servicios',
      keywords: 'servicios catalogo precios extras disenos productos insumos',
      visible: roleCanAccess(role, 'services'),
    },
    {
      id: 'availability',
      label: role === 'specialist' ? 'Mi horario' : 'Horarios y ausencias',
      description: 'Turnos de trabajo, descansos, vacaciones y festivos (G H)',
      href: equipoHref({ tab: 'horarios' }),
      keywords: 'horarios disponibilidad turnos descansos vacaciones festivos',
      visible: roleCanAccess(role, 'availability'),
    },
    {
      id: 'availability-diagnostic',
      label: '¿Por qué no sale una hora?',
      description: 'Revisa qué bloquea un horario en la página de reservas',
      href: horariosHref({ tab: 'diagnostico' }),
      keywords:
        'no sale hora horario no aparece no hay lugar bloqueado diagnostico disponibilidad ocupado lleno',
      visible: roleCanAccess(role, 'availability'),
    },
    {
      id: 'team',
      label: 'Equipo',
      description: 'Profesionales, horarios, comisiones y accesos del salón (G Q)',
      href: '/admin/equipo',
      keywords: 'equipo profesionales horarios comisiones accesos roles',
      visible: roleCanAccess(role, 'team'),
    },
    {
      id: 'loyalty',
      label: 'Fidelización',
      description: 'Tarjeta de sellos, paquetes de sesiones, cupones y campañas (G F)',
      href: '/admin/fidelizacion',
      keywords: 'fidelizacion sellos paquetes cupones tarjetas regalo campanas cumpleanos retencion',
      visible: roleCanAccess(role, 'loyalty'),
    },
    {
      id: 'loyalty-packages',
      label: 'Paquetes de sesiones',
      description: 'Administrar combos prepagados y sesiones de clientas',
      href: fidelizacionHref({ tab: 'paquetes' }),
      keywords: 'paquetes prepagados sesiones combo bonos',
      visible: roleCanAccess(role, 'loyalty'),
    },
    {
      id: 'loyalty-coupons',
      label: 'Cupones y descuentos',
      description: 'Crear o pausar códigos promocionales',
      href: fidelizacionHref({ tab: 'cupones' }),
      keywords: 'cupones promo codigo descuento',
      visible: roleCanAccess(role, 'loyalty'),
    },
    {
      id: 'brand',
      label: 'Mi página',
      description: 'Portada, galería, colores, código QR y botón para otra web (G M)',
      href: '/admin/marca',
      keywords: 'mi pagina marca colores qr logo galeria portada embed',
      visible: roleCanAccess(role, 'brand'),
    },
    {
      id: 'brand-gallery',
      label: 'Galería de diseños',
      description: 'Subir y ordenar fotos de trabajos en tu página pública',
      href: marcaHref({ tab: 'galeria' }),
      keywords: 'galeria fotos disenos trabajos portada',
      visible: roleCanAccess(role, 'brand'),
    },
    {
      id: 'reports',
      label: 'Reportes',
      description: 'Días con más citas, ocupación y servicios rentables (G E)',
      href: '/admin/reportes',
      keywords: 'reportes ocupacion dias horas ventas servicios cancelaciones',
      visible: roleCanAccess(role, 'reports'),
    },
    {
      id: 'inventory',
      label: 'Productos e insumos',
      description: 'Stock de cabina, reventa y alertas de poco material (G I)',
      href: inventarioHref(),
      keywords: 'inventario stock material productos insumos',
      visible: roleCanAccess(role, 'inventory'),
    },
    {
      id: 'inventory-low',
      label: 'Insumos por acabarse',
      description: 'Revisar materiales por debajo del stock mínimo',
      href: inventarioHref({ filter: 'low_stock' }),
      keywords:
        'stock bajo acabarse alerta material comprar insumos agotado agotados se acabo existencias reponer surtir faltante',
      visible: roleCanAccess(role, 'inventory'),
    },
    {
      id: 'integrations',
      label: 'Conexiones',
      description: 'Google Calendar, resumen de WhatsApp y enlaces técnicos',
      href: ajustesHref({ tab: 'conexiones' }),
      keywords: 'conexiones google calendar mercado pago sms resenas pixel ga4',
      visible: roleCanAccess(role, 'integrations'),
    },
    {
      id: 'settings',
      label: 'Ajustes del salón',
      description: 'Cobro y anticipo, políticas, conexiones, PIN de dueña y cambios (G X)',
      href: '/admin/ajustes',
      keywords: 'ajustes configuracion cobro anticipo clabe politicas conexiones cancelacion noshow pin duena seguridad auditoria',
      visible: roleCanAccess(role, 'settings'),
    },
    {
      id: 'settings-spei',
      label: 'Cobro, anticipos y CLABE SPEI',
      description: 'Actualizar cuenta receptora, banco y monto de anticipo',
      href: ajustesHref({ tab: 'cobro' }),
      keywords: 'clabe banco spei cuenta cobro anticipo transferencia',
      visible: roleCanAccess(role, 'settings'),
    },
    {
      id: 'settings-policies',
      label: 'Políticas de cancelación y avisos',
      description: 'Tiempos mínimos para cancelar, reagendar y reglas de reserva',
      href: ajustesHref({ tab: 'politicas' }),
      keywords: 'politicas cancelar reagendar tolerancia no show avisos',
      visible: roleCanAccess(role, 'settings'),
    },
    {
      id: 'onboarding',
      label: 'Guía inicial',
      description: 'Pasos rápidos para dejar listo tu salón',
      href: '/admin/onboarding',
      keywords: 'guia inicial configurar pasos salon',
      visible: role === 'owner',
    },
    {
      id: 'portal',
      label: 'Portal de clientas',
      description: 'Página donde tus clientas consultan sus citas y sellos',
      href: '/mis-citas',
      keywords: 'mis citas portal clientas historial sellos paquetes',
      visible: true,
    },
  ];
}

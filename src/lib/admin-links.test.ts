import { describe, expect, it } from 'vitest';
import {
  agendaHref,
  ajustesHref,
  cajaHref,
  clientasHref,
  equipoHref,
  fidelizacionHref,
  horariosHref,
  integracionesHref,
  inventarioHref,
  marcaHref,
  onboardingHref,
  parseAgendaParams,
  parseAjustesParams,
  parseCajaParams,
  parseClientasParams,
  parseEquipoParams,
  parseFidelizacionParams,
  parseHorariosParams,
  parseIntegracionesParams,
  parseInventarioParams,
  parseMarcaParams,
  parseOnboardingParams,
  parseReportesParams,
  parseResumenParams,
  parseServiciosParams,
  parseWhatsAppParams,
  reportesHref,
  resumenHref,
  serviciosHref,
  whatsappHref,
  withAdminBaseUrl,
  type AgendaLinkParams,
  type AjustesLinkParams,
  type CajaLinkParams,
  type ClientasLinkParams,
  type EquipoLinkParams,
  type FidelizacionLinkParams,
  type HorariosLinkParams,
  type IntegracionesLinkParams,
  type InventarioLinkParams,
  type MarcaLinkParams,
  type OnboardingLinkParams,
  type ReportesLinkParams,
  type ResumenLinkParams,
  type ServiciosLinkParams,
  type WhatsAppLinkParams,
} from './admin-links';

describe('Typed Admin Deep Links (src/lib/admin-links.ts)', () => {
  it('round-trips Agenda links across view, date, staff, status, search, collect, and new prefill', () => {
    const input: AgendaLinkParams = {
      view: 'list',
      date: '2026-11-27',
      staff: 'staff-karla',
      status: 'uncollected',
      q: 'NL-1042',
      tab: 'upcoming',
      new: true,
      block: true,
      collect: 'bk-1001',
      bookingId: 'bk-1042',
      clientName: 'Sofía Ramírez',
      clientPhone: '+522224123987',
      clientInstagram: '@sofia.ramirez.pue',
      staffId: 'staff-karla',
      serviceId: 'srv-rubber',
      panel: 'waitlist',
    };

    const href = agendaHref(input);
    expect(href.startsWith('/admin/citas?')).toBe(true);
    expect(parseAgendaParams(href)).toEqual(input);
    expect(agendaHref()).toBe('/admin/citas');
    expect(parseAgendaParams('/admin/citas')).toEqual({});
    expect(parseAgendaParams('/admin/citas?tab=unconfirmed&status=unconfirmed')).toEqual({
      tab: 'pending',
      status: 'pending',
    });
  });

  it('round-trips Caja links and normalizes legacy tab/sub aliases', () => {
    const input: CajaLinkParams = {
      tab: 'promos',
      sub: 'packages',
      period: 'custom',
      from: '2026-11-01',
      to: '2026-11-27',
      staff: 'staff-karla',
      method: 'transfer',
      quickSaleProductId: 'inv-3',
      action: 'movement',
      q: 'NL-1042',
    };

    const href = cajaHref(input);
    expect(href).toBe(
      '/admin/caja?tab=promos&sub=packages&period=custom&from=2026-11-01&to=2026-11-27&staff=staff-karla&method=transfer&quickSaleProductId=inv-3&action=movement&q=NL-1042',
    );
    expect(parseCajaParams(href)).toEqual(input);
    expect(parseCajaParams('/admin/caja?action=close')).toEqual({ action: 'close' });
    expect(parseCajaParams('/admin/caja?tab=deposits&sub=paquetes')).toEqual({
      tab: 'anticipos',
      sub: 'packages',
    });
    expect(parseCajaParams('/admin/caja?tab=uncollected')).toEqual({ tab: 'sin-cobrar' });
    expect(parseCajaParams('/admin/caja?tab=commissions')).toEqual({ tab: 'comisiones' });
  });

  it('round-trips Clientas, WhatsApp, Horarios, Servicios, Equipo, Inventario, Reportes, Marca, Integraciones, Onboarding, and Resumen links', () => {
    const clientasInput: ClientasLinkParams = {
      tab: 'retencion',
      q: '+522224123987',
      clientId: 'client-sofia',
      filter: 'vip',
    };
    expect(parseClientasParams(clientasHref(clientasInput))).toEqual(clientasInput);
    expect(parseClientasParams('/admin/clientas?tab=fidelidad')).toEqual({
      tab: 'paquetes',
    });
    expect(parseClientasParams('/admin/clientas?tab=loyalty')).toEqual({
      tab: 'paquetes',
    });

    const waInput: WhatsAppLinkParams = {
      tab: 'recordatorios',
      phone: '+522224123987',
      bookingId: 'bk-1001',
      clientId: 'client-sofia',
      filter: 'failed',
      q: 'Andrea',
    };
    expect(parseWhatsAppParams(whatsappHref(waInput))).toEqual(waInput);

    const horariosDiagInput: HorariosLinkParams = {
      staff: 'staff-karla',
      tab: 'diagnostico',
      date: '2026-11-28',
      serviceId: 'srv-rubber',
    };
    const diagHref = horariosHref(horariosDiagInput);
    expect(diagHref).toBe(
      '/admin/citas?date=2026-11-28&staff=staff-karla&serviceId=srv-rubber&diagnostico=1',
    );
    expect(parseAgendaParams(diagHref)).toEqual({
      date: '2026-11-28',
      staff: 'staff-karla',
      serviceId: 'srv-rubber',
      diagnostico: true,
    });
    expect(horariosHref({ staff: 'staff-karla', tab: 'bloqueos' })).toBe(
      '/admin/equipo?staffId=staff-karla&tab=horarios&sub=descansos',
    );
    expect(
      parseHorariosParams(
        '/admin/disponibilidad?staff=staff-karla&tab=diagnostico&date=2026-11-28&serviceId=srv-rubber',
      ),
    ).toEqual(horariosDiagInput);

    const serviciosInput: ServiciosLinkParams = {
      id: 'srv-rubber',
      tab: 'extras',
      q: 'Rubber',
    };
    expect(parseServiciosParams(serviciosHref(serviciosInput))).toEqual(serviciosInput);

    const equipoInput: EquipoLinkParams = {
      staffId: 'staff-karla',
      tab: 'accesos',
    };
    expect(parseEquipoParams(equipoHref(equipoInput))).toEqual(equipoInput);
    expect(parseEquipoParams('/admin/equipo?staff=staff-paty')).toEqual({
      staffId: 'staff-paty',
    });

    const inventarioInput: InventarioLinkParams = {
      filter: 'low_stock',
      itemId: 'inv-1',
      q: 'Rubber',
    };
    expect(parseInventarioParams(inventarioHref(inventarioInput))).toEqual(inventarioInput);
    expect(parseInventarioParams('/admin/inventario?filter=low')).toEqual({
      filter: 'low_stock',
    });
    expect(parseInventarioParams('/admin/inventario?filter=supplies')).toEqual({
      filter: 'cabin',
    });
    expect(parseInventarioParams(inventarioHref({ filter: 'cabin' }))).toEqual({
      filter: 'cabin',
    });
    expect(parseInventarioParams(inventarioHref({ filter: 'retail' }))).toEqual({
      filter: 'retail',
    });

    const reportesInput: ReportesLinkParams = {
      period: 'custom',
      from: '2026-10-01',
      to: '2026-10-31',
      staff: 'staff-karla',
    };
    expect(parseReportesParams(reportesHref(reportesInput))).toEqual(reportesInput);

    const marcaInput: MarcaLinkParams = {
      tab: 'cobro',
      focus: 'clabe',
    };
    expect(parseMarcaParams(marcaHref(marcaInput))).toEqual(marcaInput);

    const integracionesInput: IntegracionesLinkParams = {
      focus: 'google',
      section: 'resenas',
      google: 'connected',
      hash: 'analytics-heading',
    };
    const intHref = integracionesHref(integracionesInput);
    expect(intHref).toBe(
      '/admin/ajustes?tab=conexiones&focus=google&section=resenas&google=connected#analytics-heading',
    );
    expect(parseAjustesParams(intHref)).toEqual({
      tab: 'conexiones',
      ...integracionesInput,
    });
    expect(
      parseIntegracionesParams(
        '/admin/integraciones?tab=calendario&focus=google&section=resenas&google=connected#analytics-heading',
      ),
    ).toEqual({
      tab: 'calendario',
      ...integracionesInput,
    });

    const onboardingInput: OnboardingLinkParams = { step: '3' };
    expect(parseOnboardingParams(onboardingHref(onboardingInput))).toEqual(onboardingInput);

    const resumenInput: ResumenLinkParams = { period: '7d' };
    expect(parseResumenParams(resumenHref(resumenInput))).toEqual(resumenInput);

    const fidelizacionInput: FidelizacionLinkParams = {
      tab: 'campanas',
      q: 'Sofía',
    };
    expect(parseFidelizacionParams(fidelizacionHref(fidelizacionInput))).toEqual(
      fidelizacionInput,
    );
    expect(fidelizacionHref()).toBe('/admin/fidelizacion');
    expect(parseFidelizacionParams('/admin/fidelizacion?tab=stamps')).toEqual({
      tab: 'sellos',
    });
    expect(parseFidelizacionParams('/admin/fidelizacion?tab=packages')).toEqual({
      tab: 'paquetes',
    });
    expect(parseFidelizacionParams('/admin/fidelizacion?tab=promos')).toEqual({
      tab: 'cupones',
    });
    expect(parseFidelizacionParams('/admin/fidelizacion?tab=retencion')).toEqual({
      tab: 'campanas',
    });

    const ajustesInput: AjustesLinkParams = {
      tab: 'politicas',
      focus: 'noshow',
    };
    expect(parseAjustesParams(ajustesHref(ajustesInput))).toEqual(ajustesInput);
    expect(ajustesHref()).toBe('/admin/ajustes');
    expect(parseAjustesParams('/admin/ajustes?tab=clabe')).toEqual({ tab: 'cobro' });
    expect(parseAjustesParams('/admin/ajustes?tab=datos')).toEqual({ tab: 'politicas' });
    expect(parseAjustesParams('/admin/ajustes?tab=pin')).toEqual({ tab: 'seguridad' });
  });

  it('drops invalid enum/date values safely and composes absolute base URLs cleanly', () => {
    expect(
      parseAgendaParams('/admin/citas?view=invalid&date=not-a-date&status=bogus&tab=nope&recurrenceWeeks=9&recurrenceCount=99'),
    ).toEqual({});
    expect(
      parseAgendaParams(
        agendaHref({
          new: true,
          recurring: true,
          recurrenceWeeks: 3,
          recurrenceCount: 3,
          staffId: 'staff-karla',
        }),
      ),
    ).toEqual({
      new: true,
      recurring: true,
      recurrenceWeeks: 3,
      recurrenceCount: 3,
      staffId: 'staff-karla',
    });
    expect(parseCajaParams('/admin/caja?tab=unknown&period=365d&method=crypto')).toEqual({});
    expect(parseReportesParams('/admin/reportes?period=365d')).toEqual({});
    expect(parseFidelizacionParams('/admin/fidelizacion?tab=unknown')).toEqual({});
    expect(parseAjustesParams('/admin/ajustes?tab=unknown')).toEqual({});
    expect(withAdminBaseUrl('https://laikona.mx/', cajaHref({ tab: 'anticipos' }))).toBe(
      'https://laikona.mx/admin/caja?tab=anticipos',
    );
  });
});

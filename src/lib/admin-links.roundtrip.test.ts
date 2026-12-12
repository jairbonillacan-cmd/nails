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
} from './admin-links';

function queryOf(href: string): URLSearchParams {
  return new URL(href, 'https://panel.test').searchParams;
}

describe('admin-links: every contextual link is read back by its destination module', () => {
  it('Agenda keeps date, booking, collect, staff, status, view and prefill', () => {
    const params = {
      view: 'day',
      date: '2026-12-01',
      staff: 'staff-karla',
      status: 'uncollected',
      q: 'Sofía',
      collect: 'bk-1042',
      bookingId: 'bk-1042',
      panel: 'waitlist',
    } as const;
    expect(parseAgendaParams(queryOf(agendaHref(params)))).toMatchObject(params);
  });

  it('Caja keeps tab, period, staff, method, quick sale and action', () => {
    const params = {
      tab: 'comisiones',
      period: 'month',
      staff: 'staff-paty',
      method: 'transfer',
      quickSaleProductId: 'inv-oil',
      action: 'movement',
      q: 'NL-1042',
    } as const;
    expect(parseCajaParams(queryOf(cajaHref(params)))).toMatchObject(params);
  });

  it('Clientas keeps the client, search and filter', () => {
    const params = { tab: 'directorio', q: '+522224123987', clientId: 'client-sofia', filter: 'near_reward' } as const;
    expect(parseClientasParams(queryOf(clientasHref(params)))).toEqual(params);
  });

  it('WhatsApp keeps phone, booking and client so the thread opens with context', () => {
    const params = {
      tab: 'mensajes',
      phone: '+522224123987',
      bookingId: 'bk-1042',
      clientId: 'client-sofia',
      filter: 'unread',
      q: 'Sofía',
    } as const;
    expect(parseWhatsAppParams(queryOf(whatsappHref(params)))).toEqual(params);
  });

  it('Horarios routes diagnostic to Agenda modal and shifts/breaks to Equipo', () => {
    const diagHref = horariosHref({
      staff: 'staff-tere',
      tab: 'diagnostico',
      date: '2026-12-02',
      serviceId: 'srv-rubber',
    });
    expect(parseAgendaParams(queryOf(diagHref))).toEqual({
      diagnostico: true,
      staff: 'staff-tere',
      date: '2026-12-02',
      serviceId: 'srv-rubber',
    });
    const breaksHref = horariosHref({ staff: 'staff-tere', tab: 'bloqueos' });
    expect(parseEquipoParams(queryOf(breaksHref))).toEqual({
      tab: 'horarios',
      staffId: 'staff-tere',
      sub: 'descansos',
    });
    expect(
      parseHorariosParams('staff=staff-tere&tab=diagnostico&date=2026-12-02&serviceId=srv-rubber'),
    ).toEqual({
      staff: 'staff-tere',
      tab: 'diagnostico',
      date: '2026-12-02',
      serviceId: 'srv-rubber',
    });
  });

  it('Servicios, Equipo, Inventario, Fidelización and Ajustes keep their focus params', () => {
    const servicios = { id: 'srv-rubber', tab: 'servicios', q: 'rubber' } as const;
    expect(parseServiciosParams(queryOf(serviciosHref(servicios)))).toEqual(servicios);
    const equipo = { staffId: 'staff-karla', tab: 'equipo' } as const;
    expect(parseEquipoParams(queryOf(equipoHref(equipo)))).toEqual(equipo);
    const inventario = { filter: 'low_stock', itemId: 'inv-top', q: 'top' } as const;
    expect(parseInventarioParams(queryOf(inventarioHref(inventario)))).toEqual(inventario);
    const fidelizacion = { tab: 'campanas', q: 'Sofía' } as const;
    expect(parseFidelizacionParams(queryOf(fidelizacionHref(fidelizacion)))).toEqual(fidelizacion);
    const ajustes = { tab: 'seguridad', focus: 'pin' } as const;
    expect(parseAjustesParams(queryOf(ajustesHref(ajustes)))).toEqual(ajustes);
  });

  it('Reportes, Resumen, Mi página, Conexiones and Guía inicial keep their params', () => {
    const reportes = { period: 'month', staff: 'staff-karla' } as const;
    expect(parseReportesParams(queryOf(reportesHref(reportes)))).toMatchObject(reportes);
    const resumen = { period: '7d' } as const;
    expect(parseResumenParams(queryOf(resumenHref(resumen)))).toEqual(resumen);
    const marca = { tab: 'galeria', focus: 'faq' };
    expect(parseMarcaParams(queryOf(marcaHref(marca)))).toMatchObject(marca);
    const integraciones = { section: 'resenas' };
    expect(parseIntegracionesParams(queryOf(integracionesHref(integraciones)))).toMatchObject(integraciones);
    const onboarding = { step: 'anticipo' };
    expect(parseOnboardingParams(queryOf(onboardingHref(onboarding)))).toMatchObject(onboarding);
  });
});

import { describe, expect, it } from 'vitest';
import { buildClientPortalTabUrl, parseClientPortalTabParam } from '@/lib/portal-tabs';

describe('portal-tabs', () => {
  it('normalizes known Spanish and English tab params and defaults unknown values to upcoming', () => {
    expect(parseClientPortalTabParam(undefined)).toBe('upcoming');
    expect(parseClientPortalTabParam(null)).toBe('upcoming');
    expect(parseClientPortalTabParam('')).toBe('upcoming');
    expect(parseClientPortalTabParam('proximas')).toBe('upcoming');
    expect(parseClientPortalTabParam(' HISTORIAL ')).toBe('history');
    expect(parseClientPortalTabParam('sellos')).toBe('rewards');
    expect(parseClientPortalTabParam('PaQuEtEs')).toBe('rewards');
    expect(parseClientPortalTabParam('datos')).toBe('profile');
    expect(parseClientPortalTabParam('otro')).toBe('upcoming');
  });

  it('builds portal tab URLs preserving telefono while toggling tab', () => {
    expect(buildClientPortalTabUrl('/mis-citas', '?telefono=2224123987', 'rewards')).toBe(
      '/mis-citas?telefono=2224123987&tab=paquetes',
    );
    expect(
      buildClientPortalTabUrl('/mis-citas', '?telefono=2224123987&tab=paquetes', 'upcoming'),
    ).toBe('/mis-citas?telefono=2224123987');
    expect(buildClientPortalTabUrl('/mis-citas', '', 'profile')).toBe('/mis-citas?tab=datos');
    expect(buildClientPortalTabUrl('/mis-citas', '?tab=datos', 'upcoming')).toBe('/mis-citas');
  });
});

import { describe, expect, it } from 'vitest';
import { getQuickNavTargets } from './adminQuickNavTargets';

describe('getQuickNavTargets RBAC visibility', () => {
  it('hides deposit review and manager-only targets from specialist role', () => {
    const specialistTargets = getQuickNavTargets('specialist').filter((t) => t.visible);
    const ids = new Set(specialistTargets.map((t) => t.id));
    expect(ids.has('pending-deposits')).toBe(false);
    expect(ids.has('caja-movement')).toBe(false);
    expect(ids.has('caja-close')).toBe(false);
    expect(ids.has('whatsapp')).toBe(false);
    expect(ids.has('clients')).toBe(false);
    expect(ids.has('integrations')).toBe(false);
    expect(ids.has('agenda')).toBe(true);
    expect(ids.has('cash')).toBe(true);
    expect(ids.has('reports')).toBe(true);
  });

  it('exposes deposit review target to owner and admin roles', () => {
    const ownerIds = new Set(
      getQuickNavTargets('owner')
        .filter((t) => t.visible)
        .map((t) => t.id),
    );
    const adminIds = new Set(
      getQuickNavTargets('admin')
        .filter((t) => t.visible)
        .map((t) => t.id),
    );
    expect(ownerIds.has('pending-deposits')).toBe(true);
    expect(adminIds.has('pending-deposits')).toBe(true);
    expect(ownerIds.has('integrations')).toBe(true);
    expect(adminIds.has('integrations')).toBe(false);
  });
});

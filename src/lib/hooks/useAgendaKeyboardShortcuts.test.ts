import { describe, expect, it } from 'vitest';
import {
  isVisibleOpenDialogCandidate,
  resolveAgendaShortcutAction,
} from './useAgendaKeyboardShortcuts';

describe('resolveAgendaShortcutAction', () => {
  it('maps single-key shortcuts for agenda operations', () => {
    expect(resolveAgendaShortcutAction({ key: 'n' })).toBe('new_booking');
    expect(resolveAgendaShortcutAction({ key: 'N' })).toBe('new_booking');
    expect(resolveAgendaShortcutAction({ key: 't' })).toBe('today');
    expect(resolveAgendaShortcutAction({ key: 'b' })).toBe('block_time');
    expect(resolveAgendaShortcutAction({ key: '1' })).toBe('view_day');
    expect(resolveAgendaShortcutAction({ key: '2' })).toBe('view_week');
    expect(resolveAgendaShortcutAction({ key: '3' })).toBe('view_list');
    expect(resolveAgendaShortcutAction({ key: 'ArrowLeft' })).toBe('prev_period');
    expect(resolveAgendaShortcutAction({ key: 'ArrowRight' })).toBe('next_period');
  });

  it('ignores shortcuts when modals, modifiers, IME, or editable elements are active', () => {
    expect(resolveAgendaShortcutAction({ key: 'n' }, { hasOpenModal: true })).toBeNull();
    expect(resolveAgendaShortcutAction({ key: 'n', ctrlKey: true })).toBeNull();
    expect(resolveAgendaShortcutAction({ key: 'n', metaKey: true })).toBeNull();
    expect(resolveAgendaShortcutAction({ key: 'n', altKey: true })).toBeNull();
    expect(resolveAgendaShortcutAction({ key: 'n', isComposing: true })).toBeNull();
    expect(resolveAgendaShortcutAction({ key: 'n', defaultPrevented: true })).toBeNull();

    const fakeInput = { tagName: 'INPUT' };
    expect(resolveAgendaShortcutAction({ key: 'n', target: fakeInput })).toBeNull();

    const fakeEditable = { tagName: 'DIV', isContentEditable: true };
    expect(resolveAgendaShortcutAction({ key: 't', target: fakeEditable })).toBeNull();

    const fakeButton = {
      tagName: 'BUTTON',
      closest: (sel: string) => (sel.includes('button') ? {} : null),
    };
    expect(resolveAgendaShortcutAction({ key: 'ArrowLeft', target: fakeButton })).toBeNull();
    expect(resolveAgendaShortcutAction({ key: 't', target: fakeButton })).toBe('today');
  });

  it('ignores hidden, closed, or unrendered dialog nodes when detecting open modals', () => {
    expect(
      isVisibleOpenDialogCandidate(
        { tagName: 'DIV', hidden: true, getClientRects: () => ({ length: 1 }) },
        { display: 'block', visibility: 'visible' },
      ),
    ).toBe(false);
    expect(
      isVisibleOpenDialogCandidate(
        {
          tagName: 'DIV',
          getAttribute: (name) => (name === 'aria-hidden' ? 'true' : null),
          getClientRects: () => ({ length: 1 }),
        },
        { display: 'block', visibility: 'visible' },
      ),
    ).toBe(false);
    expect(
      isVisibleOpenDialogCandidate(
        {
          tagName: 'DIV',
          getAttribute: () => null,
          getClientRects: () => ({ length: 0 }),
        },
        { display: 'none', visibility: 'visible' },
      ),
    ).toBe(false);
    expect(
      isVisibleOpenDialogCandidate(
        {
          tagName: 'DIALOG',
          hasAttribute: () => false,
          getClientRects: () => ({ length: 1 }),
        },
        { display: 'block', visibility: 'visible' },
      ),
    ).toBe(false);
    expect(
      isVisibleOpenDialogCandidate(
        {
          tagName: 'DIV',
          getAttribute: () => null,
          getClientRects: () => ({ length: 1 }),
        },
        { display: 'flex', visibility: 'visible' },
      ),
    ).toBe(true);
  });
});

'use client';

import { useEffect, useRef } from 'react';
import { isImeComposingKeyEvent } from '@/lib/keyboard/ime';

export type AgendaShortcutAction =
  | 'new_booking'
  | 'today'
  | 'prev_period'
  | 'next_period'
  | 'block_time'
  | 'view_day'
  | 'view_week'
  | 'view_list';

interface ShortcutEventTarget {
  tagName?: string;
  isContentEditable?: boolean;
  closest?: (selector: string) => unknown;
}

interface MinimalKeyboardEvent {
  key: string;
  defaultPrevented?: boolean;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  isComposing?: boolean;
  keyCode?: number;
  target?: EventTarget | ShortcutEventTarget | null;
}

function isEditableElement(
  target: EventTarget | ShortcutEventTarget | null | undefined,
): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as ShortcutEventTarget;
  const tag = (el.tagName ?? '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (el.isContentEditable) return true;
  if (typeof el.closest === 'function') {
    if (
      el.closest(
        'input, textarea, select, [contenteditable="true"], [role="dialog"], [role="alertdialog"], dialog[open], [role="menu"], [role="listbox"]',
      )
    ) {
      return true;
    }
  }
  return false;
}

function isArrowInteractiveControl(
  target: EventTarget | ShortcutEventTarget | null | undefined,
): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as ShortcutEventTarget;
  if (typeof el.closest !== 'function') return false;
  return Boolean(
    el.closest(
      'button, a, [role="tab"], [role="tablist"], [role="grid"], [role="radiogroup"], [role="slider"]',
    ),
  );
}

export function resolveAgendaShortcutAction(
  event: MinimalKeyboardEvent,
  options?: { hasOpenModal?: boolean },
): AgendaShortcutAction | null {
  if (options?.hasOpenModal) return null;
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return null;
  if (isImeComposingKeyEvent(event)) return null;
  if (isEditableElement(event.target)) return null;

  const key = event.key;
  if (key === 'ArrowLeft') {
    return isArrowInteractiveControl(event.target) ? null : 'prev_period';
  }
  if (key === 'ArrowRight') {
    return isArrowInteractiveControl(event.target) ? null : 'next_period';
  }
  const lower = key.toLowerCase();
  if (lower === 'n') return 'new_booking';
  if (lower === 't') return 'today';
  if (lower === 'b') return 'block_time';
  if (lower === '1') return 'view_day';
  if (lower === '2') return 'view_week';
  if (lower === '3') return 'view_list';
  return null;
}

interface UseAgendaKeyboardShortcutsParams {
  enabled: boolean;
  hasOpenModal: boolean;
  onAction: (action: AgendaShortcutAction) => void;
}

export interface DialogVisibilityCandidate {
  readonly tagName?: string;
  readonly hidden?: boolean;
  readonly getAttribute?: (name: string) => string | null;
  readonly hasAttribute?: (name: string) => boolean;
  readonly getClientRects?: () => { readonly length: number };
}

export function isVisibleOpenDialogCandidate(
  node: DialogVisibilityCandidate,
  computedStyle?: { readonly display?: string; readonly visibility?: string } | null,
): boolean {
  if (node.hidden) return false;
  if (node.getAttribute?.('aria-hidden') === 'true') return false;
  if (node.getAttribute?.('data-state') === 'closed') return false;
  if ((node.tagName ?? '').toUpperCase() === 'DIALOG' && !node.hasAttribute?.('open')) {
    return false;
  }
  if (computedStyle) {
    if (computedStyle.display === 'none' || computedStyle.visibility === 'hidden') {
      return false;
    }
  }
  const rects = node.getClientRects?.();
  if (rects && rects.length === 0) return false;
  return true;
}

function hasVisibleOpenDialog(): boolean {
  if (typeof document === 'undefined') return false;
  const candidates = document.querySelectorAll(
    '[role="dialog"], [role="alertdialog"], dialog[open]',
  );
  for (const node of candidates) {
    if (!(node instanceof HTMLElement)) continue;
    const style =
      typeof window !== 'undefined' ? window.getComputedStyle(node) : null;
    if (isVisibleOpenDialogCandidate(node, style)) {
      return true;
    }
  }
  return false;
}

export function useAgendaKeyboardShortcuts({
  enabled,
  hasOpenModal,
  onAction,
}: UseAgendaKeyboardShortcutsParams): void {
  const onActionRef = useRef(onAction);

  useEffect(() => {
    onActionRef.current = onAction;
  }, [onAction]);

  useEffect(() => {
    if (!enabled || hasOpenModal) return;
    if (typeof window === 'undefined') return;

    const handleKeyDown = (event: KeyboardEvent) => {
      const hasNativeDialogOpen = hasVisibleOpenDialog();
      const action = resolveAgendaShortcutAction(event, {
        hasOpenModal: hasNativeDialogOpen,
      });
      if (!action) return;
      event.preventDefault();
      onActionRef.current(action);
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [enabled, hasOpenModal]);
}

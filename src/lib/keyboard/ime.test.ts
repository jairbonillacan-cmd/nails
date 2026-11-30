import { describe, expect, it } from 'vitest';
import { isImeComposingKeyEvent } from './ime';

describe('isImeComposingKeyEvent', () => {
  it('returns false for regular non-composing Enter keystrokes', () => {
    expect(
      isImeComposingKeyEvent({
        isComposing: false,
        keyCode: 13,
        nativeEvent: { isComposing: false, keyCode: 13 },
      }),
    ).toBe(false);
  });

  it('detects direct DOM and React nativeEvent isComposing flags', () => {
    expect(isImeComposingKeyEvent({ isComposing: true, keyCode: 13 })).toBe(true);
    expect(
      isImeComposingKeyEvent({
        isComposing: false,
        keyCode: 13,
        nativeEvent: { isComposing: true, keyCode: 13 },
      }),
    ).toBe(true);
  });

  it('detects keyCode 229 (VK_PROCESSKEY) even when isComposing is false on Safari', () => {
    expect(isImeComposingKeyEvent({ isComposing: false, keyCode: 229 })).toBe(true);
    expect(
      isImeComposingKeyEvent({
        isComposing: false,
        keyCode: 13,
        nativeEvent: { isComposing: false, keyCode: 229 },
      }),
    ).toBe(true);
  });
});

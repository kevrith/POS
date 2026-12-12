import { describe, it, expect, beforeEach, vi } from 'vitest';
import { askForRating, setAskForRating, RATING_PROMPT_KEY } from '../ratingPrompt';

describe('rating prompt after a sale', () => {
  beforeEach(() => {
    const m = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
    });
  });

  it('is off until someone turns it on, so a cashier is not interrupted after every sale', () => {
    expect(askForRating()).toBe(false);
  });

  it('stays on once turned on, and can be turned off again', () => {
    setAskForRating(true);
    expect(askForRating()).toBe(true);
    expect(localStorage.getItem(RATING_PROMPT_KEY)).toBe('true');
    setAskForRating(false);
    expect(askForRating()).toBe(false);
  });

  it('treats anything but "true" as off', () => {
    localStorage.setItem(RATING_PROMPT_KEY, 'yes');
    expect(askForRating()).toBe(false);
  });
});

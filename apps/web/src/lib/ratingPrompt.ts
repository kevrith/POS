/**
 * Whether the till asks the customer to rate their visit (0 to 10) after each sale.
 *
 * Off by default: it used to pop up after EVERY sale on every plan, which slowed the queue and annoyed cashiers.
 * A business that wants the score turns it on per device in Settings; the rating report keeps working.
 */
export const RATING_PROMPT_KEY = 'pos-ask-rating';

export function askForRating(): boolean {
  try {
    return localStorage.getItem(RATING_PROMPT_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setAskForRating(on: boolean): void {
  try {
    localStorage.setItem(RATING_PROMPT_KEY, String(on));
  } catch {
    /* storage unavailable: stays off */
  }
}

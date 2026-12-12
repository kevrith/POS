// ============================================================
// Plan prices and the Free plan sales limit - the ONE source.
// API, web till, admin app, landing page and docs all quote these numbers;
// a spec in apps/api keeps the copies that cannot import this file in step.
// ============================================================

import { SubscriptionTier, FREE_MONTHLY_SALES_LIMIT } from './permissions/subscription-features';

export { FREE_MONTHLY_SALES_LIMIT };

/** Monthly price of each plan in whole shillings (not cents). */
export const PLAN_PRICE_KES: Record<SubscriptionTier, number> = {
  [SubscriptionTier.FREE]: 0,
  [SubscriptionTier.STARTER]: 500,
  [SubscriptionTier.GROWTH]: 1000,
  [SubscriptionTier.PRO]: 2500,
  [SubscriptionTier.ENTERPRISE]: 7500,
};

/** Paying for a year costs this many months; the other two are free. */
export const ANNUAL_MONTHS_CHARGED = 10;

/** Yearly price in whole shillings: ten months for twelve. */
export function annualPriceKES(tier: SubscriptionTier): number {
  return PLAN_PRICE_KES[tier] * ANNUAL_MONTHS_CHARGED;
}

/** The till starts warning when this many sales are left. */
export const FREE_LIMIT_WARNING_AT = Math.floor(FREE_MONTHLY_SALES_LIMIT * 0.8);

export type FreeSalesState = 'ok' | 'low' | 'reached';

/**
 * Where a Free business stands, given the sales already rung up this month.
 * 'reached' means the next sale is refused; 'low' means the till should say how many are left.
 */
export function freeSalesState(salesThisMonth: number): FreeSalesState {
  if (salesThisMonth >= FREE_MONTHLY_SALES_LIMIT) return 'reached';
  if (salesThisMonth >= FREE_LIMIT_WARNING_AT) return 'low';
  return 'ok';
}

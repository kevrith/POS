import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PLAN_PRICE_KES, annualPriceKES, freeSalesState, FREE_MONTHLY_SALES_LIMIT, SubscriptionTier, getFeatureLimit, Feature } from '@pos/shared';
import { PLANS } from './subscription.service';

/**
 * One price list. @pos/shared owns it; the API reads it. The admin console and the landing page cannot import it, so
 * this spec reads their source and fails when a copy drifts, the way it did when Starter moved and one page kept the
 * old figure.
 */
const ROOT = join(__dirname, '../../../..');
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');
const money = (n: number) => n.toLocaleString('en-US');

const PAID = [SubscriptionTier.STARTER, SubscriptionTier.GROWTH, SubscriptionTier.PRO, SubscriptionTier.ENTERPRISE] as const;
const OLD_MONTHLY = [999, 2499, 4999, 14999];

describe('plan prices', () => {
  it('are the approved Kenyan prices', () => {
    expect(PLAN_PRICE_KES).toEqual({ FREE: 0, STARTER: 500, GROWTH: 1000, PRO: 2500, ENTERPRISE: 7500 });
  });

  it('a year costs ten months', () => {
    expect(PAID.map(annualPriceKES)).toEqual([5000, 10000, 25000, 75000]);
  });

  it('the billing code charges the shared prices', () => {
    for (const tier of Object.values(SubscriptionTier)) expect(PLANS[tier].amountKES).toBe(PLAN_PRICE_KES[tier]);
  });

  it('Free allows the shared monthly sales limit, in the feature table too', () => {
    expect(getFeatureLimit(SubscriptionTier.FREE, Feature.POS)).toBe(FREE_MONTHLY_SALES_LIMIT);
  });
});

describe('free sales state', () => {
  it('is ok, then low from 80, then reached at 100', () => {
    expect(freeSalesState(0)).toBe('ok');
    expect(freeSalesState(79)).toBe('ok');
    expect(freeSalesState(80)).toBe('low');
    expect(freeSalesState(99)).toBe('low');
    expect(freeSalesState(100)).toBe('reached');
    expect(freeSalesState(250)).toBe('reached');
  });
});

describe('copies of the price list that cannot import it', () => {
  it('the admin console gift modal and business list use the shared prices', () => {
    for (const file of ['apps/admin/src/components/GiftPlanModal.tsx', 'apps/admin/src/pages/BusinessesPage.tsx']) {
      const text = read(file);
      for (const tier of PAID) expect(text).toMatch(new RegExp(`${tier}: ${PLAN_PRICE_KES[tier]}\\b`));
      for (const old of OLD_MONTHLY) expect(text).not.toMatch(new RegExp(`: ${old}\\b`));
    }
  });

  it('the admin revenue summary prices each plan in cents', () => {
    const text = read('apps/admin/src/pages/DashboardPage.tsx');
    for (const tier of PAID) expect(text).toContain(`price: ${PLAN_PRICE_KES[tier] * 100},`);
  });

  it('the landing page shows the monthly and yearly prices and the Free limit', () => {
    const html = read('apps/landing/index.html');
    for (const tier of PAID) {
      expect(html).toContain(`KES ${money(PLAN_PRICE_KES[tier])} <span class="price-unit">/ month`);
      expect(html).toContain(`KES ${money(annualPriceKES(tier))} <span class="price-unit">/ year`);
    }
    expect(html).toContain(`${FREE_MONTHLY_SALES_LIMIT} sales/month`);
    for (const old of OLD_MONTHLY) expect(html).not.toContain(`KES ${money(old)}`);
    expect(html).not.toContain('200 transactions/month');
  });

  it('the landing page does not claim competitors cost more than they do', () => {
    expect(read('apps/landing/index.html')).not.toMatch(/KES 2,500\+\/mo|KES 5,000\+\/mo/);
  });

  it('the README and user guide plan tables use the shared prices', () => {
    for (const file of ['README.md', 'docs/user-guide.md']) {
      const text = read(file);
      for (const tier of PAID) {
        const label = tier[0] + tier.slice(1).toLowerCase();
        expect(text).toMatch(new RegExp(`\\| \\**${label}\\**\\s*\\| ${money(PLAN_PRICE_KES[tier])} \\|`));
      }
      for (const old of OLD_MONTHLY) expect(text).not.toMatch(new RegExp(`\\| ${money(old)} \\|`));
    }
  });
});

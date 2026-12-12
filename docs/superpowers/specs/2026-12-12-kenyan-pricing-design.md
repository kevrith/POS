# Pocket-friendly pricing for the Kenyan market

Status: approved by the owner in conversation on 2026-12-12 (prices, Free limit, enforcement). Short design for a small change.

## Why

Starter was KES 999 a month, and M-Pesa and eTIMS only start there. Kenyan competitors advertise about KES 550 (epos.co.ke), KES 1,500 to 2,500 for a terminal, and outright software at KES 15,000 to 50,000. A duka owner comparing a 550 plan with a 999 plan walks away. Source: vendor-page excerpts from a web search on 2026-12-12; not verified page by page.

## Decisions (the owner's)

| Plan | Was (KES / month) | Now (KES / month) | Per year (10 months) |
|---|---|---|---|
| Free | 0 | 0 | 0 |
| Starter | 999 | **500** | 5,000 |
| Growth | 2,499 | **1,000** | 10,000 |
| Pro | 4,999 | **2,500** | 25,000 |
| Enterprise | 14,999 | **7,500** | 75,000 |

- Pay-once (lifetime) prices and their yearly maintenance are unchanged (12,000, 30,000, 60,000, 180,000): they are priced against outright software licences, not against the monthly price.
- Free plan: **100 sales a month** (was 200), warning at 80, and it is **enforced**: a sale in progress finishes, then new sales are refused with an upgrade message. Reports, stock and customers stay open. The count resets at midnight Nairobi time on the 1st.
- The customer satisfaction (NPS) survey that opened after every web-till sale is **off by default for every plan** and becomes an optional per-device setting, "Ask customers to rate after a sale". The NPS report stays.

## Approaches considered

A. Add a KES 499 entry plan and keep the rest. B. Cut every plan about 40 to 60 percent. C. Leave monthly prices and push pay-once. The owner chose the lower numbers directly (Starter 500, Growth 1,000) and asked for Pro 2,500 and Enterprise 7,500 to keep the ladder.

## Constraints and known edges

- One source for each number: prices and the Free limit live in `packages/shared`; the API, web app and the tests read them from there. The admin app, the landing page and the docs are text and are kept equal by a test.
- Paystack fixes the amount on each plan code, so existing subscribers keep their old price until moved. New plan codes at the new amounts must be created in Paystack and set in `PAYSTACK_*_PLAN` (owner action). Existing customers are grandfathered by default.
- A sale already recorded is returned before the limit check, so a till that re-sends a sale is never refused. A sale made offline and sent after the limit was reached is refused and shows as refused on the till's sync bar, as other refused sales do.
- Affiliate commission is a percentage of the plan price, so partner payouts fall with the prices.
- Only the web till showed the sales counter; the mobile till now shows the server's refusal message.

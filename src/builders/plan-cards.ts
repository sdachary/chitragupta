// Pure DOM builder for subscription plan cards — no side effects, no globals.
// All data flows in; DOM nodes flow out. Unit-testable with JSDOM.
import { el, type ElChild } from '../ui-utils';

export interface SubscriptionPlan {
  tier: string;
  name: string;
  /** Records allowed per day. -1 means unlimited. */
  maxTransactionsPerDay: number;
  maxMembers: number;
  features?: string[];
}

export interface SubscriptionPricing {
  tier: string;
  billing_cycle: 'monthly' | 'annual';
  price: number;
}

export interface SubscriptionInfo {
  tier: string;
  pricing?: SubscriptionPricing[];
  plans?: SubscriptionPlan[];
}

export interface PlanCardOptions {
  currentTier: string;
  currentBillingCycle: 'monthly' | 'annual';
  formatMoney: (amount: number) => string;
  tierLabels: Record<string, string>;
}

/** Build plan cards for the upgrade section. */
export function buildPlanCards(
  info: SubscriptionInfo,
  options: PlanCardOptions,
): ElChild[] {
  const { currentTier, currentBillingCycle } = options;
  const pricing = info.pricing || [];
  const plans = info.plans || [];

  const cyclePrice = (tier: string): number => {
    const p = pricing.find(x => x.tier === tier && x.billing_cycle === currentBillingCycle);
    return p ? Number(p.price) : 0;
  };

  return plans
    .filter(p => p.tier !== currentTier)
    .map(p => {
      const price = cyclePrice(p.tier);
      const periodLabel = currentBillingCycle === 'monthly' ? '/mo' : '/yr';
      const priceNode = price === 0
        ? el('div', { style: 'font-size:1.5rem;font-weight:700;color:var(--primary);', text: 'Free' })
        : el('div', { style: 'font-size:1.5rem;font-weight:700;color:var(--primary);' },
            `₹${price.toLocaleString('en-IN')}`,
            el('span', { style: 'font-size:0.75rem;font-weight:400;color:var(--mutedForeground);', text: periodLabel })
          );

      return el('div', { style: 'border:1px solid var(--border);border-radius:8px;padding:1.25rem;display:flex;flex-direction:column;gap:0.75rem;' },
        el('div', { style: 'font-weight:700;font-size:1.125rem;', text: p.name }),
        priceNode,
        el('div', { style: 'font-size:0.75rem;color:var(--mutedForeground);', text: `${p.maxTransactionsPerDay === -1 ? 'Unlimited' : `${p.maxTransactionsPerDay}/day`} transactions · ${p.maxMembers === -1 ? 'Unlimited' : p.maxMembers} members` }),
        el('ul', { style: 'list-style:none;padding:0;margin:0;font-size:0.8125rem;' },
          ...(p.features || []).map(f => el('li', { style: 'padding:2px 0;', text: `✓ ${f}` }))
        ),
        el('button', { className: 'btn btn-primary sub-confirm-upgrade', type: 'button', 'data-tier': p.tier, style: 'margin-top:auto;', text: `${price === 0 ? 'Downgrade to ' : 'Upgrade to '}${p.name}` })
      );
    });
}

/** Build billing cycle toggle button styles. */
export function buildBillingCycleButtonStyles(
  currentCycle: 'monthly' | 'annual',
): { monthly: ElChild; annual: ElChild } {
  return {
    monthly: el('button', {
      id: 'sub-billing-monthly',
      className: 'btn',
      type: 'button',
      style: currentCycle === 'monthly' ? 'background:var(--primary);color:#fff;' : 'background:transparent;color:var(--foreground);',
      text: 'Monthly',
    }),
    annual: el('button', {
      id: 'sub-billing-annual',
      className: 'btn',
      type: 'button',
      style: currentCycle === 'annual' ? 'background:var(--primary);color:#fff;' : 'background:transparent;color:var(--foreground);',
      text: 'Annual',
    }),
  };
}
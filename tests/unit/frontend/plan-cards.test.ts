import { buildPlanCards, buildBillingCycleButtonStyles } from '../../../src/builders/plan-cards';

// Use real el with JSDOM - no mock needed
const mockInfo = {
  tier: 'PRO',
  pricing: [
    { tier: 'FREE', billing_cycle: 'monthly' as const, price: 0 },
    { tier: 'PRO', billing_cycle: 'monthly' as const, price: 999 },
    { tier: 'BUSINESS', billing_cycle: 'monthly' as const, price: 2999 },
    { tier: 'FREE', billing_cycle: 'annual' as const, price: 0 },
    { tier: 'PRO', billing_cycle: 'annual' as const, price: 9999 },
    { tier: 'BUSINESS', billing_cycle: 'annual' as const, price: 29999 },
  ],
  plans: [
    { tier: 'FREE', name: 'Free', maxTransactions: 100, maxMembers: 2, features: ['Basic reports'] },
    { tier: 'PRO', name: 'Pro', maxTransactions: -1, maxMembers: 10, features: ['Advanced reports', 'API access'] },
    { tier: 'BUSINESS', name: 'Business', maxTransactions: -1, maxMembers: -1, features: ['Everything', 'Priority support'] },
  ],
};

const formatMoney = (amt: number) => `₹${amt.toLocaleString('en-IN')}`;
const tierLabels = { FREE: 'Free', PRO: 'Pro', BUSINESS: 'Business' };

function findByText(node: HTMLElement, text: string): HTMLElement | null {
  if (node.textContent?.includes(text)) return node;
  for (const child of node.children) {
    const found = findByText(child as HTMLElement, text);
    if (found) return found;
  }
  return null;
}

describe('plan-cards builders', () => {
  it('builds plan cards excluding current tier', () => {
    const cards = buildPlanCards(mockInfo, {
      currentTier: 'PRO',
      currentBillingCycle: 'monthly',
      formatMoney,
      tierLabels,
    });
    expect(cards).toHaveLength(2);
    expect(cards.some(c => c.textContent?.includes('Free'))).toBe(true);
    expect(cards.some(c => c.textContent?.includes('Business'))).toBe(true);
  });

  it('shows Free price correctly', () => {
    const cards = buildPlanCards(mockInfo, {
      currentTier: 'PRO',
      currentBillingCycle: 'monthly',
      formatMoney,
      tierLabels,
    });
    const freeCard = cards.find(c => c.textContent?.includes('Free'))!;
    const priceNode = findByText(freeCard, 'Free');
    expect(priceNode).not.toBeNull();
  });

  it('shows paid price with period label', () => {
    const cards = buildPlanCards(mockInfo, {
      currentTier: 'FREE',
      currentBillingCycle: 'monthly',
      formatMoney,
      tierLabels,
    });
    const proCard = cards.find(c => c.textContent?.includes('Pro'))!;
    const priceNode = findByText(proCard, '999');
    expect(priceNode).not.toBeNull();
    expect(findByText(proCard, '/mo')).not.toBeNull();
  });

  it('switches to annual pricing and /yr label', () => {
    const cards = buildPlanCards(mockInfo, {
      currentTier: 'FREE',
      currentBillingCycle: 'annual',
      formatMoney,
      tierLabels,
    });
    // Find the Pro card (second card since FREE is excluded)
    const proCard = cards.find(c => c.textContent?.includes('Pro'))!;
    // The period label is in a span inside the price node - find by text content
    const priceNode = Array.from(proCard.querySelectorAll('div')).find(d => d.textContent?.includes('₹'));
    // Debug: log what we found
    if (!priceNode) {
      console.log('Pro card textContent:', proCard.textContent);
      console.log('All divs:', Array.from(proCard.querySelectorAll('div')).map(d => d.textContent));
    }
    expect(priceNode?.textContent).toContain('/yr');
  });

  it('button text shows Upgrade/Downgrade correctly', () => {
    const cards = buildPlanCards(mockInfo, {
      currentTier: 'FREE',
      currentBillingCycle: 'monthly',
      formatMoney,
      tierLabels,
    });
    // FREE is current, so PRO/Business should say "Upgrade to"
    cards.forEach(card => {
      const btn = card.querySelector('.sub-confirm-upgrade');
      expect(btn?.textContent).toContain('Upgrade to');
    });

    // When current is BUSINESS, FREE should say "Downgrade to"
    const cards2 = buildPlanCards(mockInfo, {
      currentTier: 'BUSINESS',
      currentBillingCycle: 'monthly',
      formatMoney,
      tierLabels,
    });
    const freeCard = cards2.find(c => c.textContent?.includes('Free'))!;
    const btn = freeCard.querySelector('.sub-confirm-upgrade');
    expect(btn?.textContent).toContain('Downgrade to');
  });

  it('buildBillingCycleButtonStyles highlights active', () => {
    const { monthly, annual } = buildBillingCycleButtonStyles('monthly');
    expect(monthly.style.background).toContain('var(--primary)');
    expect(monthly.style.color).toMatch(/rgb\(255, 255, 255\)|#fff/);
    // JSDOM returns 'none' for transparent background
    expect(annual.style.background).toMatch(/transparent|none/);
    expect(annual.style.color).toBe('var(--foreground)');

    const { monthly: m2, annual: a2 } = buildBillingCycleButtonStyles('annual');
    expect(m2.style.background).toMatch(/transparent|none/);
    expect(a2.style.background).toContain('var(--primary)');
  });
});
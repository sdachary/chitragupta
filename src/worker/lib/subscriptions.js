const SUBSCRIPTION_TIERS = {
  FREE: { maxTransactions: 100, maxMembers: 5, name: 'Free' },
  STARTER: { maxTransactions: 1000, maxMembers: 10, name: 'Starter' },
  PRO: { maxTransactions: Infinity, maxMembers: Infinity, name: 'Pro' }
};

export { SUBSCRIPTION_TIERS };

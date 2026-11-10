// Pure DOM builder for settlement balances — no side effects, no globals.
// All data flows in; DOM nodes flow out. Unit-testable with JSDOM.
import { el, type ElChild } from '../ui-utils';

export interface SettlementMember {
  id: string;
  member_name: string;
  ownership_percentage?: number;
}

export interface SettlementCalculationInput {
  members: SettlementMember[];
  combinedBalances?: Record<string, number>;
  operationalBalances?: Record<string, number>;
  expectedExpenseShare?: Record<string, number>;
  expensesPaid?: Record<string, number>;
  profitBalances?: Record<string, number>;
  profitShares?: Record<string, number>;
  withdrawals?: Record<string, number>;
  p2pSettlements?: Array<{
    from: string;
    to: string;
    amount: number;
    fromName: string;
    toName: string;
  }>;
}

export interface FormatMoneyFn {
  (amount: number): string;
}

/** Build the operational settlement card (net position + P2P). */
export function buildOperationalSettlementCard(
  input: SettlementCalculationInput,
  formatMoney: FormatMoneyFn,
): ElChild {
  const { members, combinedBalances = {}, operationalBalances = {}, expectedExpenseShare = {}, expensesPaid = {}, p2pSettlements = [] } = input;

  const balanceCards = Object.entries(combinedBalances).map(([memberId, bal]) => {
    const member = members.find(m => m.id === memberId);
    const name = member?.member_name || memberId.substring(0, 8);
    const ownership = member?.ownership_percentage || 0;
    const paid = expensesPaid[memberId] || 0;
    const share = expectedExpenseShare[memberId] || 0;
    const opBal = operationalBalances[memberId] || 0;

    const actionText = bal > 0.01 ? 'Net Creditor — To Receive' : bal < -0.01 ? 'Net Debtor — Owes Settlement' : 'Fully Settled';
    const actionColor = bal > 0.01 ? 'var(--success)' : bal < -0.01 ? 'var(--error)' : 'var(--mutedForeground)';
    const balanceSign = bal > 0.01 ? '+' : '';

    return el('div', { style: 'padding:12px;border:1px solid var(--border);border-radius:12px;background:var(--background);' },
      el('div', { style: 'display:flex;justify-content:space-between;font-size:0.875rem;margin-bottom:8px;font-weight:700;' },
        el('span', null, name, el('span', { style: 'font-weight:400;font-size:0.75rem;color:var(--mutedForeground);', text: `(${ownership}%)` })),
        el('span', { style: `font-family:var(--font-mono);font-weight:800;font-size:1.1rem;color:${actionColor}`, text: `${balanceSign}${formatMoney(bal)}` })
      ),
      el('div', { style: 'display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;opacity:0.85;margin-bottom:8px;' },
        el('div', { style: 'font-size:0.7rem;' },
          el('span', { style: 'color:var(--mutedForeground);', text: 'Expenses Paid:' }),
          el('br', null),
          el('b', { style: 'color:var(--foreground);', text: formatMoney(paid) })
        ),
        el('div', { style: 'font-size:0.7rem;' },
          el('span', { style: 'color:var(--mutedForeground);', text: 'Expected Share:' }),
          el('br', null),
          el('b', { style: 'color:var(--foreground);', text: formatMoney(share) })
        ),
        el('div', { style: 'font-size:0.7rem;' },
          el('span', { style: 'color:var(--mutedForeground);', text: 'Expense Δ:' }),
          el('br', null),
          el('b', { style: `color:${opBal >= 0 ? 'var(--success)' : 'var(--error)'};`, text: `${opBal >= 0 ? '+' : ''}${formatMoney(opBal)}` })
        ),
        el('div', { style: 'font-size:0.7rem;grid-column:span 2;' },
          el('span', { style: 'color:var(--mutedForeground);', text: 'Net (Combined):' }),
          el('br', null),
          el('b', { style: `color:${actionColor};`, text: `${balanceSign}${formatMoney(bal)}` })
        )
      ),
      el('div', { style: `font-size:0.65rem; color:${actionColor}; font-weight:700; text-transform:uppercase; letter-spacing:0.05em; background:var(--background-soft); padding:3px 6px; border-radius:4px; display:inline-block; border:1px solid var(--border);`, text: actionText })
    );
  });

  const p2pItems = p2pSettlements.length > 0
    ? p2pSettlements.map((s) =>
        el('div', { style: 'padding:12px;background:var(--glow-info);border-radius:12px;border:1px solid var(--info);margin-bottom:8px;box-shadow:0 2px 8px rgba(0,0,0,0.05);' },
          el('div', { style: 'font-size:0.875rem;display:flex;justify-content:space-between;align-items:center;' },
            el('span', { style: 'display:flex;align-items:center;gap:6px;' },
              el('b', { style: 'color:var(--foreground)', text: s.fromName }),
              el('span', { className: 'material-icons-round', style: 'font-size:1rem;color:var(--info);', text: 'arrow_forward' }),
              el('b', { style: 'color:var(--foreground)', text: s.toName })
            ),
            el('span', { style: 'font-family:var(--font-mono);font-weight:800;color:var(--info);', text: formatMoney(s.amount) })
          ),
          el('div', { style: 'font-size:0.65rem;text-transform:uppercase;letter-spacing:0.05em;color:var(--info);margin-top:4px;opacity:0.8;display:flex;justify-content:space-between;align-items:center;' },
            el('span', { text: 'Direct Peer Transfer' }),
            el('a', { href: '#', className: 'quick-settle-link', 'data-from': s.from, 'data-to': s.to, 'data-amount': String(s.amount), style: 'color:var(--info);text-decoration:underline;font-weight:700;', text: 'Record Settle Up' })
          )
        )
      )
    : [el('div', { style: 'padding:1rem;text-align:center;color:var(--mutedForeground);font-size:0.75rem;border:1px dashed var(--border);border-radius:12px;', text: 'No peer-to-peer transfers required. All operational expense shares are balanced.' })];

  return el('div', { id: 'operational-settlement-card', className: 'stat-card', style: 'padding:1.5rem;margin-bottom:1.5rem;border:1px solid var(--border);border-radius:16px;' },
    el('h3', { style: 'font-size:1rem;font-weight:700;margin-bottom:0.5rem;display:flex;align-items:center;gap:8px;' },
      el('span', { className: 'material-icons-round', style: 'color:var(--info);', text: 'account_balance_wallet' }),
      'Net Settlement Position'
    ),
    el('p', { style: 'font-size:0.75rem; color:var(--mutedForeground); margin-bottom:1.25rem; line-height:1.4;', text: 'Combined balance: expense-sharing imbalance + profit earned vs withdrawals taken. Positive = owed by business; Negative = owes others.' }),
    el('div', { style: 'display:flex;flex-direction:column;gap:12px;margin-bottom:1.25rem;' }, ...balanceCards),
    el('div', { style: 'margin-top:1.5rem;padding-top:1.25rem;border-top:1px solid var(--border);' },
      el('h4', { style: 'font-size:0.75rem;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;margin-bottom:0.75rem;color:var(--mutedForeground);display:flex;align-items:center;gap:6px;' },
        el('span', { className: 'material-icons-round', style: 'font-size:1rem;color:var(--info);', text: 'swap_horiz' }),
        'Peer-to-Peer Direct Settlements'
      ),
      ...p2pItems
    )
  );
}

/** Build the profit & withdrawal ledger card. */
export function buildProfitWithdrawalLedgerCard(
  input: SettlementCalculationInput,
  formatMoney: FormatMoneyFn,
): ElChild {
  const { members, profitBalances = {}, profitShares = {}, withdrawals = {} } = input;

  const ledgerCards = Object.entries(profitBalances).map(([memberId, bal]) => {
    const member = members.find(m => m.id === memberId);
    const name = member?.member_name || memberId.substring(0, 8);
    const ownership = member?.ownership_percentage || 0;
    const share = profitShares[memberId] || 0;
    const withdrawn = withdrawals[memberId] || 0;

    const actionText = bal > 0.01 ? 'Business Owes Partner' : bal < -0.01 ? 'Partner Overwithdrew' : 'No Unpaid Profit';
    const actionColor = bal > 0.01 ? 'var(--success)' : bal < -0.01 ? 'var(--error)' : 'var(--mutedForeground)';
    const balanceSign = bal > 0.01 ? '+' : '';

    return el('div', { style: 'padding:12px;border:1px solid var(--border);border-radius:12px;background:var(--background);' },
      el('div', { style: 'display:flex;justify-content:space-between;font-size:0.875rem;margin-bottom:6px;font-weight:700;' },
        el('span', null, name, el('span', { style: 'font-weight:400;font-size:0.75rem;color:var(--mutedForeground);', text: `(${ownership}%)` })),
        el('span', { style: `font-family:var(--font-mono);font-weight:800;color:${actionColor}`, text: `${balanceSign}${formatMoney(bal)}` })
      ),
      el('div', { style: 'display:grid;grid-template-columns:1fr 1fr;gap:12px;opacity:0.85;margin-bottom:6px;' },
        el('div', { style: 'font-size:0.7rem;' },
          el('span', { style: 'color:var(--mutedForeground);', text: 'Earned Profit Share:' }),
          el('br', null),
          el('b', { style: 'color:var(--foreground);', text: formatMoney(share) })
        ),
        el('div', { style: 'font-size:0.7rem;' },
          el('span', { style: 'color:var(--mutedForeground);', text: 'Withdrawn to Date:' }),
          el('br', null),
          el('b', { style: 'color:var(--foreground);', text: formatMoney(withdrawn) })
        )
      ),
      el('div', { style: `font-size:0.65rem; color:${actionColor}; font-weight:700; text-transform:uppercase; letter-spacing:0.05em; background:var(--background-soft); padding:3px 6px; border-radius:4px; display:inline-block; border:1px solid var(--border);`, text: actionText })
    );
  });

  return el('div', { id: 'profit-withdrawal-ledger-card', className: 'stat-card', style: 'padding:1.5rem;border:1px solid var(--border);border-radius:16px;background:var(--background-soft);' },
    el('h3', { style: 'font-size:1rem;font-weight:700;margin-bottom:0.5rem;display:flex;align-items:center;gap:8px;' },
      el('span', { className: 'material-icons-round', style: 'color:var(--success);', text: 'trending_up' }),
      'Profit & Withdrawal Ledger'
    ),
    el('p', { style: 'font-size:0.75rem; color:var(--mutedForeground); margin-bottom:1.25rem; line-height:1.4;', text: 'Tracks accumulated profit earnings based on equity share minus any actual withdrawals or capital payout transactions.' }),
    el('div', { style: 'display:flex;flex-direction:column;gap:12px;' }, ...ledgerCards)
  );
}

/** Build both cards and return as array for parent to mount. */
export function buildSettlementBalanceCards(
  input: SettlementCalculationInput,
  formatMoney: FormatMoneyFn,
): [ElChild, ElChild] {
  return [
    buildOperationalSettlementCard(input, formatMoney),
    buildProfitWithdrawalLedgerCard(input, formatMoney),
  ];
}
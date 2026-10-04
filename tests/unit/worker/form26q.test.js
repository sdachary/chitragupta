// ponytail: the tests assert integer totals against hand-computed paise. If one
// fails, a compliance figure moved — do not "fix" it by loosening the assertion.
import { describe, it, expect } from '@jest/globals';
import {
  buildForm26Q,
  form26QCsv,
  ANNEXURE_A_FIELDS,
  ANNEXURE_B_FIELDS,
} from '../../../public/modules/utils/form26q.js';
import { quarterDates, fyLabel, panFromGstin } from '../../../public/modules/utils/tax.js';

const FY = 2025; // FY 2025-26

const entry = (over = {}) => ({
  section_code: '194J',
  recipient_name: 'Test Vendor',
  recipient_tan: 'AAAPL1234C',
  amount_paise: 1000000,
  tds_rate: 10,
  tds_amount_paise: 100000,
  certificate_no: 'RCPT-1',
  filing_period: '2025-26',
  notes: null,
  created_at: '2025-05-10T09:00:00Z',
  ...over,
});

const build = (rows, opts = {}) => buildForm26Q(rows, { fyStartYear: FY, quarter: 1, ...opts });

describe('financial quarter boundaries', () => {
  it('runs Q1 Apr-Jun and Q4 Jan-Mar of the next calendar year', () => {
    expect(quarterDates(1, FY)).toEqual({ start: '2025-04-01', end: '2025-06-30' });
    expect(quarterDates(2, FY)).toEqual({ start: '2025-07-01', end: '2025-09-30' });
    expect(quarterDates(3, FY)).toEqual({ start: '2025-10-01', end: '2025-12-31' });
    expect(quarterDates(4, FY)).toEqual({ start: '2026-01-01', end: '2026-03-31' });
  });

  it('labels the FY from its start year', () => {
    expect(fyLabel(FY)).toBe('2025-26');
  });

  it('puts 31 March in Q4 and 1 April in the next FY', () => {
    const march = entry({ created_at: '2026-03-31T18:00:00Z' });
    const april = entry({ created_at: '2026-04-01T09:00:00Z' });

    expect(build([march, april], { quarter: 4 }).annexureB).toHaveLength(1);
    expect(build([march, april], { quarter: 4 }).annexureB[0].deducteePan).toBe('AAAPL1234C');

    // 31 Mar belongs to FY 2025-26 Q4; the same entry belongs to FY 2026-27 Q1.
    expect(build([march, april], { fyStartYear: 2026, quarter: 1 }).annexureB).toHaveLength(1);
    expect(build([march, april], { fyStartYear: 2026, quarter: 2 }).annexureB).toHaveLength(0);
  });

  it('excludes entries outside the quarter instead of blending them in', () => {
    const stmt = build([
      entry({ created_at: '2025-03-31T23:59:59Z' }),
      entry({ created_at: '2025-04-01T00:00:00Z' }),
      entry({ created_at: '2025-06-30T23:59:59Z' }),
    ]);
    expect(stmt.totals.entries).toBe(2);
  });

  it('matches the calendar year already used by the GST report', () => {
    // gst.js passes the plain year through, so a GST Q1 and a 26Q Q1 must cover
    // the same dates.
    expect(quarterDates(1, 2025)).toEqual({ start: '2025-04-01', end: '2025-06-30' });
  });
});

describe('paise-exact aggregation', () => {
  it('sums in integer paise and never drifts', () => {
    // 300 entries of ₹1.45. Added as rupees: 300 * 1.45 = 435.00000000000006.
    const rows = Array.from({ length: 300 }, () => entry({ amount_paise: 145, tds_amount_paise: 15 }));
    const stmt = build(rows);
    expect(stmt.totals.amountPaidPaise).toBe(43500);
    expect(stmt.totals.tdsDeductedPaise).toBe(4500);

    const asRupees = rows.reduce((s, r) => s + r.amount_paise / 100, 0);
    expect(asRupees).not.toBe(435); // the float route this replaces
  });

  it('rounds a per-entry deduction in paise, not through rupees', () => {
    // 145 paise at 10% is 14.5 paise. Rounding 14.5 in paise gives 15; routing
    // through rupees (0.145 * 10) lands on 14.
    const stmt = build([entry({ amount_paise: 145, tds_rate: 10, tds_amount_paise: 15 })]);
    expect(stmt.totals.tdsNotDepositedPaise).toBe(0);

    // A stored deduction of 14 paise is one paisa short of the 15 paise due.
    const short = build([entry({ amount_paise: 145, tds_rate: 10, tds_amount_paise: 14 })]);
    expect(short.totals.tdsDeductedPaise).toBe(14);
    expect(short.totals.tdsNotDepositedPaise).toBe(1);
  });

  it('falls back to the rupee columns when the paise columns are null', () => {
    // Rows predating the amount_paise / tds_amount_paise backfill.
    const stmt = build([entry({ amount_paise: null, amount: 1234.56, tds_amount_paise: null, tds_amount: 123.46 })]);
    expect(stmt.totals.amountPaidPaise).toBe(123456);
    expect(stmt.totals.tdsDeductedPaise).toBe(12346);
  });
});

describe('section grouping', () => {
  it('keeps sections apart and sums to the same grand total', () => {
    const stmt = build([
      entry({ section_code: '194J', amount_paise: 1000000, tds_amount_paise: 100000, certificate_no: 'RCPT-A' }),
      entry({ section_code: '194H', tds_rate: 5, amount_paise: 500000, tds_amount_paise: 25000, certificate_no: 'RCPT-A' }),
      entry({ section_code: '194J', amount_paise: 250000, tds_amount_paise: 25000, certificate_no: 'RCPT-B' }),
    ]);

    expect(new Set(stmt.annexureB.map((r) => r.sectionCode))).toEqual(new Set(['194H', '194J']));
    expect(stmt.annexureB).toHaveLength(2); // one row per section per deductee
    expect(stmt.totals.tdsDeductedPaise).toBe(150000);
    expect(stmt.annexureB.filter((r) => r.sectionCode === '194J').reduce((s, r) => s + r.tdsDeductedPaise, 0)).toBe(125000);
  });

  it('groups one deductee across several entries', () => {
    const stmt = build([
      entry({ amount_paise: 1000000, tds_amount_paise: 100000 }),
      entry({ amount_paise: 2000000, tds_amount_paise: 200000, certificate_no: 'RCPT-2' }),
    ]);
    expect(stmt.annexureB).toHaveLength(1);
    expect(stmt.annexureB[0].amountPaidPaise).toBe(3000000);
    expect(stmt.annexureB[0].tdsDeductedPaise).toBe(300000);
  });

  it('splits Annexure A by receipt number and flags a missing PAN', () => {
    const stmt = build([
      entry({ certificate_no: 'RCPT-1' }),
      entry({ certificate_no: 'RCPT-2' }),
      entry({ recipient_tan: null, recipient_name: 'Cash Vendor', certificate_no: null }),
    ]);
    expect(stmt.annexureA).toHaveLength(3);
    expect(stmt.annexureA.some((r) => r.challanNo === null)).toBe(true);
    expect(stmt.annexureA.reduce((s, r) => s + r.tdsDepositedPaise, 0)).toBe(300000);
    expect(stmt.warnings.join(' ')).toContain('Cash Vendor');
  });

  it('publishes the annexure field sets it generates', () => {
    const stmt = build([entry()]);
    expect(ANNEXURE_A_FIELDS).toEqual(Object.keys(stmt.annexureA[0]));
    expect(ANNEXURE_B_FIELDS).toEqual(Object.keys(stmt.annexureB[0]));
  });

  it('states in the output that Annexure A has no challan data behind it', () => {
    // The single most likely way this export gets filed wrong: a CA trusts the
    // blank BSR/challan columns to mean "nothing was deposited", rather than
    // "we have no challan table". These two warnings go in the document the
    // user hands to their CA, so they must be unconditional.
    const stmt = build([entry()]);
    const text = stmt.warnings.join(' ');
    expect(text).toContain('BSR code');
    expect(text).toContain('does not store challans');
    expect(text).toContain('date of the underlying payment');
    // Present even on a clean quarter with no missing PAN and nothing undated.
    expect(stmt.warnings).toHaveLength(2);
  });
});

describe('not-deducted / not-deposited', () => {
  it('does not count a threshold-reduced rate as a shortfall', () => {
    // 194J inside the ₹30,000 annual threshold: charged at 2%, not 10%. The
    // reduced rate is correct, so it is a warning, not a not-deposited amount.
    const stmt = build([entry({
      amount_paise: 3000000,
      tds_rate: 2,
      tds_amount_paise: 60000,
      notes: 'Reduced 2% rate applied: financial-year total is within the ₹30,000 threshold for 194J.',
    })]);
    expect(stmt.totals.tdsNotDepositedPaise).toBe(0);
    expect(stmt.totals.tdsDeductedPaise).toBe(60000);
    expect(stmt.warnings.join(' ')).toContain('Reduced 2% rate');
  });

  it('reports a full deduction that was never recorded as a not-deposited amount', () => {
    const stmt = build([entry({ tds_amount_paise: 0 })]);
    expect(stmt.totals.tdsDeductedPaise).toBe(0);
    expect(stmt.totals.tdsNotDepositedPaise).toBe(100000);
    expect(stmt.totals.amountPaidPaise).toBe(1000000);
  });

  it('never nets an over-deduction against another payee', () => {
    // Vendor A over-deducted by 500 paise, vendor B under-deducted by 500.
    const stmt = build([
      entry({ recipient_tan: 'AAAAA0000A', tds_amount_paise: 100500 }),
      entry({ recipient_tan: 'BBBBB0000B', tds_amount_paise: 99500 }),
    ]);
    expect(stmt.totals.tdsNotDepositedPaise).toBe(500);
    expect(stmt.annexureB.find((r) => r.deducteePan === 'AAAAA0000A').tdsNotDepositedPaise).toBe(0);
    expect(stmt.annexureB.find((r) => r.deducteePan === 'BBBBB0000B').tdsNotDepositedPaise).toBe(500);
  });
});

describe('panFromGstin', () => {
  it('returns characters 3-12 of a GSTIN', () => {
    expect(panFromGstin('27AAJPL1303G1Z8')).toBe('AAJPL1303G');
  });
  it('returns null when there is no GSTIN', () => {
    expect(panFromGstin(null)).toBeNull();
    expect(panFromGstin('not-a-gstin')).toBeNull();
  });
});

describe('CSV export', () => {
  it('quotes a payee name containing a comma and carries both annexures', () => {
    const csv = form26QCsv(build([entry({ recipient_name: 'Sharma, and Sons' })]));
    expect(csv).toContain('"Sharma, and Sons"');
    expect(csv).toContain('Annexure A');
    expect(csv).toContain('Annexure B');
    expect(csv).toContain('2025-26');
    expect(csv).toContain('Statement only');
  });
});
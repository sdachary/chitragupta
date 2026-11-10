// Form 26Q statement builder. NOT a filer.
//
// Owner decision 2026-10-04: Chitragupta builds the quarterly challan-wise
// (Annexure A) and deductee-wise (Annexure B) data a 26Q needs, exportable as
// JSON / CSV / print for the user to upload on the TRC portal. Uploading and
// filing there needs a portal login and a Digital Signature Certificate, so
// that is out of scope and nothing here should be described as filing.
//
// Integer paise throughout, like utils/tax.js. Every sum below is exact integer
// addition; the single conversion to rupees happens once, in the CSV/print
// writers. `amount` / `tds_amount` (rupee DECIMAL columns) are only read when
// the matching paise column is NULL, for rows written before the paise columns
// existed.

import { formatPaise, quarterDates, fyLabel, TDS_RATES } from './tax.js';

// Every 26Q row is TDS on a supply. Reasonable place to keep the field set in
// one constant: a tax pro can check it against the actual return without
// reading the loop.
export const ANNEXURE_A_FIELDS = [
  'serialNo',
  'sectionCode',
  'natureOfPayment',
  'paymentBankAccount',
  'challanDate',
  'challanNo',
  'bsrCode',
  'tdsDepositedPaise',
];

export const ANNEXURE_B_FIELDS = [
  'serialNo',
  'sectionCode',
  'natureOfPayment',
  'deducteePan',
  'deducteeName',
  'amountPaidPaise',
  'tdsDeductedPaise',
  'tdsNotDepositedPaise',
];

/**
 * Date an entry falls in, as a plain `YYYY-MM-DD`. `created_at` is a timestamptz
 * so it can arrive as `2025-06-30T18:30:00+05:30`; slicing the date out keeps the
 * comparison a string compare instead of a `new Date()` parse in the worker's TZ.
 * An entry with no usable date cannot be placed in a quarter, so it is dropped
 * from the statement and reported in `warnings` rather than silently misfiled.
 */
function entryDate(row) {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(row.created_at || ''));
  return m ? m[1] : null;
}

/** Paise, falling back to the rupee column for pre-paise rows. */
function paiseOf(row, paiseKey, rupeeKey) {
  const stored = row[paiseKey];
  if (stored != null && stored !== '') return Math.round(Number(stored));
  const rupees = row[rupeeKey];
  return rupees == null || rupees === '' ? 0 : Math.round(Number(rupees) * 100);
}

const labelFor = (sectionCode) => (TDS_RATES[sectionCode] || TDS_RATES.other).label;

/** Empty accumulator. Every sum is paise. */
function bucket() {
  return {
    amountPaidPaise: 0,
    tdsDeductedPaise: 0,
    tdsNotDepositedPaise: 0,
    entries: 0,
    deductees: new Map(), // PAN/TAN -> per-payee accumulator (Annexure B)
    receipts: new Map(), // certificate_no -> per-receipt accumulator (Annexure A)
  };
}

/**
 * What was deductible on this entry. `amount_paise` is the GST-exclusive value of
 * the supply, the s.2(7) base, and `tds_rate` is the rate actually charged after
 * any threshold reduction — so a legitimate reduced-rate entry yields zero here
 * rather than being flagged as a shortfall. Integer math: `(paise * rate) / 100`
 * is exact, where `0.145 * 10 / 100` rounds to the wrong paisa.
 */
function duePaise(amountPaidPaise, ratePercent) {
  return Math.round((amountPaidPaise * ratePercent) / 100);
}

/**
 * Build the 26Q statement for one financial quarter.
 *
 * @param {object[]} rows      tds_tracking rows for the requesting organization
 *                             (the caller MUST scope them; this never filters by org).
 * @param {object}   opts
 * @param {number}   opts.fyStartYear  Year the FY begins in: 2025 -> 2025-26.
 * @param {number}   opts.quarter      1..4, Apr-Jun .. Jan-Mar.
 * @param {object}   [opts.deductor]   { name, pan }
 */
/** Stage 1 — bucket quarter-filtered rows per section, with data warnings. */
function accumulateForm26QRows(rows, start, end) {
  const sections = new Map();
  const warnings = [];
  const noPan = new Set();
  let undated = 0;

  for (const row of rows || []) {
    const date = entryDate(row);
    if (!date) { undated++; continue; }
    if (date < start || date > end) continue;

    const sectionCode = row.section_code || 'other';
    const section = sections.get(sectionCode) || bucket();
    sections.set(sectionCode, section);

    const pan = String(row.recipient_tan || '').trim().toUpperCase();
    const name = String(row.recipient_name || '').trim();
    if (!pan) noPan.add(name || 'unnamed payee');

    const amountPaidPaise = paiseOf(row, 'amount_paise', 'amount');
    const tdsDeductedPaise = paiseOf(row, 'tds_amount_paise', 'tds_amount');
    const ratePercent = Number(row.tds_rate ?? TDS_RATES[sectionCode]?.rate ?? 0);
    // Deductible-but-not-deposited: what was due at the rate charged, less what
    // was actually deducted. Non-negative by construction — an over-deduction is
    // a credit, not a shortfall, and must not be netted against another payee's
    // under-deduction.
    const tdsNotDepositedPaise = Math.max(duePaise(amountPaidPaise, ratePercent) - tdsDeductedPaise, 0);

    const receiptNo = String(row.certificate_no || '').trim();
    // Certificate number is the receipt identifier we store. It can be empty, in
    // which case the entry falls into the 'no receipt recorded' bucket rather
    // than being dropped.
    const receiptKey = receiptNo || '(no receipt recorded)';
    const receipt = section.receipts.get(receiptKey)
      || { receiptNo, paymentBankAccount: null, challanDate: null, bsrCode: null, tdsDepositedPaise: 0, entries: 0 };
    receipt.tdsDepositedPaise += tdsDeductedPaise;
    receipt.entries++;
    section.receipts.set(receiptKey, receipt);

    const payee = section.deductees.get(pan)
      || { deducteePan: pan, deducteeName: name, amountPaidPaise: 0, tdsDeductedPaise: 0, tdsNotDepositedPaise: 0, entries: 0 };
    payee.deducteeName = payee.deducteeName || name;
    payee.amountPaidPaise += amountPaidPaise;
    payee.tdsDeductedPaise += tdsDeductedPaise;
    payee.tdsNotDepositedPaise += tdsNotDepositedPaise;
    payee.entries++;
    section.deductees.set(pan, payee);

    section.amountPaidPaise += amountPaidPaise;
    section.tdsDeductedPaise += tdsDeductedPaise;
    section.tdsNotDepositedPaise += tdsNotDepositedPaise;
    section.entries++;

    // The threshold reason is only in `notes` (tds.js writes it there), so surface
    // it instead of leaving the reader to guess why a rate looks low.
    if (row.notes) warnings.push(`${sectionCode} ${pan || name}: ${row.notes}`);
  }

  if (undated) warnings.push(`${undated} entr${undated === 1 ? 'y has' : 'ies have'} no creation date and could not be placed in a quarter.`);
  if (noPan.size) warnings.push(`No PAN/TAN recorded for ${[...noPan].join(', ')}. Form 26Q identifies deductees by PAN, so these entries will not match on the portal.`);

  return { sections, warnings };
}

/** Stage 2 — flatten per-section buckets into sorted Annexure A/B rows + totals. */
function emitForm26QAnnexures(sections) {
  const annexureA = [];
  const annexureB = [];
  const totals = { amountPaidPaise: 0, tdsDeductedPaise: 0, tdsNotDepositedPaise: 0, entries: 0 };

  const bySection = [...sections.entries()].sort(([a], [b]) => a.localeCompare(b));
  for (const [sectionCode, acc] of bySection) {
    const natureOfPayment = labelFor(sectionCode);
    totals.amountPaidPaise += acc.amountPaidPaise;
    totals.tdsDeductedPaise += acc.tdsDeductedPaise;
    totals.tdsNotDepositedPaise += acc.tdsNotDepositedPaise;
    totals.entries += acc.entries;

    let serial = 0;
    // A 26Q is filed per section: every annexure row below carries its section.
    for (const receipt of [...acc.receipts.values()].sort((a, b) => a.receiptNo.localeCompare(b.receiptNo))) {
      annexureA.push({
        serialNo: ++serial,
        sectionCode,
        natureOfPayment,
        paymentBankAccount: receipt.paymentBankAccount,
        challanDate: receipt.challanDate,
        challanNo: receipt.receiptNo || null,
        bsrCode: receipt.bsrCode,
        tdsDepositedPaise: receipt.tdsDepositedPaise,
      });
    }

    serial = 0;
    for (const payee of [...acc.deductees.values()].sort((a, b) => a.deducteePan.localeCompare(b.deducteePan))) {
      annexureB.push({
        serialNo: ++serial,
        sectionCode,
        natureOfPayment,
        deducteePan: payee.deducteePan || null,
        deducteeName: payee.deducteeName,
        amountPaidPaise: payee.amountPaidPaise,
        tdsDeductedPaise: payee.tdsDeductedPaise,
        tdsNotDepositedPaise: payee.tdsNotDepositedPaise,
      });
    }
  }

  return { annexureA, annexureB, totals };
}

export function buildForm26Q(rows, { fyStartYear, quarter, deductor = {} } = {}) {
  const { start, end } = quarterDates(quarter, fyStartYear);

  const { sections, warnings } = accumulateForm26QRows(rows || [], start, end);

  // The two structural gaps, stated in the output rather than only in a source
  // comment. Both are properties of the schema, not of this quarter's data, so
  // they are always true — which means they belong in the document the user
  // takes to their CA, not in a conditional.
  warnings.push(
    'Annexure A is grouped on the certificate number you typed, not on a bank challan. '
    + 'Challan date, BSR code and payment bank account are blank because Chitragupta '
    + 'does not store challans. Fill these from your bank or TRC challan receipts before filing.',
  );
  warnings.push(
    'Entries are placed in a quarter by the date the TDS record was created, not by the '
    + 'date of the underlying payment. A deduction recorded after a quarter closes will '
    + 'land in the wrong quarter — check entries dated near a quarter boundary.',
  );

  const { annexureA, annexureB, totals } = emitForm26QAnnexures(sections);

  return {
    form: '26Q',
    statementType: 'statement',
    generatedAt: new Date().toISOString(),
    deductor: { name: deductor.name || null, pan: deductor.pan || null },
    period: { fy: fyLabel(fyStartYear), fyStartYear, quarter, startDate: start, endDate: end },
    fields: { annexureA: ANNEXURE_A_FIELDS, annexureB: ANNEXURE_B_FIELDS },
    annexureA,
    annexureB,
    totals,
    warnings,
  };
}

// --- CSV ------------------------------------------------------------------

/** RFC 4180 quoting. Indian payee names contain commas ("Sharma, and Sons"). */
function csvCell(value) {
  const s = value == null ? '' : String(value);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const csvRow = (cells) => cells.map(csvCell).join(',');
const inr = (paise) => formatPaise(paise);

/**
 * Both annexures in one file. Column order matches ANNEXURE_A/B_FIELDS; the
 * caller renames the headers to portal wording if the TRC layout ever changes.
 */
export function form26QCsv(statement) {
  const s = statement;
  const lines = [
    csvRow(['Form 26Q', s.period.fy, `Q${s.period.quarter}`, s.period.startDate, s.period.endDate]),
    csvRow(['Deductor PAN', s.deductor.pan || 'NOT RECORDED']),
    csvRow(['Deductor Name', s.deductor.name || 'NOT RECORDED']),
    csvRow(['Generated At', s.generatedAt]),
    '',
    csvRow(['Annexure A — payment-wise']),
    csvRow(['Section', 'Nature', 'Challan / Certificate No', 'Payment Bank', 'Challan Date', 'BSR Code', 'TDS Deposited (INR)']),
  ];
  for (const r of s.annexureA) {
    lines.push(csvRow([r.sectionCode, r.natureOfPayment, r.challanNo, r.paymentBankAccount, r.challanDate, r.bsrCode, inr(r.tdsDepositedPaise)]));
  }
  lines.push(csvRow(['Total', '', '', '', '', '', inr(s.totals.tdsDeductedPaise)]));

  lines.push('', csvRow(['Annexure B — deductee-wise']));
  lines.push(csvRow(['Section', 'Nature', 'Deductee PAN', 'Deductee Name', 'Amount Paid (INR)', 'TDS Deducted (INR)', 'TDS Not Deposited (INR)']));
  for (const r of s.annexureB) {
    lines.push(csvRow([r.sectionCode, r.natureOfPayment, r.deducteePan, r.deducteeName, inr(r.amountPaidPaise), inr(r.tdsDeductedPaise), inr(r.tdsNotDepositedPaise)]));
  }
  lines.push(csvRow(['Total', '', '', '', inr(s.totals.amountPaidPaise), inr(s.totals.tdsDeductedPaise), inr(s.totals.tdsNotDepositedPaise)]));

  if (s.warnings.length) {
    lines.push('', csvRow(['Warnings']));
    for (const w of s.warnings) lines.push(csvRow([w]));
  }
  lines.push('', csvRow(['Statement only. This file is not filed with the TRC by Chitragupta.']));
  return lines.join('\n');
}

// --- Print ---------------------------------------------------------------

const escapeHtml = (s) => String(s ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

/**
 * Self-contained printable page. Server-rendered rather than a new dashboard
 * view: the layout is a fixed table, so a print stylesheet on a page with no
 * chrome is the whole feature.
 */
export function form26QHtml(statement) {
  const s = statement;
  const table = (headers, rows) => `
    <table>
      <thead><tr>${headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead>
      <tbody>${rows.length ? rows.map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`).join('')
        : `<tr><td colspan="${headers.length}">No entries in this period.</td></tr>`}</tbody>
    </table>`;

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<title>Form 26Q statement — ${escapeHtml(s.period.fy)} Q${s.period.quarter}</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 2rem; color: #111; }
  h1 { font-size: 1.25rem; margin: 0 0 .25rem; }
  .meta { font-size: .85rem; margin-bottom: 1.5rem; }
  h2 { font-size: 1rem; margin: 2rem 0 .5rem; }
  table { border-collapse: collapse; width: 100%; font-size: .8rem; }
  th, td { border: 1px solid #999; padding: .35rem .5rem; text-align: left; }
  th { background: #f0f0f0; }
  td.num, th.num { text-align: right; }
  .note { font-size: .8rem; margin-top: 2rem; border-top: 1px solid #999; padding-top: .75rem; }
  @media print { .note { page-break-inside: avoid; } }
</style></head>
<body>
<h1>Form 26Q statement — Q${s.period.quarter}, FY ${escapeHtml(s.period.fy)}</h1>
<p class="meta">
  Deductor PAN: ${escapeHtml(s.deductor.pan || 'NOT RECORDED')} &middot;
  Period: ${s.period.startDate} to ${s.period.endDate} &middot;
  Generated ${escapeHtml(s.generatedAt)}
</p>
<h2>Annexure A — payment-wise</h2>
${table(['#', 'Section', 'Nature', 'Challan / Certificate No', 'Payment Bank', 'Challan Date', 'BSR Code', 'TDS deposited'],
    s.annexureA.map((r) => [r.serialNo, r.sectionCode, r.natureOfPayment, r.challanNo, r.paymentBankAccount, r.challanDate, r.bsrCode, inr(r.tdsDepositedPaise)]))}
<h2>Annexure B — deductee-wise</h2>
${table(['#', 'Section', 'Nature', 'Deductee PAN', 'Deductee Name', 'Amount paid', 'TDS deducted', 'TDS not deposited'],
    s.annexureB.map((r) => [r.serialNo, r.sectionCode, r.natureOfPayment, r.deducteePan, r.deducteeName, inr(r.amountPaidPaise), inr(r.tdsDeductedPaise), inr(r.tdsNotDepositedPaise)]))}
<div class="note">
  <p><strong>Statement only.</strong> Chitragupta generated this statement; it has not been filed with the TRC.</p>
  ${s.warnings.length ? `<ul>${s.warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join('')}</ul>` : ''}
</div>
</body></html>`;
}
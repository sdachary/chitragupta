# Chitragupta — User Guide

Chitragupta is a complete GST billing, inventory, and compliance platform for Indian businesses — from jewellery shops to trading firms and service providers. It combines transaction management, live inventory, partner settlements, GST/TDS compliance, e-Invoice/e-Way Bill, and automated reporting in one clean ledger. Access entirely through your web browser; install as a PWA for offline access.

---

## Getting Started

### Creating Your Account

1. Go to the Chitragupta URL in your web browser.
2. Click **Sign Up** and enter your email, password, and business name.
3. You are automatically set as the **OWNER** of a new organization.
4. Your organization starts on a **14-day trial** (or 25 transactions/day — whichever comes first). The count resets at midnight IST.
5. No card is needed to start. The trial begins when you verify your email address.
6. Choose your **business vertical** at signup (Jewellery, Trading, Services) — GST rates, HSN codes, invoice formats, and reports auto-configure.

### Logging In

1. Go to the login page and enter your email and password.
2. After successful login, you see the dashboard with live charts, low-stock alerts, and recent activity.
3. If you enabled 2FA (Settings → Two-Factor Authentication), enter the 6-digit code from your authenticator app.
4. For phone-based login, enable **Phone OTP** (Settings → Phone Verification) and enter the SMS code.

### Browser Requirements

- Chrome, Firefox, Edge, or Safari (latest version).
- Internet connection required for sync; cached data available offline via PWA.
- Works on mobile, tablet, desktop — same khata everywhere.

---

## Key Features

### Transaction & Billing
- **GST Billing** — Per-line tax slabs (0–28%), CGST/SGST within state, IGST inter-state. Auto-rounding to whole rupee.
- **Invoice Generation** — Professional PDF invoices with your logo, GSTIN, HSN/SAC, QR code. Download/email/print.
- **Transaction Types** — Sales, Purchases, Expenses, Investments, Withdrawals. Custom dates, categories, notes.
- **Batch CSV Import** — Import up to 10,000 rows (Settings → CSV Import). Template downloads available.
- **Recurring Transactions** — Daily, weekly, monthly, yearly. Auto-generated on schedule.
- **Soft Delete** — Undo within 30 days. Audit trail preserved.

### Inventory (Jewellery & Trading Verticals)
- **Live Stock** — Real-time quantity updates on every sale/purchase.
- **Variants** — Jewellery: karat, weight, making charges, hallmark. Trading: batch/serial, multi-unit pricing.
- **Low-Stock Alerts** — Set reorder levels per item/variant. Flags on dashboard, notifications, and purchase workflow.
- **Stock Valuation** — FIFO-based valuation for jewellery gold rate integration.

### Partner & Settlement Management
- **Partners** — Add with ownership % (must total 100%). Silent partners (no portal access) or active (email invite).
- **Dual-Ledger Settlements** — Operational (daily expense sharing) + Profit/Withdrawal (capital earnings).
- **Auto-Settlement Schedules** — Weekly, monthly, quarterly. One-click checkpoint settlements (Quick Settle).
- **Multi-Party Profit Sharing** — Ownership splits auto-calculated. Settlement entries generated automatically.

### GST & TDS Compliance
- **GSTIN Validation** — Checksum + state code matching for correct intra/inter-state tax.
- **GSTR-1 / GSTR-3B** — JSON/CSV exports ready for portal upload.
- **TDS Sections** — 194C, 194H, 194I, 194J auto-calculated on purchases. Form 26Q/27Q exports.
- **HSN/SAC Master** — Default codes per service/item. Override per transaction.

### e-Invoice & e-Way Bill (Beta)
- **e-Invoice request** — One-click from the invoice screen. Auto-populates the invoice details from the bill.
- **e-Way Bill request** — From the same screen. Vehicle/transporter details.
- **Status tracking** — The Compliance page shows every request with its status: *requested*, *issued*, *cancelled* or *failed*.
- **No IRN yet.** The GST portal connection is not set up, so a request is recorded and nothing is issued: no IRN, no signed QR, no e-way bill number. The app says so rather than showing a number that no portal issued. Connecting the portal is on the roadmap.

### Reports & Analytics
- **Dashboard** — 5 live charts: sales trend, top items, party-wise, GST liability, stock health.
- **Sales/Purchase Ledger** — Filterable, exportable (Excel/CSV).
- **P&L Reports** — Monthly, quarterly, yearly with partner-wise breakdown.
- **Partner Summary YTD** — Capital, drawings, profit share, current balance.
- **Stock Summary** — Variant-wise quantity, valuation, reorder status.
- **Tax Summary** — GST slab-wise, TDS section-wise quarterly breakup.
- **Custom Reports** — Build with filters, save, schedule.

### Scheduled Reports (New)
- **Automate Delivery** — Set cron schedule (daily 9 AM, weekly Monday, monthly 1st, quarterly, yearly).
- **Report Types** — Sales Ledger, Purchase Ledger, GSTR-1, GSTR-3B, TDS 26Q/27Q, P&L, Stock Summary, Party Ledger.
- **History** — View all past generations with status (success/failed), download files, see errors.
- **In-App + Email** — Files stored securely, download from history.

### Webhooks (New)
- **Outgoing** — Configure endpoints (Settings → Webhooks) for events: invoice.created, payment.received, stock.low, settlement.completed, approval.requested, report.generated.
- **Security** — HMAC-SHA256 signatures, timestamp, delivery ID. Retry with exponential backoff (max 5 attempts).
- **Delivery Logs** — View all attempts, responses, errors. Manual retry available.
- **Incoming** — API endpoints for external systems to push data (webhook endpoints table).

### Approval Workflow (New)
- **Request Types** — Expense, Purchase Order, Payment, Journal Entry, Settlement.
- **Multi-Level** — Route to approvers based on amount/type. Full audit trail.
- **Actions** — Approve/Reject with notes. Email + in-app notifications.
- **Dashboard** — Filter by status (pending/approved/rejected), type, date range.

### Phone OTP & 2FA (New)
- **TOTP 2FA** — Settings → Two-Factor Auth. Scan QR with Google Authenticator, Authy, 1Password.
- **Phone OTP** — Settings → Phone Verification. SMS code for login/verification (Indian mobile format).
- **Backup Codes** — Generated on 2FA setup. Store securely.

### Audit & Data Control
- **Audit Log** — Every change logged (who, what, when). Filter by user, action, date, entity.
- **Full Backup** — Settings → Backup & Export. One-click JSON/Excel export of all tables.
- **Data Portability** — Export anytime. Cancel subscription → read-only + export access retained.

---

## Common Tasks

### 1. Record a Sale / Purchase / Expense

1. Click **+ New Transaction** in top header (or press `Ctrl+N`).
2. Select type: **Sale**, **Purchase**, **Expense**, **Investment**, **Withdrawal**.
3. Fill amount, date, description, category/service. For sales: customer, GSTIN auto-validates.
4. Jewellery: select variant (karat/weight/making). Trading: batch/serial if applicable.
5. Click **Save** — updates dashboard, inventory, partner balances instantly.
6. For Sales: click **Invoice** action → Generate PDF → Download/Email.

### 2. Add a Partner & Set Ownership

1. Go to **Partners** from navigation.
2. Click **Add Partner**.
3. Enter name, ownership %. Choose **Active** (email invite) or **Silent** (no portal).
4. Ownership % across all partners must total 100% (validated before save).

### 3. Run a Settlement

1. Go to **Settlements**.
2. Click **Calculate Balances** — view operational + profit ledgers.
3. Click **Run Settlement** — clears balances, creates settlement entries.
4. Or **Quick Settle** for immediate partner-to-partner.
5. Automate: **Auto-Settlement Schedule** (weekly/monthly/quarterly).

### 4. Generate GST or TDS Reports

1. Go to **Tax & Compliance** → **GST Settings**. Configure GSTIN, default HSN/SAC.
2. **GSTR-1/3B**: Click **Export** → JSON/CSV for portal upload.
3. **TDS**: Record deductions under section (194C/194H/194I/194J). Export Form 26Q/27Q.
4. **Tax Summary**: Quarterly slab-wise GST + section-wise TDS breakup.

### 5. Create & Send an Invoice

1. Go to **Transactions** → find the sale.
2. Click **Invoice** action on that row.
3. Review auto-populated invoice (business details, GSTIN, line items, tax summary).
4. Click **Generate Invoice** → assigns invoice number.
5. Download **PDF** to share with client.

### 6. Generate e-Invoice / e-Way Bill (Beta)

1. From the invoice screen: click **Record e-invoice request** or **Generate e-Way Bill**.
2. Fill transport details (vehicle # required for e-Way Bill).
3. The request is recorded against the bill, carrying the bill's own invoice number.
4. The GST portal is not connected yet, so no IRN, signed QR or e-way bill number comes back — the row stays **requested**. View every request and its status on the **Compliance** page.
5. When the portal is connected, asking again re-uses the same request row, and an IRN that has been issued can be cancelled from the Compliance page (within 24 hours).

### 7. Set Up Scheduled Reports

1. Go to **Reports → Scheduled Reports**.
2. Click **Create Schedule** → name, type, cron (presets: daily 9AM, weekly Mon, monthly 1st, quarterly, yearly).
3. Active toggle. View history: success/failed, download files, error details.

### 8. Configure Webhooks

1. Go to **Settings → Webhooks** (or Compliance → Webhooks).
2. Click **Create Endpoint** → URL, select events, save. Secret auto-generated.
3. Test: click **Send Test Payload**. View delivery logs, retry failed.
4. Rotate secret anytime. HMAC-SHA256 verification documented.

### 9. Create Approval Request

1. Go to **Approvals** → **New Request**.
2. Select type (Expense/Purchase/Payment/Journal/Settlement).
3. Fill amount, description, attach files. System routes to approvers.
4. Approvers: view in **Approvals**, click **Approve/Reject** with notes.

### 10. Enable Phone OTP / 2FA

1. Settings → **Two-Factor Auth** → Begin Setup → Scan QR → Enter 6-digit code → Verify.
2. Settings → **Phone Verification** → Send OTP → Enter SMS code → Verified.
3. Backup codes shown on 2FA setup — store securely.

---

## Keyboard Shortcuts

| Shortcut | Action |
|----------|--------|
| `Ctrl+N` | New transaction |
| `Ctrl+F` | Focus search |
| `Escape` | Close modal |
| `Ctrl+K` | Command palette (quick navigation) |

---

## Subscription Plans

| Plan | Monthly | Annual | Transactions | Members | Key Features |
|------|---------|--------|--------------|---------|--------------|
| **Trial** | ₹0 | ₹0 | 25/day for 14 days | 2 | GST billing, inventory, CSV import, reports, e-Invoice/e-Way Bill (Beta) |
| **Paid** | ₹999 | ₹9,999 | Unlimited | Unlimited | Everything in Trial + TDS, API access, webhooks, scheduled reports, approval workflow, priority support |

Both prices include 18% GST. Annual = 10 months paid + 2 months free. One-time payment for the year.

Check current plan: **Settings → Subscription & Plan**.

---

## Vertical-Specific Features

| Feature | Jewellery (Default) | Trading/Wholesale | Services/Professional |
|---------|---------------------|-------------------|----------------------|
| Variants | Karat, weight, making, hallmark | Batch/serial, multi-unit | Time-based, retainer |
| Stock Valuation | FIFO + gold rate | FIFO | N/A |
| Old Gold Exchange | ✓ | | |
| Salesman Commission | | ✓ | |
| Godown-wise Stock | | ✓ | |
| Project-wise P&L | | | ✓ |
| GSTR-1 Services | | | ✓ |

Choose vertical at signup — auto-configures GST rates, HSN, invoice format, reports.

---

## Troubleshooting

| Issue | Likely Cause | Solution |
|-------|--------------|----------|
| Cannot log in | Wrong email/password | Use **Forgot Password** link to reset. |
| Session expired | 30 min inactivity | Log in again. Open transactions saved as drafts. |
| Ownership won't save | Percentages don't total 100% | Adjust to sum exactly 100%. |
| Settlement amounts wrong | Silent partner in operational calc | Check Settings → Silent Partner toggle. Silent partners excluded from expense sharing. |
| Trial ended | 14 days or 25 records/day | Subscribe from Settings → Subscription. No auto-charge. |
| 2FA code not working | Time sync issue | Ensure phone clock = automatic network time. |
| Phone OTP not received | SMS delay / wrong number | Verify Indian mobile format (10 digits, starts 6-9). Resend after 60s. |
| CSV import fails | File format mismatch | Download template from import dialog. Check headers, date format (YYYY-MM-DD), amounts in paise. |
| e-Invoice fails | GST portal / IRN error | Check GSTIN validity, internet. Retry or cancel within 24h. |
| Webhook not delivered | Endpoint down / signature mismatch | Check delivery logs. Verify HMAC-SHA256. Rotate secret if needed. |
| Scheduled report failed | Query error / timeout | Check history for error details. Simplify report type or reduce date range. |

---

## Support

- **In-App Help**: Settings → Help for guided tours.
- **Account/Billing**: Contact organization owner (admin).
- **Technical Support** (Paid plan): Help button in header → submit ticket.
- **API Docs** (Paid plan): `/docs` (Swagger), `/scalar` (Scalar), `/openapi.json` (raw spec).
- **Email**: hello@vayalabs.in (1 business day, paid customers prioritized).

---

## Data Ownership & Privacy

- **Your Data, Your Control** — Export all tables (JSON/Excel) anytime from Settings → Backup.
- **No Lock-in** — Cancel subscription → account goes read-only, but all data remains readable and exportable.
- **DPDP Compliant** — Consent management at signup. Withdraw consent via Settings → Privacy.
- **Encryption** — TLS 1.3 in transit, AES-256 at rest (hosted DB).
- **Retention** — Your data, your rules. We don't delete on cancellation.

## Common Tasks

### 1. Record an Income or Expense

1. Click **+ New Transaction** in the top header (or press `Ctrl+N`).
2. Select the type: **Income**, **Expense**, **Investment**, or **Withdrawal**.
3. Fill in the amount, date, description, and category/service.
4. For income transactions, you can split revenue and cost amounts if using Silent Partner mode.
5. Optionally, use the **Handshake** icon to assign the transaction to specific partners.
6. Click **Save**. The transaction appears immediately in the list and updates the dashboard.

### 2. Add a Partner & Set Ownership

1. Go to **Partners & Split** from the navigation.
2. Click **Add Partner**.
3. Enter the partner's name and ownership percentage.
4. To invite an active partner, choose **Invite by Email** — they will receive a portal access invitation.
5. For passive investors, add them as a **Silent Partner** (no portal access needed).
6. Ownership percentages across all partners must total exactly 100%. The system validates this before saving.

### 3. Run a Settlement

1. Go to **Settlements** from the navigation.
2. Click **Calculate Balances** to see current outstanding amounts between partners.
3. Review the operational ledger (daily expense sharing) and profit/withdrawal ledger (capital earnings).
4. Click **Run Settlement** to execute the settlement and clear balances.
5. Use **Quick Settle** for immediate checkpoint settlements between specific partners.
6. To automate, set up an **Auto-Settlement Schedule** (e.g., weekly, monthly) from the same page.

### 4. Generate GST or TDS Reports

1. Go to **Tax & Compliance** from the navigation.
2. In **GST Settings**, configure your business GSTIN and default HSN/SAC codes per service.
3. To generate GSTR-1 or GSTR-3B, click **Export** and choose JSON or CSV format.
4. For TDS, go to the **TDS** tab, record deductions under the appropriate section.
5. View the **Tax Summary** for a quarterly breakup of all tax liabilities.

### 5. Create & Send an Invoice

1. Go to **Transactions** and find the sale/service transaction you want to invoice.
2. Click the **Invoice** action button on that row.
3. Review the auto-populated invoice with your business details, GSTIN, and line items.
4. Click **Generate Invoice** — the system assigns an invoice number.
5. Download the invoice as a **PDF** to share with your client.

---

## Keyboard Shortcuts

| Shortcut | Action |
|----------|--------|
| `Ctrl+N` | New transaction |
| `Ctrl+F` | Focus search |
| `Escape` | Close modal |

---

## Subscription Plans

| Plan | Monthly | Annual | Transactions | Members | Features |
|------|---------|--------|-------------|---------|----------|
| **Trial** | ₹0 | ₹0 | 25 a day, for 14 days | 2 | Reports, CSV Import, GST |
| **Paid** | ₹999 | ₹9,999 | Unlimited | Unlimited | Everything in Trial, TDS, Priority Support |

Both prices include 18% GST. The annual plan is **₹9,999 for twelve months —
ten paid, two free**. It is a one-time payment for the whole year, not a
monthly charge that stops and starts.

Check your current plan and usage under **Settings** → **Subscription & Plan**.

---

## Troubleshooting

| Issue | Likely Cause | Solution |
|-------|--------------|----------|
| Cannot log in | Wrong email/password | Use the **Forgot Password** link to reset. |
| Session expired | 30 min inactivity | Log in again. Open transactions are saved as drafts. |
| Ownership won't save | Percentages don't total 100% | Adjust partner percentages to sum to exactly 100%. |
| Settlement amounts look wrong | Silent partner included in operational calc | Check Settings for the Silent Partner toggle. Silent partners are excluded from expense sharing. |
| Trial ended | 14 days, or 25 records a day — whichever came first | Subscribe from Settings → Subscription. Nothing was auto-charged. |
| 2FA code not working | Time sync issue | Ensure your phone's clock is set to automatic network time. |
| CSV import fails | File format mismatch | Ensure your CSV has the correct column headers. Download the template from the import dialog. |

---

## Support

- Check **Settings** → **Help** for in-app guidance.
- For account or billing issues, contact the organization owner.
- For technical support on the paid plan, use the **Help** button in the header to submit a ticket.
- API users on the paid plan can refer to the API documentation at the `/api/docs` endpoint.

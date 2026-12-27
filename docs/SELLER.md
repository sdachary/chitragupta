# The seller of record — Vayalabs

Every subscription invoice, for every product, is issued by **Vayalabs**. Not by
Chitragupta, not by Chitragupta, not by the merchant. One seller, one row.

## Where it lives

`chitragupta.seller_config` — a singleton table. The unique index on a constant
(`seller_config_singleton`) is what makes it a singleton: a second row fails
the insert rather than silently making every invoice pick an arbitrary seller.

| Column | Now | Meaning |
|---|---|---|
| `legal_name` | `Vayalabs` | The name printed on the invoice |
| `gstin` | `NULL` | Empty until registration |
| `state_code` | `21` | **Odisha**, not Karnataka |
| `tax_mode` | `none` | `none` = Bill of Supply, `inclusive` = Tax Invoice |
| `sac_code` | `998314` | SAC for the service — **to confirm with the CA at registration** |
| `invoice_prefix` | `VAY` | Prefix of the invoice number |
| `address`, `email` | partial | Filled in at registration |

## The two tax modes

### `none` — before GST registration

Vayalabs is not GST-registered. The invoice is a **Bill of Supply**: the gross
is the whole amount, there are no tax columns, and there is no GSTIN on the
document. Nothing is estimated and nothing is claimed.

This is the mode the product ships with, and it stays the mode through the
February test period. No real payment is taken until registration lands.

### `inclusive` — after GST registration

The prices are gross. ₹999 is what the customer pays, and the 18% is already
inside that number. So the tax is **carved back out**:

| | Monthly ₹999 | Annual ₹9,999 |
|---|---|---|
| Taxable value | ₹846.61 | ₹8,473.73 |
| GST (18%) | ₹152.39 | ₹1,525.27 |
| **Customer pays** | **₹999.00** | **₹9,999.00** |

The carve-out is `splitInclusiveTax` in `public/modules/utils/tax.js`: the
taxable value is rounded, and the tax is **whatever is left of the gross**.
Computing the tax separately from the taxable value lands a paisa apart from
what the customer was charged, so it is never done that way.

## Place of supply

The customer's GSTIN state, when they have one. A B2C buyer with no GSTIN is
supplied from the seller's own state — Odisha — so it is **CGST 9% + SGST 9%**,
not IGST.

| Customer | Tax |
|---|---|
| No GSTIN (B2C) | CGST 9% + SGST 9% |
| GSTIN in Odisha (21) | CGST 9% + SGST 9% |
| GSTIN anywhere else | IGST 18% |

## What the customer sees

An approved payment request carries the invoice. The merchant fetches it from:

```
GET /api/v1/organizations/:org_id/subscription/invoice/:requestId
```

which returns the seller, the buyer, the place of supply, the SAC code, the
taxable value, the tax lines and the total. The invoice is issued **before**
the paid tier is activated: a customer who has paid must never be left without
the document that proves it.

## Invoice numbers

`chitragupta.next_seller_invoice_number()` allocates `VAY/<FY>/<000001>` from a
Postgres sequence, so two approvals in the same second cannot land on the same
number and the counter does not depend on the application.

## Flipping to `inclusive`

When registration lands:

```sql
UPDATE chitragupta.seller_config
   SET gstin = '...',
       state_code = '21',
       tax_mode = 'inclusive',
       address = '...',
       email = '...',
       updated_at = now();
```

The row is read fresh on every invoice, not cached, so the flip takes effect on
the next approval with no deploy.

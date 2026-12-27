'use client'

interface InvoiceData {
  invoice_number: string
  created_at: string
  customer_name: string
  customer_gstin?: string
  customer_pan?: string
  customer_phone?: string
  mode: string
  items: Array<{
    /** Already composed by the caller, e.g. "Cotton Shirt — Blue / L — Lot LOT-22". */
    item_name: string
    quantity: number
    unit_price: number
    total_price: number
    gst_rate?: number
    hsn_code?: string
  }>
  total_amount: number
  tax_amount: number
  sgst_amount?: number
  cgst_amount?: number
  igst_amount?: number
  net_amount: number
  irn?: string
  acknum?: string
  shop_name?: string
  owner_name?: string
  address?: string
  gstin?: string
  payment_method?: string
}

export function buildInvoiceHtml(data: InvoiceData): string {
  const esc = (s: string | undefined) =>
    (s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
  const fmt = (n: number) => '₹' + n.toLocaleString('en-IN', { minimumFractionDigits: 2 })
  const itemsHtml = data.items.map((item, i) => `
    <tr>
      <td style="padding:4px 6px;border-bottom:1px solid #eee;font-size:11px;text-align:center">${i + 1}</td>
      <td style="padding:4px 6px;border-bottom:1px solid #eee;font-size:11px">
        ${esc(item.item_name)}${item.hsn_code ? `<span style="color:#999;margin-left:4px">(${esc(item.hsn_code)})</span>` : ''}
      </td>
      <td style="padding:4px 6px;border-bottom:1px solid #eee;font-size:11px;text-align:center">${item.quantity}</td>
      <td style="padding:4px 6px;border-bottom:1px solid #eee;font-size:11px;text-align:right">${fmt(item.unit_price)}</td>
      <td style="padding:4px 6px;border-bottom:1px solid #eee;font-size:11px;text-align:right">${item.gst_rate ? item.gst_rate + '%' : '-'}</td>
      <td style="padding:4px 6px;border-bottom:1px solid #eee;font-size:11px;text-align:right;font-weight:700">${fmt(item.total_price)}</td>
    </tr>
  `).join('')

  return `<!DOCTYPE html>
<html><head><title>Invoice ${esc(data.invoice_number)}</title>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  @page { margin: 12mm; }
  body { font-family: 'JetBrains Mono', 'Courier New', monospace; font-variant-numeric: tabular-nums; font-size: 12px; color: #111; max-width: 210mm; margin: auto; padding: 20px; }
  table { width: 100%; border-collapse: collapse; }
  tr, th, td { page-break-inside: avoid; }
  .header { display: flex; justify-content: space-between; margin-bottom: 20px; }
  .bill-info { border-top: 2px solid #333; border-bottom: 2px solid #333; padding: 8px 0; margin-bottom: 16px; display: flex; justify-content: space-between; }
  .totals { width: 300px; margin-left: auto; page-break-inside: avoid; }
  .totals table { width: 100%; }
  .totals .row { display:flex; justify-content:space-between; padding:2px 0; }
  .footer { border-top: 1px solid #ccc; margin-top: 20px; padding-top: 8px; text-align: center; font-size: 9px; color: #999; text-transform: uppercase; letter-spacing: 2px; }
  .text-right { text-align: right; }
  .text-center { text-align: center; }
  .font-bold { font-weight: 700; }
  .text-lg { font-size: 18px; }
  .text-sm { font-size: 11px; }
  .text-xs { font-size: 9px; }
  .text-gray { color: #666; }
  .uppercase { text-transform: uppercase; }
  .tracking-widest { letter-spacing: 2px; }
  .mb-2 { margin-bottom: 8px; }
  .mt-2 { margin-top: 8px; }
  .border-t { border-top: 1px solid #ccc; }
  .pt-1 { padding-top: 4px; }
  .pt-2 { padding-top: 8px; }
  @media print { body { padding: 0; } }
</style></head><body>
<div class="header">
  <div>
    <div class="text-lg font-bold uppercase tracking-widest">${esc(data.shop_name || 'Chitragupta')}</div>
    <div class="text-sm text-gray mt-1">${esc(data.owner_name)}</div>
    <div class="text-sm text-gray">${esc(data.address)}</div>
    ${data.gstin ? `<div class="text-sm text-gray">GSTIN: ${esc(data.gstin)}</div>` : ''}
  </div>
  <div class="text-right">
    <div class="text-lg font-bold uppercase tracking-widest">${esc(data.mode)}</div>
    <div class="text-sm text-gray mt-1">#${esc(data.invoice_number)}</div>
    <div class="text-sm text-gray">${new Date(data.created_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</div>
  </div>
</div>
<div class="bill-info">
  <div>
    <div class="text-xs uppercase tracking-widest text-gray">Bill To</div>
    <div class="font-bold mt-1">${esc(data.customer_name)}</div>
    ${data.customer_phone ? `<div class="text-sm text-gray">${esc(data.customer_phone)}</div>` : ''}
    ${data.customer_gstin ? `<div class="text-sm text-gray">GSTIN: ${esc(data.customer_gstin)}</div>` : ''}
  </div>
  <div class="text-right">
    <div class="text-xs uppercase tracking-widest text-gray">Payment</div>
    <div class="font-bold mt-1">${esc(data.payment_method || 'Credit')}</div>
  </div>
</div>
<table>
  <thead><tr style="border-bottom:2px solid #333">
    <th class="text-xs uppercase tracking-widest text-gray" style="text-align:center;padding:4px 6px">#</th>
    <th class="text-xs uppercase tracking-widest text-gray" style="text-align:left;padding:4px 6px">Item</th>
    <th class="text-xs uppercase tracking-widest text-gray" style="text-align:center;padding:4px 6px">Qty</th>
    <th class="text-xs uppercase tracking-widest text-gray" style="text-align:right;padding:4px 6px">Rate</th>
    <th class="text-xs uppercase tracking-widest text-gray" style="text-align:right;padding:4px 6px">GST</th>
    <th class="text-xs uppercase tracking-widest text-gray" style="text-align:right;padding:4px 6px">Amount</th>
  </tr></thead>
  <tbody>${itemsHtml}</tbody>
</table>
<div class="totals mt-2">
  <div class="row"><span class="text-gray">Subtotal</span><span>${fmt(data.total_amount)}</span></div>
  ${data.sgst_amount ? `<div class="row"><span class="text-gray">SGST</span><span>${fmt(data.sgst_amount)}</span></div>` : ''}
  ${data.cgst_amount ? `<div class="row"><span class="text-gray">CGST</span><span>${fmt(data.cgst_amount)}</span></div>` : ''}
  ${data.igst_amount ? `<div class="row"><span class="text-gray">IGST</span><span>${fmt(data.igst_amount)}</span></div>` : ''}
  <div style="display:flex;justify-content:space-between;font-weight:700;border-top:1px solid #ccc;padding-top:4px">
    <span>Total</span><span>${fmt(data.net_amount)}</span>
  </div>
</div>
${data.irn ? `<div class="border-t pt-2 mt-2 text-xs text-gray">IRN: ${esc(data.irn)}${data.acknum ? `<br>Ack No: ${esc(data.acknum)}` : ''}</div>` : ''}
<div class="footer">This is a computer-generated ${esc(data.mode.toLowerCase())}</div>
</body></html>`
}

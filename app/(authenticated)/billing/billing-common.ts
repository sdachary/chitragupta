export const BILLING_STEPS = ['Customer', 'Items', 'Review']

export type BillingMode = 'Estimation' | 'Bill' | 'GST Bill'

export interface BillingItem {
  id: string
  item_name: string
  hsn_code: string
  quantity: number
  unit_price: string | number
  gst_rate: number
  total_price: number
  // Variant / batch dimension. Empty string means "the plain item" — the same
  // thing every invoice line meant before variants existed, so a merchant who
  // never creates one keeps sending exactly the old payload.
  stock_id: string
  variant_id: string
  variant_label: string
  batch_id: string
  batch_label: string
  [key: string]: string | number
}

export interface Party {
  id: string
  name: string
  phone: string | null
  type: 'customer' | 'supplier'
}

export { validateWholeNumber, validatePrice } from "@/lib/validators";
export const PURCHASE_STEPS = ['Supplier', 'Items', 'Review']

export interface PurchaseItem {
  id: string
  item_name: string
  quantity: number
  purchase_price: string | number
  hsn_code: string
  gst_rate: number
  [key: string]: string | number
}

export interface Party {
  id: string
  name: string
  phone: string | null
  gstin: string | null
  pan: string | null
  type: 'customer' | 'supplier'
}

export interface APIResponse {
  error?: string
  [key: string]: unknown
}

export interface TdsResult {
  section: string
  rate: number
  amount: number
  taxable_amount: number
}

export { validateWholeNumber, validatePrice as validateCost } from "@/lib/validators";
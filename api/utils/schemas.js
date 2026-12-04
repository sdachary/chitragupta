import { z } from 'zod';

const passwordRule = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
  .regex(/[a-z]/, 'Password must contain at least one lowercase letter')
  .regex(/[0-9]/, 'Password must contain at least one number')
  .regex(/[^A-Za-z0-9]/, 'Password must contain at least one special character')

export const LoginSchema = z.object({
  email: z.string().email('Invalid email format'),
  password: z.string().min(1, 'Password is required')
});

export const SignupSchema = z.object({
  email: z.string().email('Invalid email format'),
  password: passwordRule,
  fullName: z.string().min(2, 'Name too short'),
  businessName: z.string().min(2, 'Business name too short').optional(),
  inviteCode: z.string().optional(),
  // Same optional-but-validated contract as RegisterSchema above.
  dateOfBirth: z.string().optional()
});

export const ForgotPasswordSchema = z.object({
  email: z.string().email('Invalid email format')
});

export const SwitchOrgSchema = z.object({
  organizationId: z.guid('Invalid organization ID')
});

export const InviteSchema = z.object({
  email: z.string().email('Invalid email format'),
  role: z.enum(['OWNER', 'ADMIN', 'MEMBER']).default('MEMBER'),
  memberName: z.string().min(1, 'Member name required')
});

export const OrganizationSchema = z.object({
  name: z.string().min(2, 'Organization name too short').optional(),
  settings: z.object({
    currency: z.string().default('INR'),
    timezone: z.string().default('Asia/Kolkata')
  }).optional()
});

export const OrganizationUpdateSchema = z.object({
  name: z.string().min(2).optional(),
  subscription_tier: z.enum(['FREE', 'PAID']).optional(),
  settings: z.object({
    currency: z.string(),
    timezone: z.string()
  }).optional(),
  status: z.enum(['active', 'suspended']).optional(),
  silent_partner_enabled: z.boolean().optional(),
  shop_enabled: z.boolean().optional()
});

// The shop profile: the workspace name, the caller's own membership row and
// the GST block. `merchant_profile` was left behind in the `bepara` schema by
// the 2026-11-29 fold, so these three live tables are the profile now.
export const ProfileSchema = z.object({
  shop_name: z.string().min(1, 'Shop name is required').max(160).optional(),
  owner_name: z.string().min(1, 'Owner name is required').max(160).optional(),
  email: z.string().email('Invalid email format').optional(),
  phone: z.string().max(20).optional(),
  gstin: z.string().max(20).optional(),
  business_name: z.string().max(160).optional(),
  address: z.string().max(400).optional(),
  state_code: z.string().max(4).optional(),
});

export const PartySchema = z.object({
  name: z.string().min(1, 'Party name is required').max(160),
  phone: z.string().max(20).nullable().optional(),
  gstin: z.string().max(20).nullable().optional(),
  pan: z.string().max(20).nullable().optional(),
  type: z.enum(['customer', 'supplier']),
});

export const StockSchema = z.object({
  item_name: z.string().min(1, 'Item name is required').max(160),
  category: z.string().max(80).nullable().optional(),
  unit: z.string().max(20).nullable().optional(),
  hsn_code: z.string().max(20).nullable().optional(),
  quantity: z.number().min(0, 'Quantity cannot be negative').optional(),
  min_stock_level: z.number().min(0, 'Reorder level cannot be negative').optional(),
  last_purchase_price: z.number().min(0).nullable().optional(),
  selling_price: z.number().min(0).nullable().optional(),
});

export const StockBatchSchema = z.object({
  batch_no: z.string().min(1, 'Batch number is required').max(80),
  expiry_date: z.string().nullable().optional(),
  quantity: z.number().min(0, 'Quantity cannot be negative'),
  purchase_price: z.number().min(0).nullable().optional(),
  variant_id: z.string().uuid().nullable().optional(),
});

export const StockVariantSchema = z.object({
  variant_name: z.string().min(1, 'Variant name is required').max(80),
  sku: z.string().max(80).nullable().optional(),
  selling_price: z.number().min(0).nullable().optional(),
  quantity: z.number().min(0).optional(),
  min_stock_level: z.number().min(0).optional(),
});

export const AdminSubscriptionSchema = z.object({
  tier: z.enum(['FREE', 'PAID']).optional(),
  status: z.enum(['active', 'suspended', 'past_due', 'canceled']).optional(),
  trial_days: z.number().int().min(0).max(365).optional(),
  reason: z.string().max(200).optional(),
});

export const BaseTransactionSchema = z.object({
  amount: z.number().positive('Amount must be positive').optional(),
  type: z.enum(['income', 'expense', 'investment', 'withdrawal', 'settlement']),
  description: z.string().max(500, 'Description too long').optional(),
  partner_id: z.guid().nullable().optional(),
  service_id: z.guid().nullable().optional(),
  hsn_sac_code: z.string().optional(),
  gst_rate: z.number().min(0).max(100).optional(),
  cgst_amount: z.number().min(0).optional(),
  sgst_amount: z.number().min(0).optional(),
  igst_amount: z.number().min(0).optional(),
  invoice_type: z.enum(['regular', 'bill_of_supply', 'export', 'sez', 'nil_rated', 'reverse_charge']).optional(),
  place_of_supply: z.string().optional(),
  customer_name: z.string().nullable().optional(),
  // The customer this entry is for (KAN-171). The name is what the ledger
  // prints; the id is what tells two customers of the same name apart.
  customer_id: z.guid().nullable().optional(),
  revenue_amount: z.number().min(0).optional(),
  cost_amount: z.number().min(0).optional(),
  expense_borne_by: z.guid().nullable().optional(),
  amount_received_by: z.string().nullable().optional(),
  needs_refinement: z.boolean().optional(),
  status: z.enum(['settled', 'pending']).default('settled').optional(),
  created_at: z.string().optional(),
  // The lines of a purchase. A line that names a stock item increments it
  // (KAN-130); a line with no stock link moves nothing.
  items: z.array(z.object({
    item_name: z.string().min(1).max(160),
    quantity: z.number().positive(),
    purchase_price: z.number().min(0).optional(),
    stock_id: z.guid().nullable().optional(),
    variant_id: z.guid().nullable().optional(),
    batch_id: z.guid().nullable().optional(),
  })).max(200).optional(),
});

export const TransactionSchema = BaseTransactionSchema.refine(data => {
  // For partial updates (like PATCH), if type is missing, skip strict amount validation
  if (!data.type) return true;
  
  if (data.type === 'income' && (data.revenue_amount !== undefined || data.cost_amount !== undefined)) {
    return true;
  }
  // If amount is provided, it must be positive (checked by amount field above)
  // If it's not income and amount is missing in a partial update, we assume it's unchanged
  if (data.type !== 'income' && data.amount === undefined) {
    return true;
  }
  if (data.type !== 'income' && !data.amount) {
    return false;
  }
  return true;
}, {
  message: "Amount is required for non-income transactions"
});

export const ServiceSchema = z.object({
  name: z.string().min(1, 'Service name required'),
  price_per_unit: z.number().positive('Price must be positive'),
  unit: z.string().default('unit')
});

export const GstConfigSchema = z.object({
  hsn_code: z.string().min(4, 'HSN code required'),
  gst_rate: z.number().refine(v => [0, 5, 12, 18, 28].includes(v), 'Invalid GST rate'),
  is_inter_state: z.boolean().default(false)
});

export const OrgGstConfigSchema = z.object({
  gstin: z.string().regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/, 'Invalid GSTIN format').optional().or(z.literal('')),
  business_name: z.string().optional(),
  address: z.string().optional(),
  state_code: z.string().optional(),
  default_hsn_sac: z.string().optional(),
  default_gst_rate: z.number().min(0).max(100).optional(),
  invoice_prefix: z.string().max(5).optional(),
  is_registered: z.boolean().optional()
});

// Section rates live in utils/tax.js so the handlers and the tests share one
// definition. Re-exported for callers that already import them from here.
export { TDS_RATES } from './tax.js';

export const TdsSchema = z.object({
  transaction_id: z.guid('Invalid transaction ID'),
  recipient_name: z.string().min(1, 'Recipient name required'),
  recipient_tan: z.string().optional(),
  amount: z.number().positive('Amount must be positive'),
  // Left undefined when the user did not pick a rate, so the section rate and
  // the s.194J threshold can apply. A `.default(10)` would silently force 10%.
  tds_rate: z.number().min(0).max(100).optional(),
  certificate_no: z.string().optional(),
  filing_period: z.string().optional(),
  section_code: z.enum(['194J', '194H', '194C', '194I', '194DA', 'other']).default('other')
});

export const UpdateProfileSchema = z.object({
  name: z.string().min(1).optional(),
  phone: z.string().optional(),
  upi_id: z.string().optional(),
  pan: z.string().regex(/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/, 'Invalid PAN format').optional()
});

export const OrgInviteSchema = z.object({
  email: z.string().email('Invalid email'),
  user_type: z.string().min(1, 'User type required'),
  name: z.string().optional()
});

export const KarmaTransactionSchema = z.object({
  task_id: z.string().min(1),
  task_type: z.string().min(1),
  amount: z.number().positive('Amount must be positive'),
  worker_id: z.string().optional(),
  completed_at: z.string().optional()
});

export const KarmaPayoutSchema = z.object({
  worker_id: z.string().min(1),
  amount: z.number().positive('Amount must be positive'),
  upi_id: z.string().optional(),
  task_id: z.string().optional()
});

export const AssetSchema = z.object({
  asset_id: z.string().min(1),
  asset_type: z.string().min(1),
  cost: z.number().positive('Cost must be positive'),
  depreciation_rate: z.number().min(0).max(100).optional(),
  purchase_date: z.string().optional()
});

export const RegisterSchema = z.object({
  email: z.string().email('Invalid email'),
  name: z.string().min(1, 'Name required').optional(),
  phone: z.string().optional(),
  business_name: z.string().optional(),
  upi_id: z.string().optional(),
  pan: z.string().optional(),
  gstin: z.string().optional(),
  // Optional so pre-DOB logins (which also hit /register) keep working. When
  // present it must clear 18+; the users_adult_only CHECK catches the rest.
  date_of_birth: z.string().optional()
});

export const InvitePartnerSchema = z.object({
  email: z.string().email('Invalid email').optional().or(z.literal('')),
  partnerName: z.string().min(1, 'Partner name required'),
  ownership: z.number().min(0).max(100).default(0),
  role: z.string().default('MEMBER'),
  is_silent: z.boolean().default(false),
  gstin: z.string().optional().nullable(),
  consent_accepted: z.boolean().refine(v => v === true, { message: 'You must confirm the partner has consented to data storage per the Privacy Policy.' }),
})


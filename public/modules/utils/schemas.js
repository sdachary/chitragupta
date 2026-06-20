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
  inviteCode: z.string().optional()
});

export const ForgotPasswordSchema = z.object({
  email: z.string().email('Invalid email format')
});

export const ResetPasswordSchema = z.object({
  email: z.string().email('Invalid email format'),
  token: z.string().uuid('Invalid reset token'),
  newPassword: passwordRule
});

export const SyncPasswordSchema = z.object({
  accessToken: z.string().min(1, 'Access token required'),
  password: passwordRule
});

export const SwitchOrgSchema = z.object({
  organizationId: z.string().uuid('Invalid organization ID')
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
  subscription_tier: z.enum(['FREE', 'STARTER', 'PRO']).optional(),
  settings: z.object({
    currency: z.string(),
    timezone: z.string()
  }).optional(),
  status: z.enum(['active', 'suspended']).optional(),
  silent_partner_enabled: z.boolean().optional(),
  shop_enabled: z.boolean().optional()
});

export const BaseTransactionSchema = z.object({
  amount: z.number().positive('Amount must be positive').optional(),
  type: z.enum(['income', 'expense', 'investment', 'withdrawal', 'settlement']),
  description: z.string().max(500, 'Description too long').optional(),
  partner_id: z.string().uuid().nullable().optional(),
  service_id: z.string().uuid().nullable().optional(),
  hsn_sac_code: z.string().optional(),
  gst_rate: z.number().min(0).max(100).optional(),
  cgst_amount: z.number().min(0).optional(),
  sgst_amount: z.number().min(0).optional(),
  igst_amount: z.number().min(0).optional(),
  invoice_type: z.enum(['regular', 'bill_of_supply', 'export', 'sez', 'nil_rated', 'reverse_charge']).optional(),
  place_of_supply: z.string().optional(),
  customer_name: z.string().nullable().optional(),
  revenue_amount: z.number().min(0).optional(),
  cost_amount: z.number().min(0).optional(),
  expense_borne_by: z.string().uuid().nullable().optional(),
  amount_received_by: z.string().nullable().optional(),
  needs_refinement: z.boolean().optional(),
  status: z.enum(['settled', 'pending']).default('settled').optional(),
  created_at: z.string().optional()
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

export const InvoiceSchema = z.object({
  transaction_ids: z.array(z.string().uuid()).min(1, 'At least one transaction required'),
  customer_name: z.string().min(1, 'Customer name required'),
  customer_email: z.string().email('Invalid email').optional().or(z.literal('')),
  items: z.array(z.object({
    description: z.string(),
    quantity: z.number().positive(),
    rate: z.number().positive(),
    amount: z.number().positive()
  })),
  subtotal: z.number().positive(),
  tax_rate: z.number().min(0).max(100).default(0),
  tax_amount: z.number().min(0).default(0),
  total: z.number().positive(),
  status: z.enum(['draft', 'sent', 'paid', 'overdue']).default('draft'),
  due_date: z.string().optional()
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

export const TDS_RATES = {
  '194J': { label: 'Professional Fees', rate: 10 },
  '194H': { label: 'Commission / Brokerage', rate: 5 },
  '194C': { label: 'Contract Payments', rate: 2 },
  '194I': { label: 'Rent', rate: 10 },
  '194DA': { label: 'Life Insurance', rate: 5 },
  'other': { label: 'Other', rate: 10 }
};

export const TdsSchema = z.object({
  transaction_id: z.string().uuid('Invalid transaction ID'),
  recipient_name: z.string().min(1, 'Recipient name required'),
  recipient_tan: z.string().optional(),
  amount: z.number().positive('Amount must be positive'),
  tds_rate: z.number().min(0).max(100).default(10),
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
  gstin: z.string().optional()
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

export function generateInvoiceNumber() {
  const now = new Date();
  const dateStr = now.toISOString().slice(0, 10).replace(/-/g, '');
  const random = Math.floor(Math.random() * 10000).toString().padStart(4, '0');
  return `INV-${dateStr}-${random}`;
}

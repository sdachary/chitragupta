export interface Transaction {
  id: string;
  type: 'income' | 'expense' | 'investment' | 'withdrawal' | 'settlement';
  amount: number;
  description: string;
  partner_id?: string;
  service_id?: string;
  created_at: string;
  partner?: { member_name: string };
  service?: { name: string };
  category?: string;
  hsn_sac_code?: string;
  gst_rate?: number;
  cgst_amount?: number;
  sgst_amount?: number;
  igst_amount?: number;
  customer_name?: string;
  revenue_amount?: number;
  cost_amount?: number;
  expense_borne_by?: string;
  amount_received_by?: string;
  needs_refinement?: boolean;
  status?: 'settled' | 'pending';
}

export interface Member {
  id: string;
  user_id: string;
  member_name: string;
  role: string;
  ownership_percentage: number;
  is_silent?: boolean;
  gstin?: string;
}

export interface PaginatedResponse {
  transactions: Transaction[];
  total: number;
  page: number;
  pageSize: number;
}

export interface Service {
  id: string;
  name: string;
  price_per_unit: number;
  unit: string;
}

export interface Business {
  id: string;
  name: string;
}

export interface State {
  transactions: Transaction[];
  paginatedData: PaginatedResponse;
  business: Business | null;
  members: Member[];
  services: Service[];
  loading: boolean;
  filters: {
    search: string;
    type: string;
    partner: string;
    dateFrom: string;
    dateTo: string;
  };
  pagination: {
    currentPage: number;
    pageSize: number;
  };
  gstEnabled: boolean;
  gstin: string;
  defaultHsnSac: string;
  defaultGstRate: number;
  tdsTotal: number;
  silentPartnerEnabled: boolean;
  shopEnabled: boolean;
  chartVisibility: {
    revenue: boolean;
    partners: boolean;
    trends: boolean;
    categories: boolean;
    cashflow: boolean;
  };
}

export const state: State = {
  transactions: [],
  paginatedData: { transactions: [], total: 0, page: 1, pageSize: 15 },
  business: null,
  members: [],
  services: [],
  loading: false,
  filters: {
    search: '',
    type: 'all',
    partner: 'all',
    dateFrom: '',
    dateTo: ''
  },
  pagination: {
    currentPage: 1,
    pageSize: 15
  },
  gstEnabled: localStorage.getItem('gstEnabled') === 'true',
  gstin: localStorage.getItem('gstin') || '',
  defaultHsnSac: localStorage.getItem('defaultHsnSac') || '',
  defaultGstRate: Number(localStorage.getItem('defaultGstRate')) || 18,
  tdsTotal: 0,
  silentPartnerEnabled: localStorage.getItem('silentPartnerEnabled') === 'true',
  shopEnabled: localStorage.getItem('shopEnabled') !== 'false',
  chartVisibility: JSON.parse(localStorage.getItem('chartVisibility') || '{"revenue":true,"partners":true,"trends":true,"categories":true,"cashflow":true}')
};

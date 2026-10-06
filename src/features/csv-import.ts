import { api } from '../api';
import { state } from '../state';
import type { Transaction } from '../state';
import { el, showToast, setLoading, openModal } from '../ui-utils';
import { errMsg } from '../utils';

interface CsvRow {
  amount: number;
  type: string;
  description: string;
  created_at: string;
}

let csvParsedRows: CsvRow[] = [];

export function parseCsvFile(file: File) {
  const reader = new FileReader();
  reader.onload = async (e) => {
    const text = e.target?.result as string;
    const lines = text.split('\n');
    const headers = lines[0].split(',').map(h => h.trim().toLowerCase());
    
    // Simple validation
    if (!headers.includes('amount') || !headers.includes('type')) {
      showToast('CSV must have amount and type columns', 'error');
      return;
    }

    const rows = lines.slice(1).filter(l => l.trim()).map(line => {
      const values = line.split(',').map(v => v.trim());
      const row: Record<string, string> = {};
      headers.forEach((h, i) => row[h] = values[i]);
      return {
        amount: Number(row.amount),
        type: row.type,
        description: row.description || 'Imported Transaction',
        created_at: row.date ? new Date(row.date).toISOString() : new Date().toISOString()
      };
    });

    csvParsedRows = rows;
    
    const preview = document.getElementById('csv-import-preview-body');
    if (preview) {
      const rowsEl = rows.slice(0, 5).map(r => el('tr', null,
        el('td', { text: String(r.type) }),
        el('td', { text: String(r.amount) }),
        el('td', { text: String(r.description) })
      ));
      if (rows.length > 5) {
        rowsEl.push(el('tr', null, el('td', { colspan: '3', text: `... and ${rows.length - 5} more` })));
      }
      preview.replaceChildren(...rowsEl);
    }

    document.getElementById('csv-import-step-upload')!.style.display = 'none';
    document.getElementById('csv-import-step-preview')!.style.display = 'block';
  };
  reader.readAsText(file);
}

export function initCsvListeners() {
  document.getElementById('import-csv-btn')?.addEventListener('click', () => {
    csvParsedRows = [];
    document.getElementById('csv-import-step-upload')!.style.display = 'block';
    document.getElementById('csv-import-step-preview')!.style.display = 'none';
    document.getElementById('csv-import-errors')!.textContent = '';
    openModal('modal-csv-import');
  });

  document.getElementById('csv-select-file-btn')?.addEventListener('click', () => document.getElementById('csv-file-input')!.click());
  
  document.getElementById('csv-file-input')?.addEventListener('change', (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (file) parseCsvFile(file);
  });

  document.getElementById('csv-import-cancel')?.addEventListener('click', () => {
    const modal = document.getElementById('modal-csv-import');
    if (modal) modal.classList.remove('active');
  });

  document.getElementById('csv-import-submit')?.addEventListener('click', async () => {
    if (csvParsedRows.length === 0) return;
    try {
      setLoading(true);
      const organizationId = localStorage.getItem('organizationId');
      await api.post(`/v1/organizations/${organizationId}/transactions/batch`, { transactions: csvParsedRows });
      showToast(`Imported ${csvParsedRows.length} transactions`, 'success');
      
      const modal = document.getElementById('modal-csv-import');
      if (modal) modal.classList.remove('active');
      
      const updatedTxns = await api.get<{ transactions?: Transaction[] }>(`/v1/organizations/${organizationId}/transactions?pageSize=10000`);
      state.transactions = updatedTxns.transactions ?? [];
      
      // We need to fetch transactions page 1 and render
      // For now we call global render which should handle it if fetchTransactionsPage is called before it
      document.dispatchEvent(new CustomEvent('transaction-updated'));
    } catch (err) {
      showToast(errMsg(err) || 'Import failed', 'error');
    } finally {
      setLoading(false);
      csvParsedRows = [];
    }
  });
}

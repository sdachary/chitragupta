import { api } from '../api';
import { state } from '../state';
import { formatMoney, escHtml } from '../utils';
import { showToast, setLoading, closeModal } from '../ui-utils';

export async function loadServices() {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;
  try {
    const res = await api.get(`/v1/organizations/${organizationId}/services`);
    state.services = Array.isArray(res) ? res : (res.services || []);
    state.services.sort((a, b) => a.name.localeCompare(b.name));
    document.dispatchEvent(new CustomEvent('services-updated'));
  } catch (err) {
    console.error('Failed to load services', err);
  }
}

export function renderServices() {
  const tbody = document.getElementById('services-list-body');
  if (!tbody) return;

  state.services.sort((a, b) => a.name.localeCompare(b.name));

  if (state.services.length === 0) {
    tbody.innerHTML = '<tr><td colspan="4" style="text-align:center;padding:2rem;color:var(--mutedForeground);">No services added yet.</td></tr>';
    return;
  }

  let html = '';
  state.services.forEach(s => {
    html += `
      <tr>
        <td style="padding:12px;border-bottom:1px solid var(--border);">${escHtml(s.name)}</td>
        <td style="padding:12px;border-bottom:1px solid var(--border);">${formatMoney(s.price_per_unit)}</td>
        <td style="padding:12px;border-bottom:1px solid var(--border);">per ${escHtml(s.unit || 'unit')}</td>
        <td style="padding:12px;border-bottom:1px solid var(--border);">
          <button class="icon-btn edit-service-btn" data-id="${s.id}" title="Edit"><span class="material-icons-round">edit</span></button>
          <button class="icon-btn delete-service-btn" data-id="${s.id}" title="Delete"><span class="material-icons-round">delete</span></button>
        </td>
      </tr>
    `;
  });
  tbody.innerHTML = html;

  tbody.querySelectorAll('.edit-service-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const id = (e.currentTarget as HTMLElement).dataset.id;
      if (id) openEditServiceModal(id);
    });
  });

  tbody.querySelectorAll('.delete-service-btn').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      const id = (e.currentTarget as HTMLElement).dataset.id;
      if (id && confirm('Are you sure you want to delete this service?')) {
        deleteService(id);
      }
    });
  });
}

export async function deleteService(serviceId: string) {
  try {
    setLoading(true);
    const organizationId = localStorage.getItem('organizationId');
    await api.delete(`/v1/organizations/${organizationId}/services/${serviceId}`);
    state.services = state.services.filter(s => s.id !== serviceId);
    document.dispatchEvent(new CustomEvent('services-updated'));
    showToast('Service deleted successfully', 'success');
  } catch (error: any) {
    showToast(error.message || 'Failed to delete service', 'error');
  } finally {
    setLoading(false);
  }
}

export function openEditServiceModal(serviceId: string) {
  const service = state.services.find(s => s.id === serviceId);
  if (!service) return;

  (document.getElementById('service-name') as HTMLInputElement).value = service.name;
  (document.getElementById('service-price') as HTMLInputElement).value = String(service.price_per_unit);
  (document.getElementById('service-unit') as HTMLInputElement).value = service.unit || '';
  
  const modal = document.getElementById('modal-service');
  if (modal) {
    modal.classList.add('active');
    const heading = modal.querySelector('h3');
    if (heading) heading.textContent = 'Edit Service';
    const submitBtn = modal.querySelector('button[type="submit"]');
    if (submitBtn) submitBtn.textContent = 'Update Service';
    (modal.querySelector('form') as HTMLFormElement).dataset.editId = serviceId;
  }
}

export function populateServiceSelect() {
  const serviceSelects = [document.getElementById('txnService'), document.getElementById('editTxnService'), document.getElementById('recurring-service')];
  state.services.sort((a, b) => a.name.localeCompare(b.name));
  serviceSelects.forEach(select => {
    if (select) {
      let html = '<option value="">Select Service (Optional)</option>';
      state.services.forEach(s => {
        html += `<option value="${s.id}">${escHtml(s.name)} (₹${s.price_per_unit})</option>`;
      });
      (select as HTMLSelectElement).innerHTML = html;
    }
  });
}

export function initServiceListeners() {
  document.addEventListener('services-updated', () => {
    populateServiceSelect();
    renderServices();
  });

  document.getElementById('form-service')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const name = document.getElementById('service-name') as HTMLInputElement;
    const price = document.getElementById('service-price') as HTMLInputElement;
    const unit = document.getElementById('service-unit') as HTMLInputElement;

    try {
      setLoading(true);
      const organizationId = localStorage.getItem('organizationId');
      const editId = form.dataset.editId;

      if (editId) {
        await api.put(`/v1/organizations/${organizationId}/services/${editId}`, {
          name: name.value,
          price_per_unit: Number(price.value),
          unit: unit.value
        });
        const idx = state.services.findIndex(s => s.id === editId);
        if (idx !== -1) {
          state.services[idx] = { ...state.services[idx], name: name.value, price_per_unit: Number(price.value), unit: unit.value };
          state.services.sort((a, b) => a.name.localeCompare(b.name));
        }
        showToast('Service updated successfully', 'success');
      } else {
        await api.post(`/v1/organizations/${organizationId}/services`, {
          name: name.value,
          price_per_unit: Number(price.value),
          unit: unit.value
        });
        const updatedServices = await api.get(`/v1/organizations/${organizationId}/services`);
        state.services = Array.isArray(updatedServices) ? updatedServices : (updatedServices.services || []);
        state.services.sort((a, b) => a.name.localeCompare(b.name));
        showToast('Service added successfully', 'success');
      }

      document.dispatchEvent(new CustomEvent('services-updated'));
      closeModal(form.closest('.modal-overlay') as HTMLElement);
      form.reset();
      delete form.dataset.editId;
      const heading = document.querySelector('#modal-service h3');
      if (heading) heading.textContent = 'New Service / Category';
      const submitBtn = document.querySelector('#modal-service button[type="submit"]');
      if (submitBtn) submitBtn.textContent = 'Add Category';
    } catch (error: any) {
      showToast(error.message || 'Failed to save service', 'error');
    } finally {
      setLoading(false);
    }
  });
}

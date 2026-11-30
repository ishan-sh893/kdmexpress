import { useState, useEffect, useMemo } from 'react';
import api from '../../../api/axios';
import { useToast } from '../../../store/ToastContext';
import { Modal } from '../../../components/ui/Modal';
import {
  Map,
  Plus,
  Search,
  Clock,
  Phone,
  ChevronRight,
  Edit2,
  Trash2,
  CheckCircle2,
  XCircle,
  AlertTriangle,
} from 'lucide-react';

const NEPAL_PROVINCES = [
  'Koshi',
  'Madhesh',
  'Bagmati',
  'Gandaki',
  'Lumbini',
  'Karnali',
  'Sudurpaschim',
];

const EMPTY_FORM = {
  id: null,
  name: '',
  arrivalTime: '',
  district: '',
  province: '',
  baseCharge: 0,
  deliveryCharge: 0,
  area: '',
  sortOrder: 0,
  isActive: true,
  contacts: [{ phone: '', label: 'Main' }],
};

const BranchManagement = () => {
  const { showToast } = useToast();

  const [branches, setBranches] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [expanded, setExpanded] = useState({});

  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);

  const [confirmModal, setConfirmModal] = useState({
    open: false,
    title: '',
    message: '',
    onConfirm: null,
  });

  const requestBranches = () => api.get('/admin/branches', { bypassCache: true });

  const fetchBranches = async () => {
    try {
      const res = await requestBranches();
      setBranches(res.data.data || []);
    } catch (err) {
      showToast(err.message || 'Failed to load branches', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    requestBranches()
      .then((res) => {
        if (active) setBranches(res.data.data || []);
      })
      .catch((err) => {
        if (active) showToast(err.message || 'Failed to load branches', 'error');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [showToast]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return branches.filter((b) => {
      if (statusFilter === 'active' && !b.isActive) return false;
      if (statusFilter === 'inactive' && b.isActive) return false;
      if (!q) return true;
      return (
        (b.name || '').toLowerCase().includes(q) ||
        (b.district || '').toLowerCase().includes(q) ||
        (b.province || '').toLowerCase().includes(q) ||
        (b.area || '').toLowerCase().includes(q)
      );
    });
  }, [branches, search, statusFilter]);

  const toggleExpand = (id) => {
    setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const openModal = (branch = null) => {
    if (branch) {
      setForm({
        id: branch._id,
        name: branch.name || '',
        arrivalTime: branch.arrivalTime || '',
        district: branch.district || '',
        province: branch.province || '',
        baseCharge: branch.baseCharge ?? 0,
        deliveryCharge: branch.deliveryCharge ?? 0,
        area: branch.area || '',
        sortOrder: branch.sortOrder ?? 0,
        isActive: branch.isActive !== false,
        contacts:
          Array.isArray(branch.contacts) && branch.contacts.length > 0
            ? branch.contacts.map((c) => ({ phone: c.phone || '', label: c.label || 'Main' }))
            : [{ phone: '', label: 'Main' }],
      });
    } else {
      const nextSort =
        branches.length > 0
          ? Math.max(...branches.map((b) => Number(b.sortOrder) || 0)) + 1
          : 1;
      setForm({ ...EMPTY_FORM, sortOrder: nextSort, contacts: [{ phone: '', label: 'Main' }] });
    }
    setModalOpen(true);
  };

  const handleContactChange = (index, field, value) => {
    setForm((prev) => ({
      ...prev,
      contacts: prev.contacts.map((c, idx) => (idx === index ? { ...c, [field]: value } : c)),
    }));
  };

  const addContactRow = () => {
    setForm((prev) => ({
      ...prev,
      contacts: [...prev.contacts, { phone: '', label: 'Backup' }],
    }));
  };

  const removeContactRow = (index) => {
    setForm((prev) => ({
      ...prev,
      contacts:
        prev.contacts.length > 1
          ? prev.contacts.filter((_, idx) => idx !== index)
          : [{ phone: '', label: 'Main' }],
    }));
  };

  const handleSave = async (e) => {
    e.preventDefault();

    const cleanedContacts = form.contacts
      .map((c) => ({ phone: (c.phone || '').trim(), label: (c.label || '').trim() }))
      .filter((c) => c.phone || c.label);

    if (cleanedContacts.some((c) => !c.phone)) {
      return showToast('Please enter a phone number for every contact row or remove blank rows.', 'error');
    }

    const payload = {
      name: form.name.trim(),
      arrivalTime: form.arrivalTime.trim(),
      district: form.district.trim(),
      province: form.province.trim(),
      baseCharge: Number(form.baseCharge),
      deliveryCharge: Number(form.deliveryCharge),
      area: form.area.trim(),
      sortOrder: Number(form.sortOrder) || 0,
      isActive: Boolean(form.isActive),
      contacts: cleanedContacts.map((c) => ({
        phone: c.phone,
        label: c.label || 'Main',
      })),
    };

    setSaving(true);
    try {
      if (form.id) {
        await api.put(`/admin/branches/${form.id}`, payload);
        showToast('Branch updated', 'success');
      } else {
        await api.post('/admin/branches', payload);
        showToast('Branch added', 'success');
      }
      setModalOpen(false);
      fetchBranches();
    } catch (err) {
      showToast(err.message || 'Failed to save branch', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (branch, e) => {
    e.stopPropagation();
    try {
      await api.patch(`/admin/branches/${branch._id}/toggle`);
      showToast(`Branch ${branch.isActive ? 'deactivated' : 'activated'}`, 'success');
      fetchBranches();
    } catch (err) {
      showToast(err.message || 'Failed to update branch status', 'error');
    }
  };

  const handleDelete = (branch, e) => {
    e.stopPropagation();
    setConfirmModal({
      open: true,
      title: 'Delete Branch',
      message: `Are you sure you want to delete "${branch.name}"? Vendors will no longer see it in the Branch Directory.`,
      onConfirm: async () => {
        try {
          await api.delete(`/admin/branches/${branch._id}`);
          showToast('Branch deleted', 'success');
          fetchBranches();
        } catch (err) {
          showToast(err.message || 'Failed to delete branch', 'error');
        }
        setConfirmModal({ open: false, title: '', message: '', onConfirm: null });
      },
    });
  };

  const activeCount = branches.filter((b) => b.isActive).length;

  return (
    <div className="space-y-6 animate-fadeIn">
      {/* Header */}
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <Map className="w-6 h-6 text-slate-800" /> Branch Directory
          </h2>
          <p className="text-sm text-slate-500 mt-1">
            Edit branches, arrival windows, charges, coverage areas, and contact numbers shown to vendors ({activeCount} active of {branches.length} total).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 w-full lg:w-auto">
          <div className="relative flex-1 sm:flex-initial min-w-[230px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              className="input-field pl-9 w-full"
              placeholder="Search branch, district, area..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <div className="inline-flex rounded-lg border border-slate-200 bg-white p-1 text-xs font-semibold">
            {['all', 'active', 'inactive'].map((status) => (
              <button
                key={status}
                type="button"
                onClick={() => setStatusFilter(status)}
                className={`px-2.5 py-1 rounded-md capitalize transition-colors ${
                  statusFilter === status
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {status}
              </button>
            ))}
          </div>

          <button
            type="button"
            className="btn-primary whitespace-nowrap"
            onClick={() => openModal()}
          >
            <Plus className="w-4 h-4" /> Add Branch
          </button>
        </div>
      </div>

      {/* Table */}
      <div className="card-premium overflow-hidden">
        <div className="hidden md:grid grid-cols-[36px_2fr_1fr_1fr_95px_110px_2fr_95px_128px] gap-2 p-4 bg-slate-50 border-b border-slate-100 text-xs font-bold text-slate-500 uppercase tracking-wider items-center">
          <div />
          <div>Branch / Arrival</div>
          <div>District</div>
          <div>Province</div>
          <div className="text-center">Base (Rs.)</div>
          <div className="text-center">Delivery (Rs.)</div>
          <div>Area Covered</div>
          <div className="text-center">Status</div>
          <div className="text-right">Actions</div>
        </div>

        {loading ? (
          <div className="p-8 space-y-3 bg-white">
            {[1, 2, 3, 4].map((row) => (
              <div key={row} className="h-12 bg-slate-100 rounded-lg animate-pulse" />
            ))}
          </div>
        ) : (
          <div className="divide-y divide-slate-100 bg-white">
            {filtered.length === 0 ? (
              <div className="p-12 text-center text-slate-500 font-medium">
                {branches.length === 0
                  ? 'No branches configured yet. Click "+ Add Branch" to create one.'
                  : 'No branches match your search or filter.'}
              </div>
            ) : (
              filtered.map((branch) => (
                <div key={branch._id} className={!branch.isActive ? 'bg-slate-50/50' : ''}>
                  <div
                    onClick={() => toggleExpand(branch._id)}
                    className={`grid grid-cols-1 md:grid-cols-[36px_2fr_1fr_1fr_95px_110px_2fr_95px_128px] gap-3 md:gap-2 p-4 items-center cursor-pointer transition-colors ${
                      expanded[branch._id] ? 'bg-slate-50/80' : 'hover:bg-slate-50'
                    }`}
                  >
                    {/* Mobile Header */}
                    <div className="md:hidden flex items-center justify-between w-full border-b border-slate-100 pb-3 mb-1">
                      <div>
                        <div className="font-bold text-slate-900">{branch.name}</div>
                        <span
                          className={`inline-flex mt-1 items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                            branch.isActive
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-slate-100 text-slate-600 border-slate-200'
                          }`}
                        >
                          {branch.isActive ? 'Active' : 'Inactive'}
                        </span>
                      </div>
                      <ChevronRight
                        className={`w-5 h-5 text-slate-500 transition-transform ${
                          expanded[branch._id] ? 'rotate-90' : ''
                        }`}
                      />
                    </div>

                    {/* Desktop Chevron */}
                    <div className="hidden md:flex justify-center">
                      <ChevronRight
                        className={`w-5 h-5 text-slate-400 transition-transform ${
                          expanded[branch._id] ? 'rotate-90 text-slate-900' : ''
                        }`}
                      />
                    </div>

                    {/* Branch Name & Arrival */}
                    <div className="flex flex-col min-w-0">
                      <div className="hidden md:block font-bold text-slate-900 text-sm truncate" title={branch.name}>
                        {branch.name}
                      </div>
                      <div className="flex items-center gap-1 text-xs text-slate-500 font-medium mt-0.5">
                        <Clock className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{branch.arrivalTime || '—'}</span>
                      </div>
                    </div>

                    {/* District */}
                    <div className="text-sm font-medium text-slate-700 flex items-center md:block">
                      <span className="md:hidden text-slate-400 text-xs w-24">District:</span>
                      {branch.district}
                    </div>

                    {/* Province */}
                    <div className="flex items-center md:block">
                      <span className="md:hidden text-slate-400 text-xs w-24">Province:</span>
                      <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold bg-sky-50 text-sky-700 border border-sky-200">
                        {branch.province}
                      </span>
                    </div>

                    {/* Base Charge */}
                    <div className="flex items-center md:justify-center font-bold text-slate-900">
                      <span className="md:hidden text-slate-400 text-xs font-normal w-24">Base:</span>
                      Rs. {branch.baseCharge}
                    </div>

                    {/* Delivery Charge */}
                    <div className="flex items-center md:justify-center font-bold text-emerald-600">
                      <span className="md:hidden text-slate-400 text-xs font-normal w-24">Delivery:</span>
                      Rs. {branch.deliveryCharge}
                    </div>

                    {/* Area Covered */}
                    <div className="text-xs text-slate-500 leading-relaxed truncate" title={branch.area}>
                      <span className="md:hidden text-slate-400 mr-2">Areas:</span>
                      {branch.area || '—'}
                    </div>

                    {/* Status */}
                    <div className="hidden md:flex justify-center">
                      <span
                        className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border ${
                          branch.isActive
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-slate-100 text-slate-600 border-slate-200'
                        }`}
                      >
                        {branch.isActive ? 'Active' : 'Inactive'}
                      </span>
                    </div>

                    {/* Actions */}
                    <div className="flex items-center justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={(e) => handleToggleStatus(branch, e)}
                        className={`p-2 rounded-lg border text-xs font-bold transition-colors ${
                          branch.isActive
                            ? 'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100'
                            : 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                        }`}
                        title={branch.isActive ? 'Deactivate branch' : 'Activate branch'}
                      >
                        {branch.isActive ? <XCircle className="w-4 h-4" /> : <CheckCircle2 className="w-4 h-4" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => openModal(branch)}
                        className="btn-secondary p-2"
                        title="Edit branch"
                      >
                        <Edit2 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => handleDelete(branch, e)}
                        className="p-2 rounded-lg bg-red-50 text-red-700 border border-red-200 hover:bg-red-100 transition-colors"
                        title="Delete branch"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Expanded Contacts */}
                  {expanded[branch._id] && (
                    <div className="bg-slate-50/70 p-4 md:pl-[52px] border-t border-slate-100 flex flex-wrap items-center gap-3 animate-fadeIn">
                      <span className="text-xs font-bold text-slate-600 uppercase tracking-wider">Contacts:</span>
                      {branch.contacts && branch.contacts.length > 0 ? (
                        <div className="flex flex-wrap gap-2">
                          {branch.contacts.map((c, ci) => (
                            <a
                              key={ci}
                              href={`tel:${c.phone}`}
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white border border-slate-200 text-slate-800 text-sm font-semibold shadow-2xs hover:bg-slate-50 transition-colors"
                            >
                              <Phone className="w-3.5 h-3.5 text-slate-500" />
                              {c.phone}
                              <span className="text-xs text-slate-400 font-medium">({c.label || 'Main'})</span>
                            </a>
                          ))}
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400 italic">No contacts configured.</span>
                      )}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        )}
      </div>

      <p className="text-right text-xs font-medium text-slate-400">
        Showing {filtered.length} of {branches.length} branches
      </p>

      {/* Add / Edit Modal */}
      <Modal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        title={form.id ? 'Edit Branch' : 'Add Branch'}
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">
                Branch Name <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                required
                className="input-field"
                placeholder="e.g. Bhalubang Branch"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </div>

            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">
                Arrival Window
              </label>
              <input
                type="text"
                className="input-field"
                placeholder="e.g. 10:00 AM – 2:00 PM"
                value={form.arrivalTime}
                onChange={(e) => setForm({ ...form, arrivalTime: e.target.value })}
              />
            </div>

            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">
                District <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                required
                className="input-field"
                placeholder="e.g. Dang"
                value={form.district}
                onChange={(e) => setForm({ ...form, district: e.target.value })}
              />
            </div>

            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">
                Province <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                required
                list="nepal-provinces"
                className="input-field"
                placeholder="e.g. Lumbini"
                value={form.province}
                onChange={(e) => setForm({ ...form, province: e.target.value })}
              />
              <datalist id="nepal-provinces">
                {NEPAL_PROVINCES.map((prov) => (
                  <option key={prov} value={prov} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">
                Base Charge (Rs.) <span className="text-red-500">*</span>
              </label>
              <input
                type="number"
                required
                min="0"
                step="1"
                className="input-field"
                value={form.baseCharge}
                onChange={(e) => setForm({ ...form, baseCharge: e.target.value })}
              />
            </div>

            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">
                Delivery Charge (Rs.) <span className="text-red-500">*</span>
              </label>
              <input
                type="number"
                required
                min="0"
                step="1"
                className="input-field"
                value={form.deliveryCharge}
                onChange={(e) => setForm({ ...form, deliveryCharge: e.target.value })}
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-1">
              Area Covered
            </label>
            <textarea
              rows={2}
              className="input-field"
              placeholder="e.g. Ghorahi, Tulsipur, Lamahi, Deukhuri"
              value={form.area}
              onChange={(e) => setForm({ ...form, area: e.target.value })}
            />
          </div>

          {/* Contacts */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="block text-sm font-semibold text-slate-700">
                Contact Numbers
              </label>
              <button
                type="button"
                onClick={addContactRow}
                className="text-xs font-semibold text-slate-700 hover:text-slate-900 inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 hover:bg-slate-50"
              >
                <Plus className="w-3.5 h-3.5" /> Add Contact
              </button>
            </div>
            <div className="space-y-2">
              {form.contacts.map((contact, index) => (
                <div key={index} className="grid grid-cols-[1fr_140px_38px] gap-2 items-center">
                  <input
                    type="text"
                    className="input-field"
                    placeholder="Phone (e.g. 9857041234)"
                    value={contact.phone}
                    onChange={(e) => handleContactChange(index, 'phone', e.target.value)}
                  />
                  <input
                    type="text"
                    className="input-field"
                    placeholder="Label (e.g. Main)"
                    value={contact.label}
                    onChange={(e) => handleContactChange(index, 'label', e.target.value)}
                  />
                  <button
                    type="button"
                    onClick={() => removeContactRow(index)}
                    className="p-2 rounded-lg text-red-600 hover:bg-red-50 border border-slate-200 flex items-center justify-center"
                    title="Remove contact"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Sort Order + Active Toggle */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center pt-1">
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">
                Display Order
              </label>
              <input
                type="number"
                className="input-field"
                value={form.sortOrder}
                onChange={(e) => setForm({ ...form, sortOrder: e.target.value })}
              />
            </div>

            <div className="flex items-center gap-3 pt-5">
              <label className="relative inline-flex items-center cursor-pointer">
                <input
                  type="checkbox"
                  className="sr-only peer"
                  checked={form.isActive}
                  onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                />
                <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-emerald-500"></div>
              </label>
              <span className="text-sm font-bold text-slate-700">
                Active (visible to vendors)
              </span>
            </div>
          </div>

          <div className="pt-4 flex justify-end gap-3 border-t border-slate-100">
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setModalOpen(false)}
              disabled={saving}
            >
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={saving}>
              {saving ? 'Saving...' : form.id ? 'Save Changes' : 'Create Branch'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Delete Confirmation Modal */}
      {confirmModal.open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm animate-fadeIn"
          onClick={() => setConfirmModal({ open: false, title: '', message: '', onConfirm: null })}
        >
          <div
            className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-6 text-center animate-scaleIn"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-16 h-16 bg-red-50 text-red-500 rounded-full flex items-center justify-center mx-auto mb-4 border-4 border-red-100">
              <AlertTriangle className="w-8 h-8" />
            </div>
            <h3 className="font-bold text-slate-900 text-xl mb-2">{confirmModal.title}</h3>
            <p className="text-slate-500 text-sm mb-6 leading-relaxed">{confirmModal.message}</p>
            <div className="flex gap-3 justify-center">
              <button
                type="button"
                className="btn-secondary flex-1"
                onClick={() => setConfirmModal({ open: false, title: '', message: '', onConfirm: null })}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn-primary bg-red-600 hover:bg-red-700 text-white flex-1 border-0"
                onClick={confirmModal.onConfirm}
              >
                Yes, Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default BranchManagement;

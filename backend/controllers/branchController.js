import mongoose from 'mongoose';
import Branch from '../models/Branch.js';
import { escapeRegex } from '../utils/helpers.js';

function normalizeContacts(rawContacts) {
  if (!Array.isArray(rawContacts)) {
    return { error: 'Contacts must be an array' };
  }

  const normalized = [];
  for (const entry of rawContacts) {
    if (!entry || typeof entry !== 'object') {
      return { error: 'Each contact must be an object with phone and label' };
    }
    const phone = String(entry.phone ?? '').trim();
    const label = String(entry.label ?? '').trim();

    if (!phone && !label) continue;
    if (!phone) {
      return { error: 'Contact phone number cannot be empty' };
    }
    normalized.push({ phone, label: label || 'Main' });
  }

  return { contacts: normalized };
}

function parseBranchPayload(body, { isPartial = false } = {}) {
  const payload = {};
  const requiredStrings = [
    ['name', 'Branch name'],
    ['district', 'District'],
    ['province', 'Province'],
  ];

  for (const [field, label] of requiredStrings) {
    if (body[field] !== undefined) {
      const value = String(body[field] ?? '').trim();
      if (!value) return { error: `${label} is required` };
      payload[field] = value;
    } else if (!isPartial) {
      return { error: `${label} is required` };
    }
  }

  if (body.arrivalTime !== undefined) {
    payload.arrivalTime = String(body.arrivalTime ?? '').trim();
  } else if (!isPartial) {
    payload.arrivalTime = '';
  }

  if (body.area !== undefined) {
    payload.area = String(body.area ?? '').trim();
  } else if (!isPartial) {
    payload.area = '';
  }

  for (const [field, label] of [
    ['baseCharge', 'Base charge'],
    ['deliveryCharge', 'Delivery charge'],
  ]) {
    if (body[field] !== undefined && body[field] !== null && body[field] !== '') {
      const num = Number(body[field]);
      if (!Number.isFinite(num) || num < 0) {
        return { error: `${label} must be a non-negative number` };
      }
      payload[field] = num;
    } else if (!isPartial) {
      return { error: `${label} is required` };
    }
  }

  if (body.sortOrder !== undefined && body.sortOrder !== null && body.sortOrder !== '') {
    const sortOrder = Number(body.sortOrder);
    if (!Number.isFinite(sortOrder)) {
      return { error: 'Sort order must be a valid number' };
    }
    payload.sortOrder = sortOrder;
  }

  if (body.isActive !== undefined) {
    payload.isActive = Boolean(body.isActive);
  }

  if (body.contacts !== undefined) {
    const contactResult = normalizeContacts(body.contacts);
    if (contactResult.error) return { error: contactResult.error };
    payload.contacts = contactResult.contacts;
  } else if (!isPartial) {
    payload.contacts = [];
  }

  return { data: payload };
}

function buildSearchFilter(search) {
  const q = String(search || '').trim();
  if (!q) return {};
  const regex = new RegExp(escapeRegex(q), 'i');
  return {
    $or: [
      { name: regex },
      { district: regex },
      { province: regex },
      { area: regex },
    ],
  };
}

function emitBranchesUpdated() {
  if (global.io) {
    global.io.emit('branches_updated');
  }
}

/**
 * GET /api/vendor/branches
 * Returns active branches for the Vendor Branch Directory.
 */
export const getActiveBranches = async (req, res) => {
  try {
    const filter = { isActive: true, ...buildSearchFilter(req.query.search) };
    const branches = await Branch.find(filter)
      .select('name arrivalTime district province baseCharge deliveryCharge area contacts sortOrder')
      .sort({ sortOrder: 1, createdAt: 1, name: 1 })
      .lean();
    res.json({ success: true, data: branches });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * GET /api/admin/branches
 * Returns all branches (active + inactive) for Admin management.
 */
export const getAllBranchesAdmin = async (req, res) => {
  try {
    const filter = { ...buildSearchFilter(req.query.search) };
    if (req.query.status === 'active') filter.isActive = true;
    if (req.query.status === 'inactive') filter.isActive = false;

    const branches = await Branch.find(filter)
      .sort({ sortOrder: 1, createdAt: 1, name: 1 })
      .lean();
    res.json({ success: true, data: branches });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * POST /api/admin/branches
 * Create a new branch entry (admin only).
 */
export const createBranch = async (req, res) => {
  try {
    const parsed = parseBranchPayload(req.body, { isPartial: false });
    if (parsed.error) {
      return res.status(400).json({ success: false, message: parsed.error });
    }

    const existing = await Branch.findOne({
      name: { $regex: new RegExp(`^${escapeRegex(parsed.data.name)}$`, 'i') },
    });
    if (existing) {
      return res.status(409).json({
        success: false,
        message: `Branch "${parsed.data.name}" already exists.`,
      });
    }

    const branch = await Branch.create({
      ...parsed.data,
      createdBy: req.user?._id || req.user?.id || null,
      updatedBy: req.user?._id || req.user?.id || null,
    });

    emitBranchesUpdated();
    res.status(201).json({ success: true, data: branch });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * PUT /api/admin/branches/:id
 * Update an existing branch entry (admin only).
 */
export const updateBranch = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid branch ID' });
    }

    const parsed = parseBranchPayload(req.body, { isPartial: true });
    if (parsed.error) {
      return res.status(400).json({ success: false, message: parsed.error });
    }

    const existingBranch = await Branch.findById(id);
    if (!existingBranch) {
      return res.status(404).json({ success: false, message: 'Branch not found' });
    }

    if (parsed.data.name) {
      const duplicate = await Branch.findOne({
        _id: { $ne: id },
        name: { $regex: new RegExp(`^${escapeRegex(parsed.data.name)}$`, 'i') },
      });
      if (duplicate) {
        return res.status(409).json({
          success: false,
          message: `Branch "${parsed.data.name}" already exists.`,
        });
      }
    }

    const updated = await Branch.findByIdAndUpdate(
      id,
      {
        $set: {
          ...parsed.data,
          updatedBy: req.user?._id || req.user?.id || null,
        },
      },
      { new: true, runValidators: true }
    );

    emitBranchesUpdated();
    res.json({ success: true, data: updated });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * PATCH /api/admin/branches/:id/toggle
 * Toggle active/inactive status for a branch (admin only).
 */
export const toggleBranchStatus = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid branch ID' });
    }

    const branch = await Branch.findById(id);
    if (!branch) {
      return res.status(404).json({ success: false, message: 'Branch not found' });
    }

    branch.isActive = !branch.isActive;
    branch.updatedBy = req.user?._id || req.user?.id || null;
    await branch.save();

    emitBranchesUpdated();
    res.json({ success: true, data: branch });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * DELETE /api/admin/branches/:id
 * Delete a branch entry (admin only).
 */
export const deleteBranch = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid branch ID' });
    }

    const deleted = await Branch.findByIdAndDelete(id);
    if (!deleted) {
      return res.status(404).json({ success: false, message: 'Branch not found' });
    }

    emitBranchesUpdated();
    res.json({ success: true, message: 'Branch deleted successfully' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

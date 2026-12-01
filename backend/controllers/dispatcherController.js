import { appendTimelineEvent } from '../utils/timelineHelper.js';
import Package from '../models/Package.js';
import User from '../models/User.js';
import PickupRequest from '../models/PickupRequest.js';
import CodHandover from '../models/CodHandover.js';
import mongoose from 'mongoose';
import { canTransition } from '../services/packageTransitions.js';
import { nowStr, escapeRegex } from '../utils/helpers.js';

// Out for Delivery means the package is on a rider's route, so it needs a rider.
// Dispatched and Arrived do not.
const RIDER_REQUIRED_STATUSES = ['Out for Delivery', 'Out of Delivery'];
// Statuses where a rider supplied with a bulk status change is assigned.
const RIDER_ASSIGNABLE_STATUSES = ['Dispatched', ...RIDER_REQUIRED_STATUSES];

// GET /api/dispatcher/pickups
export const getPickupRequests = async (req, res) => {
  try {
    const { status, vendorId, search } = req.query;
    const query = {};

    if (status) query.status = status;
    else query.status = { $in: ['pending', 'assigned'] };

    if (vendorId) query.vendorId = vendorId;

    const assignedPickups = await PickupRequest.find(query)
      .populate('packageId', 'trackingCode invoiceId customerName customerPhone address city amount status deliveryCharge weight')
      .populate('vendorId', 'name contact vendorMeta')
      .populate('assignedRiderId', 'name contact')
      .sort({ requestedAt: -1 })
      .lean();

    // Only include packages where status is explicitly 'Pick Up Requested' or already assigned
    const validPickups = assignedPickups.filter(p => 
      p.packageId && (p.packageId.status === 'Pick Up Requested' || p.status === 'assigned')
    );

    res.json({ success: true, data: validPickups });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// PUT /api/dispatcher/assign-pickup
export const assignRiderToPickup = async (req, res) => {
  try {
    const { pickupId, riderId } = req.body;

    const pickup = await PickupRequest.findById(pickupId);
    if (!pickup) {
      return res.status(404).json({ success: false, message: 'Pickup request not found.' });
    }

    const rider = await User.findOne({ _id: riderId, role: 'rider', status: 'Active' });
    if (!rider) {
      return res.status(404).json({ success: false, message: 'Active rider not found.' });
    }

    pickup.assignedRiderId = riderId;
    pickup.status = 'assigned';
    await pickup.save();

    // Update package
    const pkg = await Package.findById(pickup.packageId);
    if (pkg) {
      pkg.riderId = riderId;
      appendTimelineEvent(pkg, {
        time: nowStr(),
        status: 'Pickup Assigned',
        message: `Rider ${rider.name} assigned for pickup`,
        user: req.user.name,
      });
      await pkg.save();
    }

    if (req.io) {
      req.io.to(`user_${riderId}`).emit('notification', {
        title: 'New Pickup Assigned',
        message: `You have been assigned a new pickup request.`,
        type: 'new_order'
      });
    }

    res.json({ success: true, data: pickup });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// PUT /api/dispatcher/confirm-warehouse
export const confirmWarehouseArrival = async (req, res) => {
  try {
    const { packageId } = req.body;

    const pkg = await Package.findById(packageId);
    if (!pkg) {
      return res.status(404).json({ success: false, message: 'Package not found.' });
    }

    const transition = canTransition(pkg.status, 'In Warehouse', req.user.role);
    if (!transition.allowed) {
      return res.status(400).json({ success: false, message: transition.reason });
    }

    pkg.status = 'In Warehouse';
    pkg.riderId = null;
    appendTimelineEvent(pkg, {
      time: nowStr(),
      status: 'Arrived in Warehouse',
      message: 'Inbound scanned at central hub',
      user: req.user.name,
    });
    await pkg.save();

    // Update all active pickup requests for this package to prevent stuck duplicates
    await PickupRequest.updateMany(
      { packageId: pkg._id, status: { $in: ['pending', 'assigned'] } },
      { status: 'completed', completedAt: new Date() }
    );

    res.json({ success: true, data: pkg });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// PUT /api/dispatcher/assign-delivery
export const assignRiderForDelivery = async (req, res) => {
  try {
    const { packageId, riderId } = req.body;

    const pkg = await Package.findById(packageId);
    if (!pkg) {
      return res.status(404).json({ success: false, message: 'Package not found.' });
    }

    const transition = canTransition(pkg.status, 'Out for Delivery', req.user.role);
    if (!transition.allowed) {
      return res.status(400).json({ success: false, message: transition.reason });
    }

    const rider = await User.findOne({ _id: riderId, role: 'rider', status: 'Active' });
    if (!rider) {
      return res.status(404).json({ success: false, message: 'Rider not found.' });
    }

    pkg.riderId = riderId;
    pkg.status = 'Out for Delivery';
    appendTimelineEvent(pkg, {
      time: nowStr(),
      status: 'Sent to Delivery',
      message: `Assigned to Rider ${rider.name} for delivery route`,
      user: req.user.name,
    });
    await pkg.save();

    if (req.io) {
      req.io.to(`user_${riderId}`).emit('notification', {
        title: 'Delivery Assigned',
        message: `Package ${pkg.trackingCode} assigned to you for delivery.`,
        type: 'new_order'
      });
    }

    res.json({ success: true, data: pkg });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// PUT /api/dispatcher/bulk-assign
export const bulkAssignPackages = async (req, res) => {
  try {
    const { packageIds, riderId } = req.body;

    if (!packageIds?.length) {
      return res.status(400).json({ success: false, message: 'No packages selected.' });
    }

    const rider = await User.findOne({ _id: riderId, role: 'rider', status: 'Active' });
    if (!rider) {
      return res.status(404).json({ success: false, message: 'Rider not found.' });
    }

    // Batch fetch all eligible packages in one query
    const packages = await Package.find({
      _id: { $in: packageIds },
      status: { $in: ['Warehouse', 'In Warehouse', 'Sorted', 'Postponed', 'Arrived', 'Dispatched', 'Picked Up', 'Pending', 'Pick Up Requested'] },
    });

    const updated = [];
    for (const pkg of packages) {
      pkg.riderId = riderId;
      pkg.status = 'Out for Delivery';
      appendTimelineEvent(pkg, {
        time: nowStr(),
        status: 'Out for Delivery',
        message: `Bulk assigned to Rider ${rider.name}`,
        user: req.user.name,
      });
      await pkg.save();
      updated.push(pkg.trackingCode);
    }

    if (updated.length > 0 && req.io) {
      req.io.to(`user_${riderId}`).emit('notification', {
        title: 'Bulk Delivery Assigned',
        message: `You have been assigned ${updated.length} new packages for delivery.`,
        type: 'new_order'
      });
    }

    res.json({ success: true, data: { count: updated.length, trackingCodes: updated } });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// PUT /api/dispatcher/confirm-return
export const confirmReturn = async (req, res) => {
  try {
    const { packageId, type } = req.body; // type: 'rider' or 'vendor'

    const pkg = await Package.findById(packageId);
    if (!pkg) {
      return res.status(404).json({ success: false, message: 'Package not found.' });
    }

    if (type === 'rider') {
      pkg.rtvSignoff.riderReturned = true;
      appendTimelineEvent(pkg, {
        time: nowStr(),
        status: 'Rider Return Confirmed',
        message: 'Dispatcher confirmed physical return from rider',
        user: req.user.name,
      });
    } else if (type === 'vendor') {
      pkg.rtvSignoff.vendorReceived = true;
      pkg.status = 'Returned to Vendor';
      appendTimelineEvent(pkg, {
        time: nowStr(),
        status: 'Returned to Vendor',
        message: 'Package returned to vendor. RTV complete.',
        user: req.user.name,
      });
    }

    await pkg.save();
    res.json({ success: true, data: pkg });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// PUT /api/dispatcher/bulk-vendor-handover
export const bulkVendorHandover = async (req, res) => {
  try {
    const { packageIds } = req.body;

    if (!packageIds?.length) {
      return res.status(400).json({ success: false, message: 'No packages selected.' });
    }

    // Batch fetch all packages in one query
    const packages = await Package.find({ _id: { $in: packageIds } });

    const updated = [];
    for (const pkg of packages) {
      // Ensure it was physically returned by the rider first before handing to vendor
      if (!pkg.rtvSignoff?.riderReturned) continue;
      if (pkg.rtvSignoff?.vendorReceived) continue;

      pkg.rtvSignoff.vendorReceived = true;
      pkg.status = 'Returned to Vendor';
      appendTimelineEvent(pkg, {
        time: nowStr(),
        status: 'Returned to Vendor',
        message: 'Package returned to vendor. RTV complete.',
        user: req.user.name,
      });

      await pkg.save();
      updated.push(pkg.trackingCode);
    }

    res.json({ success: true, data: { count: updated.length, trackingCodes: updated } });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// PUT /api/dispatcher/bulk-status-update
export const bulkStatusUpdate = async (req, res) => {
  try {
    const { packageIds, status, reason, riderId } = req.body;

    if (!Array.isArray(packageIds) || packageIds.length === 0) {
      return res.status(400).json({ success: false, message: 'No packages selected.' });
    }
    if (!status) {
      return res.status(400).json({
        success: false,
        message: 'Status is required.',
      });
    }

    let rider = null;
    if (riderId) {
      rider = await User.findOne({ _id: riderId, role: 'rider', status: 'Active' });
      if (!rider) {
        return res.status(404).json({ success: false, message: 'Active rider not found.' });
      }
    }

    const packages = await Package.find({ _id: { $in: packageIds } });
    if (!packages.length) {
      return res.status(404).json({ success: false, message: 'No matching packages found.' });
    }

    if (RIDER_REQUIRED_STATUSES.includes(status) && !rider) {
      const missing = packages.filter((p) => !p.riderId).map((p) => p.trackingCode);
      if (missing.length) {
        return res.status(400).json({
          success: false,
          message: `Select a rider before setting "${status}". No rider assigned: ${missing.join(', ')}`,
          data: { missingRider: missing },
        });
      }
    }

    const updatedTrackingCodes = [];

    for (const pkg of packages) {
      pkg.status = status;
      if (rider && RIDER_ASSIGNABLE_STATUSES.includes(status)) {
        pkg.riderId = rider._id;
      }
      if (['In Warehouse', 'Warehouse', 'Arrived', 'Arrive'].includes(status)) {
        pkg.riderId = null;
      }
      if (status === 'Delivered') {
        pkg.deliveryDate = new Date();
      }

      appendTimelineEvent(pkg, {
        time: nowStr(),
        status: status,
        message: `Status changed to "${status}" by Dispatcher ${req.user?.name || ''}${reason ? `: ${reason}` : ''}`,
        user: req.user?.name || 'Dispatcher',
      });

      await pkg.save();
      updatedTrackingCodes.push(pkg.trackingCode);

      if (['In Warehouse', 'Warehouse', 'Arrived', 'Arrive', 'Delivered'].includes(status)) {
        await PickupRequest.updateMany(
          { packageId: pkg._id, status: { $in: ['pending', 'assigned'] } },
          { status: 'completed', completedAt: new Date() }
        );
      }
    }

    if (rider && RIDER_ASSIGNABLE_STATUSES.includes(status) && updatedTrackingCodes.length && req.io) {
      req.io.to(`user_${rider._id}`).emit('notification', {
        title: 'Delivery Assigned',
        message: `You have been assigned ${updatedTrackingCodes.length} package(s) (${status}).`,
        type: 'new_order'
      });
    }

    res.json({
      success: true,
      message: `Updated ${updatedTrackingCodes.length} package(s) to ${status}`,
      data: { count: updatedTrackingCodes.length, trackingCodes: updatedTrackingCodes },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// PUT /api/dispatcher/packages/:id/status
export const updateDispatcherPackageStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status, riderId, comments } = req.body;

    const pkg = await Package.findById(id);
    if (!pkg) {
      return res.status(404).json({ success: false, message: 'Package not found.' });
    }

    if (riderId !== undefined) {
      if (!riderId || riderId === 'null') {
        pkg.riderId = null;
      } else {
        const rider = await User.findOne({ _id: riderId, role: 'rider' });
        if (rider) pkg.riderId = rider._id;
      }
    } else if (['In Warehouse', 'Warehouse', 'Arrived', 'Arrive'].includes(status)) {
      pkg.riderId = null;
    }

    if (RIDER_REQUIRED_STATUSES.includes(status) && !pkg.riderId) {
      return res.status(400).json({
        success: false,
        message: `Assign a rider before setting "${status}" on ${pkg.trackingCode}.`,
      });
    }

    pkg.status = status;

    let timelineStatus = status;
    let timelineMsg = comments || `Status updated to "${status}" by Dispatcher`;

    if (status === 'Arrived') {
      timelineStatus = 'Arrived';
      timelineMsg = comments || 'Package arrived at warehouse';
      await PickupRequest.updateMany(
        { packageId: pkg._id, status: { $in: ['pending', 'assigned'] } },
        { status: 'completed', completedAt: new Date() }
      );
    } else if (status === 'In Warehouse') {
      timelineStatus = 'In Warehouse';
      timelineMsg = comments || 'Package stored in warehouse';
      await PickupRequest.updateMany(
        { packageId: pkg._id, status: { $in: ['pending', 'assigned'] } },
        { status: 'completed', completedAt: new Date() }
      );
    } else if (status === 'Dispatched') {
      timelineStatus = 'Dispatched';
      timelineMsg = comments || 'Package dispatched';
    } else if (status === 'Out for Delivery') {
      timelineStatus = 'Out for Delivery';
      timelineMsg = comments || 'Package out for delivery';
    }

    appendTimelineEvent(pkg, {
      time: nowStr(),
      status: timelineStatus,
      message: timelineMsg,
      user: req.user.name || 'Dispatcher',
    });

    await pkg.save();

    if (req.io) {
      if (pkg.riderId) {
        req.io.to(`user_${pkg.riderId}`).emit('notification', {
          title: `Package ${status}`,
          message: `Package ${pkg.trackingCode} is now ${status}`,
          type: 'info'
        });
      }
      if (pkg.vendorId) {
        req.io.to(`user_${pkg.vendorId}`).emit('notification', {
          title: `Package ${status}`,
          message: `Package ${pkg.trackingCode} is now ${status}`,
          type: 'info'
        });
      }
    }

    res.json({ success: true, data: pkg, message: `Package status updated to "${status}"` });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// GET /api/dispatcher/dashboard
export const getDispatcherDashboard = async (req, res) => {
  try {
    const [pickupsPending, inWarehouse, outForDelivery, returnedPending, activeRiders, unassigned, postponed, dispatched] = await Promise.all([
      PickupRequest.countDocuments({ status: 'pending' }),
      Package.countDocuments({ status: 'In Warehouse' }),
      Package.countDocuments({ status: 'Out for Delivery' }),
      Package.countDocuments({ status: { $in: ['Returned', 'Returned to Vendor'] } }),
      User.countDocuments({ role: 'rider', status: 'Active' }),
      Package.countDocuments({ status: 'In Warehouse', riderId: null }),
      Package.countDocuments({ status: 'Postponed' }),
      Package.countDocuments({ status: 'Dispatched' }),
    ]);

    res.json({
      success: true,
      data: { pickupsPending, inWarehouse, outForDelivery, returnedPending, activeRiders, unassigned, postponed, dispatched },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// GET /api/dispatcher/packages
export const getAllPackagesForDispatcher = async (req, res) => {
  try {
    const { status, search, riderId, vendorId, city, startDate, endDate, limit } = req.query;
    const filter = {};

    if (status && status !== 'all') {
      const statuses = status.split(',').map(s => s.trim()).filter(Boolean);
      const expandedStatuses = [];
      for (const st of statuses) {
        if (st === 'Warehouse' || st === 'In Warehouse') expandedStatuses.push('Warehouse', 'In Warehouse', 'Sorted');
        else if (st === 'Arrived' || st === 'Arrive') expandedStatuses.push('Arrived', 'Arrive');
        else if (st === 'Dispatched' || st === 'Dispatch') expandedStatuses.push('Dispatched', 'Dispatch');
        else if (st === 'Returned' || st === 'Returned to Vendor' || st === 'Cancelled') expandedStatuses.push('Returned', 'Returned to Vendor', 'Cancelled');
        else if (st === 'Exchange' || st === 'Exchanged') expandedStatuses.push('Exchange', 'Exchanged');
        else if (st === 'Out for Delivery' || st === 'Out of Delivery') expandedStatuses.push('Out for Delivery', 'Out of Delivery');
        else if (st === 'Pending') expandedStatuses.push('Pending');
        else if (st === 'Pick Up Requested') expandedStatuses.push('Pick Up Requested');
        else expandedStatuses.push(st);
      }
      filter.status = { $in: Array.from(new Set(expandedStatuses)) };
    } else {
      filter.status = { $ne: 'Pending' };
    }

    if (riderId) {
      if (riderId === 'unassigned' || riderId === 'null') {
        filter.riderId = null;
      } else if (mongoose.Types.ObjectId.isValid(riderId)) {
        filter.riderId = riderId;
      }
    }

    if (vendorId && mongoose.Types.ObjectId.isValid(vendorId)) {
      filter.vendorId = vendorId;
    }

    if (city) {
      filter.city = { $regex: escapeRegex(city), $options: 'i' };
    }

    if (startDate || endDate) {
      filter.createdAt = {};
      if (startDate) filter.createdAt.$gte = new Date(`${startDate}T00:00:00+05:45`);
      if (endDate) filter.createdAt.$lte = new Date(`${endDate}T23:59:59+05:45`);
    }

    if (search) {
      const escapedSearch = escapeRegex(search);
      const [matchingVendors, matchingRiders] = await Promise.all([
        User.find({
          role: 'vendor',
          $or: [
            { name: { $regex: escapedSearch, $options: 'i' } },
            { 'vendorMeta.shopName': { $regex: escapedSearch, $options: 'i' } }
          ]
        }).select('_id').lean(),
        User.find({
          role: 'rider',
          name: { $regex: escapedSearch, $options: 'i' }
        }).select('_id').lean()
      ]);

      const vendorIds = matchingVendors.map(v => v._id);
      const riderIds = matchingRiders.map(r => r._id);

      filter.$or = [
        { trackingCode: { $regex: escapedSearch, $options: 'i' } },
        { customerName: { $regex: escapedSearch, $options: 'i' } },
        { invoiceId: { $regex: escapedSearch, $options: 'i' } },
        { customerPhone: { $regex: escapedSearch, $options: 'i' } },
        { address: { $regex: escapedSearch, $options: 'i' } },
        { city: { $regex: escapedSearch, $options: 'i' } },
        { vendorId: { $in: vendorIds } },
        { riderId: { $in: riderIds } }
      ];
    }

    const maxLimit = Math.min(parseInt(limit) || 1500, 3000);
    const packages = await Package.find(filter)
      .populate('vendorId', 'name email vendorMeta')
      .populate('riderId', 'name contact phone')
      .sort({ updatedAt: -1, createdAt: -1 })
      .limit(maxLimit)
      .lean();

    res.json({ success: true, count: packages.length, data: packages });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// GET /api/dispatcher/riders
export const getAvailableRiders = async (req, res) => {
  try {
    const riders = await User.find({ role: 'rider', status: 'Active' })
      .select('name email contact')
      .sort({ name: 1 })
      .lean();

    const codAgg = await Package.aggregate([
      { $match: { status: 'Delivered', cashReconciled: false, deletedAt: null, riderId: { $in: riders.map(r => r._id) } } },
      { $group: { _id: '$riderId', totalCOD: { $sum: '$amount' } } }
    ]);

    const codMap = {};
    codAgg.forEach(c => codMap[c._id.toString()] = c.totalCOD);

    riders.forEach(r => {
      r.totalCOD = codMap[r._id.toString()] || 0;
    });

    res.json({ success: true, data: riders });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// GET /api/dispatcher/cod-handovers
export const getCodHandovers = async (req, res) => {
  try {
    const { status } = req.query;
    const filter = {};
    if (status && status !== 'all') filter.status = status;

    const handovers = await CodHandover.find(filter)
      .populate('riderId', 'name contact')
      .populate('verifiedBy', 'name')
      .sort({ createdAt: -1 })
      .lean();

    res.json({ success: true, data: handovers });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// PUT /api/dispatcher/cod-handovers/:id/verify
export const verifyCodHandover = async (req, res) => {
  try {
    const { id } = req.params;
    const { status, remarks } = req.body;

    const handover = await CodHandover.findById(id);
    if (!handover) return res.status(404).json({ success: false, message: 'Handover not found.' });

    if (handover.status !== 'Pending Verification') {
      return res.status(400).json({ success: false, message: 'Handover already processed.' });
    }

    handover.status = status; // 'Verified' or 'Rejected'
    handover.remarks = remarks || handover.remarks;
    handover.verifiedBy = req.user._id;
    handover.verifiedAt = new Date();

    await handover.save();

    if (status === 'Verified') {
      await Package.updateMany(
        { _id: { $in: handover.packageIds } },
        { $set: { cashReconciled: true } }
      );
    }

    if (req.io && handover.riderId) {
      req.io.to(`user_${handover.riderId}`).emit('notification', {
        id: `handover_${handover._id}_${Date.now()}`,
        title: status === 'Verified' ? 'COD Handover Verified' : 'COD Handover Rejected',
        message: status === 'Verified' 
          ? `Your COD handover of Rs. ${(handover.amount || 0).toLocaleString()} has been verified by ${req.user.name || 'Dispatcher'}.`
          : `Your COD handover of Rs. ${(handover.amount || 0).toLocaleString()} was rejected.${remarks ? ` Note: ${remarks}` : ''}`,
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        path: '/rider/wallet',
        type: status === 'Verified' ? 'success' : 'alert'
      });
    }

    res.json({ success: true, data: handover, message: `Handover ${status.toLowerCase()} successfully.` });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// GET /api/dispatcher/riders/:id/history
export const getRiderHistory = async (req, res) => {
  try {
    const { id } = req.params;
    const { status, vendorId, valley, startDate, endDate } = req.query;

    const rider = await User.findOne({ _id: id, role: 'rider' });
    if (!rider) {
      return res.status(404).json({ success: false, message: 'Rider not found.' });
    }

    const ridObjId = new mongoose.Types.ObjectId(id);

    // Base filter matching any package this rider has ever touched (assigned, timelines, etc.)
    const baseFilter = {
      $or: [
        { riderId: ridObjId },
        { 'timeline.user': rider.name },
        { 'timeline.message': { $regex: new RegExp(rider.name, 'i') } }
      ]
    };

    // Calculate absolute lifetime KPIs via aggregation (avoids loading all documents)
    const [statsResult] = await Package.aggregate([
      { $match: { ...baseFilter, deletedAt: null } },
      {
        $facet: {
          totalHandled: [{ $count: 'count' }],
          totalDelivered: [
            { $match: { status: 'Delivered' } },
            { $count: 'count' },
          ],
          totalFailedReturned: [
            { $match: { status: { $in: ['Cancelled', 'Returned', 'Returned to Vendor'] } } },
            { $count: 'count' },
          ],
          totalCODCollected: [
            { $match: { status: 'Delivered' } },
            { $group: { _id: null, total: { $sum: { $ifNull: ['$riderSubmission.amount', '$amount'] } } } },
          ],
          currentAssigned: [
            { $match: { riderId: ridObjId, status: { $in: ['Out for Delivery', 'Picked Up'] } } },
            { $count: 'count' },
          ],
          totalPickedUp: [
            { $match: { $or: [
              { status: { $in: ['Picked Up', 'Out for Delivery', 'Delivered', 'Postponed', 'Cancelled', 'Returned', 'Returned to Vendor'] } },
              { 'timeline.status': 'Picked Up' }
            ] } },
            { $count: 'count' },
          ],
        },
      },
    ]);

    const lifetimeStats = {
      totalHandled: statsResult.totalHandled[0]?.count || 0,
      totalPickedUp: statsResult.totalPickedUp[0]?.count || 0,
      totalDelivered: statsResult.totalDelivered[0]?.count || 0,
      totalFailedReturned: statsResult.totalFailedReturned[0]?.count || 0,
      totalCODCollected: statsResult.totalCODCollected[0]?.total || 0,
      currentAssigned: statsResult.currentAssigned[0]?.count || 0,
    };

    // Apply filtering query
    const filteredQuery = { ...baseFilter };

    if (status && status !== 'all') {
      filteredQuery.status = status;
    }

    if (vendorId && vendorId !== 'all') {
      filteredQuery.vendorId = vendorId;
    }

    if (valley === 'inside') {
      filteredQuery.outOfValley = false;
    } else if (valley === 'outside') {
      filteredQuery.outOfValley = true;
    }

    if (startDate || endDate) {
      filteredQuery.createdAt = {};
      if (startDate) { filteredQuery.createdAt.$gte = new Date(`${startDate}T00:00:00+05:45`); }
      if (endDate) { filteredQuery.createdAt.$lte = new Date(`${endDate}T23:59:59+05:45`); }
    }

    const packagesList = await Package.find(filteredQuery)
      .populate('vendorId', 'name vendorMeta')
      .populate('riderId', 'name')
      .sort({ createdAt: -1 })
      .lean();

    res.json({
      success: true,
      data: {
        rider: {
          id: rider._id,
          name: rider.name,
          email: rider.email,
          contact: rider.contact,
        },
        stats: lifetimeStats,
        packages: packagesList
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};




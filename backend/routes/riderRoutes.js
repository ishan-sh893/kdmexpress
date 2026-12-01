import express from 'express';
const router = express.Router();
import auth from '../middleware/auth.js';
import roleGuard from '../middleware/roleGuard.js';
import { 
  getMyDeliveries,
  updateDeliveryStatus,
  bulkDeliver,
  bulkPickup,
  getRiderSummary,
  submitCodHandover,
  getRiderCodHandovers,
 } from '../controllers/riderController.js';

// All routes require auth + rider role
router.use(auth, roleGuard('rider'));

router.get('/deliveries', getMyDeliveries);
router.put('/update-status', updateDeliveryStatus);
router.put('/bulk-deliver', bulkDeliver);
router.put('/bulk-pickup', bulkPickup);
router.get('/summary', getRiderSummary);
import { addPackageComment } from '../controllers/packageController.js';

router.post('/cod-handover', submitCodHandover);
router.get('/cod-handovers', getRiderCodHandovers);
router.post('/packages/:id/comments', addPackageComment);

export default router;

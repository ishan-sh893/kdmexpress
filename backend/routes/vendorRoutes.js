import express from 'express';
const router = express.Router();
import auth from '../middleware/auth.js';
import roleGuard from '../middleware/roleGuard.js';
import { 
  getNextInvoiceId,
  getVendorDashboard,
  getVendorPackages,
  createPickupRequest,
  createPackage,
  updatePackage,
  bulkCreatePackages,
  requestReturn,
  addComment,
  getFinance,
  requestSettlement,
  getSettlements,
  uploadCsv,
  getProducts,
  createProduct,
  updateProduct,
  deleteProduct,
  updateStock
 } from '../controllers/vendorController.js';
import multer from 'multer';
import { addPackageComment } from '../controllers/packageController.js';
import { getActiveBranches } from '../controllers/branchController.js';

// Multer config for CSV uploads - hardened with fileFilter and limits
const upload = multer({
  dest: 'uploads/',
  limits: { fileSize: 5 * 1024 * 1024 }, // Limit to 5MB
  fileFilter: (req, file, cb) => {
    const isCsv = file.mimetype === 'text/csv' || 
                  file.mimetype === 'application/vnd.ms-excel' ||
                  file.originalname.toLowerCase().endsWith('.csv');
    if (!isCsv) {
      return cb(new Error('Only CSV files are allowed'), false);
    }
    cb(null, true);
  }
});

// All routes require auth + vendor role
router.use(auth, roleGuard('vendor'));

router.get('/outside-valley-cities', async (req, res) => {
  try {
    const { getActiveCitiesController } = await import('../controllers/pricingController.js');
    return getActiveCitiesController(req, res);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});
router.get('/branches', getActiveBranches);

router.get('/next-invoice-id', getNextInvoiceId);
router.get('/dashboard', getVendorDashboard);
router.get('/packages', getVendorPackages);
router.post('/packages', createPackage);
router.put('/packages/:id', updatePackage);
router.post('/packages/bulk', bulkCreatePackages);
router.post('/packages/upload-csv', upload.single('file'), uploadCsv);
router.post('/pickup-request', createPickupRequest);
router.put('/packages/:id/return', requestReturn);
router.post('/packages/:id/comments', addPackageComment);
router.get('/finance', getFinance);

// Settlements
router.get('/settlements', getSettlements);
router.post('/settlements', requestSettlement);

// Products
router.get('/products', getProducts);
router.post('/products', createProduct);
router.put('/products/:id', updateProduct);
router.delete('/products/:id', deleteProduct);
router.patch('/products/:id/stock', updateStock);

export default router;

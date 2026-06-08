const express = require('express');
const multer = require('multer');
const {
  getProducts, getProduct, createProduct, updateProduct,
  deleteProduct, getByBarcode, getCategories, uploadProductsCSV
} = require('../controllers/productController');
const { protect, authorize } = require('../middleware/auth');

const router = express.Router();
const upload = multer({ dest: 'uploads/' }); // Saves uploaded files to backend/uploads temporarily

router.use(protect); // All product routes require auth

router.get('/categories', getCategories);
router.get('/barcode/:barcode', getByBarcode);
router.get('/', getProducts);
router.get('/:id', getProduct);
router.post('/upload', authorize('admin', 'staff'), upload.single('csvFile'), uploadProductsCSV);
router.post('/', authorize('admin', 'staff'), createProduct);
router.put('/:id', authorize('admin', 'staff'), updateProduct);
router.delete('/:id', authorize('admin'), deleteProduct);

module.exports = router;

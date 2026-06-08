const Product = require('../models/Product');
const logger = require('../utils/logger');
const fs = require('fs');
const csv = require('csv-parser');

// GET /api/products — with search, filter, pagination
exports.getProducts = async (req, res, next) => {
  try {
    const { search, category, lowStock, page = 1, limit = 50, sort = '-createdAt' } = req.query;

    const filter = { tenantId: req.tenantId, isActive: true };

    if (search) {
      filter.$or = [
        { name: { $regex: search, $options: 'i' } },
        { barcode: { $regex: search, $options: 'i' } },
      ];
    }
    if (category) filter.category = category;
    if (lowStock === 'true') {
      filter.$expr = { $lte: ['$stock', '$lowStockThreshold'] };
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);
    const [products, total] = await Promise.all([
      Product.find(filter).sort(sort).skip(skip).limit(parseInt(limit)),
      Product.countDocuments(filter),
    ]);

    res.json({
      success: true,
      count: products.length,
      total,
      totalPages: Math.ceil(total / parseInt(limit)),
      currentPage: parseInt(page),
      products,
    });
  } catch (error) {
    next(error);
  }
};

// GET /api/products/:id
exports.getProduct = async (req, res, next) => {
  try {
    const product = await Product.findOne({ _id: req.params.id, tenantId: req.tenantId });
    if (!product) return res.status(404).json({ success: false, message: 'Product not found' });
    res.json({ success: true, product });
  } catch (error) {
    next(error);
  }
};

// POST /api/products
exports.createProduct = async (req, res, next) => {
  try {
    const product = await Product.create({ ...req.body, tenantId: req.tenantId, createdBy: req.user._id });
    logger.info(`Product created: ${product.name} by ${req.user.email}`);
    res.status(201).json({ success: true, product });
  } catch (error) {
    next(error);
  }
};

// PUT /api/products/:id
exports.updateProduct = async (req, res, next) => {
  try {
    const product = await Product.findOneAndUpdate({ _id: req.params.id, tenantId: req.tenantId }, req.body, {
      new: true,
      runValidators: true,
    });
    if (!product) return res.status(404).json({ success: false, message: 'Product not found' });
    logger.info(`Product updated: ${product.name}`);
    res.json({ success: true, product });
  } catch (error) {
    next(error);
  }
};

// DELETE /api/products/:id (soft delete)
exports.deleteProduct = async (req, res, next) => {
  try {
    const product = await Product.findOneAndUpdate(
      { _id: req.params.id, tenantId: req.tenantId },
      { isActive: false },
      { new: true }
    );
    if (!product) return res.status(404).json({ success: false, message: 'Product not found' });
    logger.info(`Product deleted (soft): ${product.name}`);
    res.json({ success: true, message: 'Product deleted successfully' });
  } catch (error) {
    next(error);
  }
};

// GET /api/products/barcode/:barcode
exports.getByBarcode = async (req, res, next) => {
  try {
    const product = await Product.findOne({ tenantId: req.tenantId, barcode: req.params.barcode, isActive: true });
    if (!product) return res.status(404).json({ success: false, message: 'Product not found' });
    res.json({ success: true, product });
  } catch (error) {
    next(error);
  }
};

// GET /api/products/categories
exports.getCategories = async (req, res, next) => {
  try {
    const categories = await Product.distinct('category', { tenantId: req.tenantId, isActive: true });
    res.json({ success: true, categories });
  } catch (error) {
    next(error);
  }
};

// POST /api/products/upload
exports.uploadProductsCSV = async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'Please upload a CSV file' });
    }

    const results = [];
    let successCount = 0;
    let errorCount = 0;
    const errors = [];

    fs.createReadStream(req.file.path)
      .pipe(csv())
      .on('data', (data) => results.push(data))
      .on('end', async () => {
        const bulkOps = [];
        
        for (let i = 0; i < results.length; i++) {
          const row = results[i];
          try {
            const name = row['Name']?.trim();
            const category = row['Category']?.trim();
            const barcode = row['Barcode']?.trim();
            const mrp = parseFloat(row['MRP']);
            const sellingPrice = parseFloat(row['Selling Price']);
            const gstRate = parseInt(row['GST Rate']) || 0;
            const stock = parseInt(row['Stock']) || 0;
            const unit = row['Unit']?.trim() || 'pcs';

            if (!name || !category || isNaN(mrp) || isNaN(sellingPrice)) {
              errors.push(`Row ${i + 2}: Missing Name, Category, MRP, or Selling Price.`);
              errorCount++;
              continue;
            }

            const productData = {
              tenantId: req.tenantId,
              name,
              category,
              mrp,
              sellingPrice,
              gstRate,
              stock,
              unit,
              createdBy: req.user._id,
              isActive: true,
            };

            if (barcode && barcode !== '') {
              // Upsert by barcode
              productData.barcode = barcode;
              bulkOps.push({
                updateOne: {
                  filter: { tenantId: req.tenantId, barcode },
                  update: { $set: productData },
                  upsert: true
                }
              });
            } else {
              // Insert without barcode
              bulkOps.push({ insertOne: { document: productData } });
            }
            successCount++;
          } catch (err) {
            errors.push(`Row ${i + 2}: ${err.message}`);
            errorCount++;
          }
        }

        if (bulkOps.length > 0) {
          try {
            await Product.bulkWrite(bulkOps);
          } catch (err) {
            if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
            return next(err);
          }
        }
        
        if (fs.existsSync(req.file.path)) {
          fs.unlinkSync(req.file.path);
        }

        res.json({
          success: true,
          message: `CSV processing complete. Processed: ${successCount}, Errors: ${errorCount}`,
          processed: successCount,
          errors: errors
        });
      })
      .on('error', (err) => {
        if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
        next(err);
      });

  } catch (error) {
    if (req.file && fs.existsSync(req.file.path)) {
      fs.unlinkSync(req.file.path);
    }
    next(error);
  }
};

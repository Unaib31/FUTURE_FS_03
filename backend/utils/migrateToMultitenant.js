/**
 * One-time migration for legacy single-tenant data.
 * Usage:
 *   node utils/migrateToMultitenant.js
 *   node utils/migrateToMultitenant.js owner@example.com
 */
require('dotenv').config();
const mongoose = require('mongoose');

const connectDB = require('../config/db');
const User = require('../models/User');
const Product = require('../models/Product');
const Customer = require('../models/Customer');
const Bill = require('../models/Bill');

const dropIndexIfExists = async (model, indexName) => {
  try {
    await model.collection.dropIndex(indexName);
    console.log(`Dropped index ${model.collection.name}.${indexName}`);
  } catch (error) {
    if (error.codeName !== 'IndexNotFound') {
      throw error;
    }
  }
};

const run = async () => {
  await connectDB();

  const targetEmail = process.argv[2];
  let owner = null;

  if (targetEmail) {
    owner = await User.findOne({ email: targetEmail });
  }
  if (!owner) {
    owner = await User.findOne({ role: 'admin' }).sort('createdAt');
  }
  if (!owner) {
    owner = await User.findOne().sort('createdAt');
  }

  if (!owner) {
    throw new Error('No users found. Create a user first, then rerun migration.');
  }

  // Remove potentially incompatible legacy indexes before data backfill.
  await dropIndexIfExists(Product, 'tenantId_1_barcode_1');
  await dropIndexIfExists(Customer, 'tenantId_1_phone_1');

  const tenantId = owner.tenantId || owner._id || new mongoose.Types.ObjectId();

  await User.updateMany({ tenantId: { $exists: false } }, { $set: { tenantId } });
  await Product.updateMany({ tenantId: { $exists: false } }, { $set: { tenantId } });
  await Customer.updateMany({ tenantId: { $exists: false } }, { $set: { tenantId } });
  await Bill.updateMany({ tenantId: { $exists: false } }, { $set: { tenantId } });

  // Also normalize null tenant values.
  await User.updateMany({ tenantId: null }, { $set: { tenantId } });
  await Product.updateMany({ tenantId: null }, { $set: { tenantId } });
  await Customer.updateMany({ tenantId: null }, { $set: { tenantId } });
  await Bill.updateMany({ tenantId: null }, { $set: { tenantId } });

  console.log(`Migration complete. Legacy data assigned to tenant ${tenantId.toString()}`);
  await mongoose.connection.close();
};

run().catch(async (error) => {
  console.error('Migration failed:', error.message);
  if (mongoose.connection.readyState) {
    await mongoose.connection.close();
  }
  process.exit(1);
});

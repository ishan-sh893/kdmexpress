import mongoose from 'mongoose';

const branchContactSchema = new mongoose.Schema(
  {
    phone: {
      type: String,
      required: [true, 'Contact phone is required'],
      trim: true,
    },
    label: {
      type: String,
      trim: true,
      default: 'Main',
    },
  },
  { _id: false }
);

/**
 * Branch — Admin-managed Branch Directory entries displayed in Vendor Portal.
 */
const branchSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Branch name is required'],
      unique: true,
      trim: true,
    },
    arrivalTime: {
      type: String,
      trim: true,
      default: '',
    },
    district: {
      type: String,
      required: [true, 'District is required'],
      trim: true,
    },
    province: {
      type: String,
      required: [true, 'Province is required'],
      trim: true,
    },
    baseCharge: {
      type: Number,
      required: [true, 'Base charge is required'],
      min: [0, 'Base charge cannot be negative'],
      default: 0,
    },
    deliveryCharge: {
      type: Number,
      required: [true, 'Delivery charge is required'],
      min: [0, 'Delivery charge cannot be negative'],
      default: 0,
    },
    area: {
      type: String,
      trim: true,
      default: '',
    },
    contacts: {
      type: [branchContactSchema],
      default: [],
    },
    sortOrder: {
      type: Number,
      default: 0,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  { timestamps: true }
);

branchSchema.index({ isActive: 1, sortOrder: 1, createdAt: 1 });

export default mongoose.model('Branch', branchSchema);

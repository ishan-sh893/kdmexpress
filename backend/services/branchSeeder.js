import Branch from '../models/Branch.js';
import SystemSettings from '../models/SystemSettings.js';
import { logger } from '../config/logger.js';

export const DEFAULT_BRANCHES = [
  {
    name: 'Bhalubang Branch',
    arrivalTime: '10:00 AM – 2:00 PM',
    district: 'Dang',
    province: 'Lumbini',
    baseCharge: 80,
    deliveryCharge: 100,
    area: 'Ghorahi, Tulsipur, Lamahi, Deukhuri',
    contacts: [
      { phone: '9857041234', label: 'Main' },
      { phone: '9857045678', label: 'Backup' },
    ],
    sortOrder: 1,
    isActive: true,
  },
  {
    name: 'Pakhribas Dhankuta Branch',
    arrivalTime: '12:00 PM – 4:00 PM',
    district: 'Dhankuta',
    province: 'Koshi',
    baseCharge: 100,
    deliveryCharge: 130,
    area: 'Dhankuta Bazaar, Pakhribas, Chaubise, Hile',
    contacts: [{ phone: '9852067890', label: 'Main' }],
    sortOrder: 2,
    isActive: true,
  },
  {
    name: 'Haldibari Jhapa Branch',
    arrivalTime: '9:00 AM – 1:00 PM',
    district: 'Jhapa',
    province: 'Koshi',
    baseCharge: 70,
    deliveryCharge: 90,
    area: 'Birtamod, Bhadrapur, Arjundhara, Shivasataxi',
    contacts: [
      { phone: '9842011223', label: 'Main' },
      { phone: '9842099001', label: 'Alternate' },
    ],
    sortOrder: 3,
    isActive: true,
  },
  {
    name: 'Bauniya Branch',
    arrivalTime: '11:00 AM – 3:00 PM',
    district: 'Kailali',
    province: 'Sudurpaschim',
    baseCharge: 120,
    deliveryCharge: 150,
    area: 'Dhangadhi, Tikapur, Bhajani, Gauriganga',
    contacts: [{ phone: '9868031415', label: 'Main' }],
    sortOrder: 4,
    isActive: true,
  },
  {
    name: 'Bhurigaon Bardiya Branch',
    arrivalTime: '1:00 PM – 5:00 PM',
    district: 'Bardiya',
    province: 'Lumbini',
    baseCharge: 90,
    deliveryCharge: 120,
    area: 'Gulariya, Rajapur, Madhuban, Banbaasa',
    contacts: [
      { phone: '9857016162', label: 'Main' },
      { phone: '9857016163', label: 'Office' },
    ],
    sortOrder: 5,
    isActive: true,
  },
  {
    name: 'Pokhara Lakeside Branch',
    arrivalTime: '8:00 AM – 12:00 PM',
    district: 'Kaski',
    province: 'Gandaki',
    baseCharge: 75,
    deliveryCharge: 95,
    area: 'Lakeside, Newroad, Mahendrapul, Prithvichowk',
    contacts: [{ phone: '9856023456', label: 'Main' }],
    sortOrder: 6,
    isActive: true,
  },
  {
    name: 'Hetauda Branch',
    arrivalTime: '10:30 AM – 2:30 PM',
    district: 'Makwanpur',
    province: 'Bagmati',
    baseCharge: 65,
    deliveryCharge: 85,
    area: 'Hetauda Bazaar, Churiyamai, Bhimphedi, Lothar',
    contacts: [
      { phone: '9855045678', label: 'Main' },
      { phone: '9845001234', label: 'Backup' },
    ],
    sortOrder: 7,
    isActive: true,
  },
];

/**
 * Seeds the initial Branch Directory entries once when the collection has never been seeded.
 * Subsequent restarts never overwrite or resurrect deleted/edited branches.
 */
export async function seedDefaultBranches() {
  const settings = await SystemSettings.findById('global').lean();
  if (settings?.branchesSeeded) {
    return { seeded: false, count: 0 };
  }

  const existingCount = await Branch.countDocuments();
  let insertedCount = 0;

  if (existingCount === 0) {
    await Branch.insertMany(DEFAULT_BRANCHES);
    insertedCount = DEFAULT_BRANCHES.length;
    logger?.info?.(`Seeded ${insertedCount} default Branch Directory entries.`);
  }

  await SystemSettings.findByIdAndUpdate(
    'global',
    { $set: { branchesSeeded: true } },
    { upsert: true }
  );

  return { seeded: insertedCount > 0, count: insertedCount };
}

import { jest } from '@jest/globals';
import request from 'supertest';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { app } from '../../server.js';
import User from '../../models/User.js';
import Branch from '../../models/Branch.js';
import SystemSettings from '../../models/SystemSettings.js';
import { seedDefaultBranches, DEFAULT_BRANCHES } from '../../services/branchSeeder.js';

jest.setTimeout(30000);

let mongoServer;
let adminToken;
let vendorToken;

beforeAll(async () => {
  process.env.JWT_SECRET = 'testsecret';
  mongoServer = await MongoMemoryServer.create();
  const uri = mongoServer.getUri();

  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
  await mongoose.connect(uri);

  const [adminUser, vendorUser] = await Promise.all([
    User.create({
      name: 'Admin Branch Tester',
      email: 'admin-branch@test.com',
      password: 'password123',
      role: 'admin',
      contact: '9800000010',
      status: 'Active',
    }),
    User.create({
      name: 'Vendor Branch Tester',
      email: 'vendor-branch@test.com',
      password: 'password123',
      role: 'vendor',
      contact: '9800000011',
      status: 'Active',
    }),
  ]);

  adminToken = jwt.sign(
    { id: adminUser._id, role: adminUser.role },
    process.env.JWT_SECRET,
    { expiresIn: '1h' }
  );
  vendorToken = jwt.sign(
    { id: vendorUser._id, role: vendorUser.role },
    process.env.JWT_SECRET,
    { expiresIn: '1h' }
  );
});

beforeEach(async () => {
  await Branch.deleteMany({});
  await SystemSettings.deleteMany({});
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

describe('Branch Directory Admin & Vendor API', () => {
  it('blocks unauthenticated and vendor access to admin branch endpoints', async () => {
    const unauth = await request(app).get('/api/admin/branches');
    expect(unauth.status).toBe(401);

    const vendorRead = await request(app)
      .get('/api/admin/branches')
      .set('Authorization', `Bearer ${vendorToken}`);
    expect(vendorRead.status).toBe(403);

    const vendorCreate = await request(app)
      .post('/api/admin/branches')
      .set('Authorization', `Bearer ${vendorToken}`)
      .send({
        name: 'Unauthorized Branch',
        district: 'Kathmandu',
        province: 'Bagmati',
        baseCharge: 80,
        deliveryCharge: 100,
      });
    expect(vendorCreate.status).toBe(403);
  });

  it('allows admin to create, list, update, toggle, and delete branches and reflects active branches to vendors', async () => {
    // 1. Create
    const createRes = await request(app)
      .post('/api/admin/branches')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Butwal Hub',
        arrivalTime: '9:00 AM - 1:00 PM',
        district: 'Rupandehi',
        province: 'Lumbini',
        baseCharge: 90,
        deliveryCharge: 115,
        area: 'Traffic Chowk, Kalikanagar',
        contacts: [
          { phone: '9857011111', label: 'Main' },
          { phone: '', label: '' }, // blank contact row should be ignored cleanly
        ],
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.success).toBe(true);
    const branchId = createRes.body.data._id;
    expect(createRes.body.data.contacts).toHaveLength(1);

    // 2. Duplicate branch name rejected (case-insensitive)
    const dupRes = await request(app)
      .post('/api/admin/branches')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'butwal hub',
        district: 'Rupandehi',
        province: 'Lumbini',
        baseCharge: 90,
        deliveryCharge: 115,
      });
    expect(dupRes.status).toBe(409);

    // 3. Vendor sees active branch
    const vendorList1 = await request(app)
      .get('/api/vendor/branches')
      .set('Authorization', `Bearer ${vendorToken}`);
    expect(vendorList1.status).toBe(200);
    expect(vendorList1.body.data).toHaveLength(1);
    expect(vendorList1.body.data[0].name).toBe('Butwal Hub');

    // 4. Admin updates branch
    const updateRes = await request(app)
      .put(`/api/admin/branches/${branchId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        deliveryCharge: 125,
        area: 'Traffic Chowk, Golpark, Tilottama',
        contacts: [{ phone: '9857022222', label: 'Office' }],
      });
    expect(updateRes.status).toBe(200);
    expect(updateRes.body.data.deliveryCharge).toBe(125);
    expect(updateRes.body.data.contacts[0].phone).toBe('9857022222');

    // 5. Admin toggles inactive -> hidden from vendor, visible in admin
    const toggleRes = await request(app)
      .patch(`/api/admin/branches/${branchId}/toggle`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(toggleRes.status).toBe(200);
    expect(toggleRes.body.data.isActive).toBe(false);

    const vendorList2 = await request(app)
      .get('/api/vendor/branches')
      .set('Authorization', `Bearer ${vendorToken}`);
    expect(vendorList2.status).toBe(200);
    expect(vendorList2.body.data).toHaveLength(0);

    const adminList = await request(app)
      .get('/api/admin/branches')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminList.status).toBe(200);
    expect(adminList.body.data).toHaveLength(1);

    // 6. Admin deletes branch
    const deleteRes = await request(app)
      .delete(`/api/admin/branches/${branchId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(deleteRes.status).toBe(200);
    expect(await Branch.countDocuments()).toBe(0);
  });

  it('validates invalid branch payloads and IDs cleanly', async () => {
    const negChargeRes = await request(app)
      .post('/api/admin/branches')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Test Branch',
        district: 'Kaski',
        province: 'Gandaki',
        baseCharge: -10,
        deliveryCharge: 100,
      });
    expect(negChargeRes.status).toBe(400);

    const badIdRes = await request(app)
      .put('/api/admin/branches/not-an-object-id')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'X' });
    expect(badIdRes.status).toBe(400);
  });

  it('seeds default branches only once and does not resurrect deleted branches', async () => {
    const first = await seedDefaultBranches();
    expect(first.seeded).toBe(true);
    expect(first.count).toBe(DEFAULT_BRANCHES.length);
    expect(await Branch.countDocuments()).toBe(DEFAULT_BRANCHES.length);

    await Branch.deleteMany({});
    const second = await seedDefaultBranches();
    expect(second.seeded).toBe(false);
    expect(await Branch.countDocuments()).toBe(0);
  });
});

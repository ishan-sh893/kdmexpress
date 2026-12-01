import { jest } from '@jest/globals';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { app } from '../../server.js';
import User from '../../models/User.js';
import Package from '../../models/Package.js';

jest.setTimeout(30000);

let mongoServer;
let dispatcherToken;
let riderId, vendorId;

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  const mongoUri = mongoServer.getUri();
  process.env.MONGO_URI = mongoUri;
  process.env.JWT_SECRET = 'testsecret';
  await mongoose.connect(mongoUri);

  await User.create({ name: 'Dispatcher', email: 'd@test.com', password: 'password123', role: 'dispatcher' });
  const rider = await User.create({ name: 'Rider', email: 'r@test.com', password: 'password123', role: 'rider', status: 'Active' });
  const vendor = await User.create({ name: 'Vendor', email: 'v@test.com', password: 'password123', role: 'vendor' });
  riderId = rider._id;
  vendorId = vendor._id;

  dispatcherToken = (await request(app).post('/api/auth/login').send({ email: 'd@test.com', password: 'password123' })).body.token;
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

afterEach(async () => {
  await Package.deleteMany({});
});

let seq = 0;
const createPkg = (status, rider = null) => Package.create({
  trackingCode: `DR${Date.now()}${seq++}`,
  invoiceId: 'INV-TEST',
  vendorId,
  riderId: rider,
  customerName: 'Test',
  customerPhone: '9800000000',
  address: 'Kathmandu',
  amount: 1000,
  status,
});

const bulk = (body) => request(app)
  .put('/api/dispatcher/bulk-status-update')
  .set('Authorization', `Bearer ${dispatcherToken}`)
  .send(body);

describe('bulk-status-update: rider rules', () => {
  it.each(['Out for Delivery'])('rejects %s for packages without a rider and changes nothing', async (status) => {
    const a = await createPkg('Warehouse');
    const b = await createPkg('Warehouse', riderId);

    const res = await bulk({ packageIds: [a._id, b._id].map(String), status });

    expect(res.statusCode).toBe(400);
    expect(res.body.data.missingRider).toEqual([a.trackingCode]);
    expect((await Package.findById(a._id)).status).toBe('Warehouse');
    expect((await Package.findById(b._id)).status).toBe('Warehouse');
  });

  it('assigns the given rider when dispatching', async () => {
    const a = await createPkg('Warehouse');
    const res = await bulk({ packageIds: [String(a._id)], status: 'Dispatched', riderId: String(riderId) });

    expect(res.statusCode).toBe(200);
    const after = await Package.findById(a._id);
    expect(after.status).toBe('Dispatched');
    expect(String(after.riderId)).toBe(String(riderId));
  });

  it.each(['Dispatched', 'Arrived'])('allows %s without a rider', async (status) => {
    const a = await createPkg('Warehouse');
    const res = await bulk({ packageIds: [String(a._id)], status });
    expect(res.statusCode).toBe(200);
    const after = await Package.findById(a._id);
    expect(after.status).toBe(status);
    expect(after.riderId).toBeNull();
  });

  it('assigns the given rider for Out for Delivery', async () => {
    const a = await createPkg('Warehouse');
    const res = await bulk({ packageIds: [String(a._id)], status: 'Out for Delivery', riderId: String(riderId) });
    expect(res.statusCode).toBe(200);
    expect(String((await Package.findById(a._id)).riderId)).toBe(String(riderId));
  });

  it('allows Out for Delivery for packages that already have a rider', async () => {
    const a = await createPkg('Warehouse', riderId);
    const res = await bulk({ packageIds: [String(a._id)], status: 'Out for Delivery' });
    expect(res.statusCode).toBe(200);
    expect((await Package.findById(a._id)).status).toBe('Out for Delivery');
  });

  it('rejects an unknown rider', async () => {
    const a = await createPkg('Warehouse');
    const res = await bulk({ packageIds: [String(a._id)], status: 'Dispatched', riderId: String(new mongoose.Types.ObjectId()) });
    expect(res.statusCode).toBe(404);
    expect((await Package.findById(a._id)).status).toBe('Warehouse');
  });

  it('still allows non-dispatch statuses without a rider', async () => {
    const a = await createPkg('Dispatched');
    const res = await bulk({ packageIds: [String(a._id)], status: 'Warehouse' });
    expect(res.statusCode).toBe(200);
  });
});

describe('PUT /api/dispatcher/packages/:id/status', () => {
  const setStatus = (id, body) => request(app)
    .put(`/api/dispatcher/packages/${id}/status`)
    .set('Authorization', `Bearer ${dispatcherToken}`)
    .send(body);

  it('rejects Out for Delivery without a rider', async () => {
    const a = await createPkg('Warehouse');
    const res = await setStatus(a._id, { status: 'Out for Delivery' });
    expect(res.statusCode).toBe(400);
    expect((await Package.findById(a._id)).status).toBe('Warehouse');
  });

  it('accepts Dispatched without a rider', async () => {
    const a = await createPkg('Warehouse');
    const res = await setStatus(a._id, { status: 'Dispatched' });
    expect(res.statusCode).toBe(200);
    expect((await Package.findById(a._id)).status).toBe('Dispatched');
  });

  it('accepts Dispatched with a rider', async () => {
    const a = await createPkg('Warehouse');
    const res = await setStatus(a._id, { status: 'Dispatched', riderId: String(riderId) });
    expect(res.statusCode).toBe(200);
    expect(String((await Package.findById(a._id)).riderId)).toBe(String(riderId));
  });
});

describe('GET /api/dispatcher/dashboard', () => {
  it('counts Dispatched and Out for Delivery separately', async () => {
    await createPkg('Dispatched');
    await createPkg('Dispatched');
    await createPkg('Out for Delivery', riderId);
    await createPkg('Warehouse');
    const res = await request(app).get('/api/dispatcher/dashboard').set('Authorization', `Bearer ${dispatcherToken}`);
    expect(res.statusCode).toBe(200);
    expect(res.body.data.dispatched).toBe(2);
    expect(res.body.data.outForDelivery).toBe(1);
  });
});

import { jest } from '@jest/globals';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { app } from '../../server.js';
import User from '../../models/User.js';
import Package from '../../models/Package.js';
import { userOrIpKey } from '../../middleware/rateLimiter.js';

jest.setTimeout(30000);

let mongoServer;
let riderAToken, riderBToken;
let riderAId, riderBId, vendorId;

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  const mongoUri = mongoServer.getUri();
  process.env.MONGO_URI = mongoUri;
  process.env.JWT_SECRET = 'testsecret';
  await mongoose.connect(mongoUri);

  const riderA = await User.create({ name: 'Rider A', email: 'ra@test.com', password: 'password123', role: 'rider' });
  const riderB = await User.create({ name: 'Rider B', email: 'rb@test.com', password: 'password123', role: 'rider' });
  const vendor = await User.create({ name: 'Vendor', email: 'v@test.com', password: 'password123', role: 'vendor' });
  riderAId = riderA._id;
  riderBId = riderB._id;
  vendorId = vendor._id;

  const login = async (email) => (await request(app).post('/api/auth/login').send({ email, password: 'password123' })).body.token;
  riderAToken = await login('ra@test.com');
  riderBToken = await login('rb@test.com');
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

afterEach(async () => {
  await Package.deleteMany({});
});

let seq = 0;
const createPkg = (status, riderId, amount = 1000) => Package.create({
  trackingCode: `RT${Date.now()}${seq++}`,
  invoiceId: 'INV-TEST',
  vendorId,
  riderId,
  customerName: 'Test',
  customerPhone: '9800000000',
  address: 'Kathmandu',
  amount,
  status,
});

describe('PUT /api/rider/bulk-deliver', () => {
  it('delivers the rider\'s own packages in one request and reports the rest', async () => {
    const own1 = await createPkg('Out for Delivery', riderAId, 1500);
    const own2 = await createPkg('Out for Delivery', riderAId, 700);
    const other = await createPkg('Out for Delivery', riderBId);

    const res = await request(app)
      .put('/api/rider/bulk-deliver')
      .set('Authorization', `Bearer ${riderAToken}`)
      .send({ packageIds: [own1._id, own2._id, other._id].map(String) });

    expect(res.statusCode).toBe(200);
    expect(res.body.data.count).toBe(2);
    expect(res.body.data.failed).toHaveLength(1);
    expect(res.body.data.failed[0].packageId).toBe(String(other._id));

    const after1 = await Package.findById(own1._id);
    expect(after1.status).toBe('Delivered');
    expect(after1.riderSubmission.amount).toBe(1500);
    expect(after1.cashReconciled).toBe(false);
    expect((await Package.findById(own2._id)).riderSubmission.amount).toBe(700);
    expect((await Package.findById(other._id)).status).toBe('Out for Delivery');
  });

  it('rejects an empty selection', async () => {
    const res = await request(app)
      .put('/api/rider/bulk-deliver')
      .set('Authorization', `Bearer ${riderAToken}`)
      .send({ packageIds: [] });
    expect(res.statusCode).toBe(400);
  });

  it('rejects invalid ids', async () => {
    const res = await request(app)
      .put('/api/rider/bulk-deliver')
      .set('Authorization', `Bearer ${riderAToken}`)
      .send({ packageIds: ['not-an-id'] });
    expect(res.statusCode).toBe(400);
  });

  it('rejects more than 200 packages', async () => {
    const ids = Array.from({ length: 201 }, () => new mongoose.Types.ObjectId().toString());
    const res = await request(app)
      .put('/api/rider/bulk-deliver')
      .set('Authorization', `Bearer ${riderAToken}`)
      .send({ packageIds: ids });
    expect(res.statusCode).toBe(400);
  });
});

describe('rate limiter keying', () => {
  it('keys requests with a valid access token by user id', () => {
    const token = jwt.sign({ id: 'abc123', role: 'rider' }, process.env.JWT_SECRET);
    expect(userOrIpKey({ headers: { authorization: `Bearer ${token}` }, ip: '1.2.3.4' })).toBe('user:abc123');
  });

  it('falls back to the IP for missing or invalid tokens', () => {
    expect(userOrIpKey({ headers: {}, ip: '1.2.3.4' })).toBe('ip:1.2.3.4');
    expect(userOrIpKey({ headers: { authorization: 'Bearer garbage' }, ip: '1.2.3.4' })).toBe('ip:1.2.3.4');
  });

  it('gives riders behind the same IP separate budgets', async () => {
    for (let i = 0; i < 3; i++) {
      await request(app).get('/api/rider/summary').set('Authorization', `Bearer ${riderAToken}`);
    }
    const resA = await request(app).get('/api/rider/summary').set('Authorization', `Bearer ${riderAToken}`);
    const resB = await request(app).get('/api/rider/summary').set('Authorization', `Bearer ${riderBToken}`);

    const remainingA = Number(resA.headers['ratelimit-remaining']);
    const remainingB = Number(resB.headers['ratelimit-remaining']);
    // Same client IP (supertest), but B's budget is untouched by A's requests.
    expect(remainingB).toBeGreaterThan(remainingA);
    expect(remainingB).toBe(Number(resB.headers['ratelimit-limit']) - 1);
  });
});

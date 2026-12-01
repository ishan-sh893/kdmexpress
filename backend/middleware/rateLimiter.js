import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import jwt from 'jsonwebtoken';

// Key authenticated panels by user rather than IP. Riders on mobile data share
// carrier-NAT IPs, so per-IP limits throttle whole groups of riders at once.
// Requests without a valid access token fall back to the client IP.
export const userOrIpKey = (req) => {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    try {
      const { id } = jwt.verify(header.slice(7), process.env.JWT_SECRET);
      if (id) return `user:${id}`;
    } catch {
      // invalid/expired token: fall through to IP
    }
  }
  return `ip:${ipKeyGenerator(req.ip)}`;
};

// Public endpoints (tracking, home, contact, pricing)
export const publicLimiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minute
  max: 60, // 60 requests per minute per IP
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many requests. Please try again later.' },
});

// Authentication endpoints
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100, // 100 login/register attempts per 15 minutes per IP
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many auth attempts. Try again in 15 minutes.' },
});

// Vendor panel endpoints
export const vendorLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 300, // 300 requests per 15 minutes per vendor
  keyGenerator: userOrIpKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many vendor requests. Please try again later.' },
});

// Rider panel endpoints
export const riderLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  // The rider app polls ~3 requests every 15s (~250 per window when idle), so
  // leave headroom for status updates on top of that.
  max: 900, // 900 requests per 15 minutes per rider
  keyGenerator: userOrIpKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many rider requests. Please try again later.' },
});

// Warehouse Staff & Admin endpoints
export const staffLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 600, // 600 requests per 15 minutes per staff user
  keyGenerator: userOrIpKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many staff requests. Please try again later.' },
});

// Warehouse Arrival Scan Limiter
export const warehouseArrivalLimiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minute
  max: 30, // 30 requests per minute per IP to prevent rapid firing abuse
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many scans. Please pause and try again later.' },
});

const mongoose = require('mongoose');

// Fail fast instead of buffering queries while disconnected.
mongoose.set('bufferCommands', false);

// Cache the connection across serverless invocations (Vercel reuses warm containers).
const cache = global.mongoose || (global.mongoose = { conn: null, promise: null, lastError: null });

const DB_OPTIONS = {
  bufferCommands: false,
  serverSelectionTimeoutMS: 5000, // fail fast; Vercel function maxDuration is 30s
  socketTimeoutMS: 45000,
  maxPoolSize: 5,
  family: 4, // force IPv4 - avoids Vercel IPv6 resolution issues with Atlas
  autoIndex: process.env.NODE_ENV !== 'production',
};

/**
 * Connect to MongoDB, reusing the cached connection when possible.
 * Never calls process.exit(); callers should catch and return a JSON error.
 */
const connectDB = async () => {
  // Reuse a connection only when the socket is actually connected.
  if (cache.conn && mongoose.connection.readyState === 1) {
    return cache.conn;
  }

  // Drop stale cache entries (disconnected / disconnecting / error state).
  if (cache.conn && mongoose.connection.readyState !== 1) {
    cache.conn = null;
    cache.promise = null;
  }

  if (!process.env.MONGODB_URI) {
    const error = new Error('MONGODB_URI is not configured');
    error.statusCode = 503;
    error.errorCode = 'MONGODB_URI_MISSING';
    throw error;
  }

  if (!cache.promise) {
    console.log('[db] Creating new MongoDB connection...');

    cache.promise = mongoose
      .connect(process.env.MONGODB_URI, DB_OPTIONS)
      .then((mongooseInstance) => {
        cache.conn = mongooseInstance;
        cache.lastError = null;
        console.log(`[db] MongoDB connected: ${mongooseInstance.connection.host}`);
        return mongooseInstance;
      })
      .catch((error) => {
        // Clear the failed promise so the next request can retry.
        cache.conn = null;
        cache.promise = null;
        cache.lastError = error;

        console.error('[db] MongoDB connection failed:', error.message);

        const wrapped = new Error('Database connection failed');
        wrapped.statusCode = 503;
        wrapped.errorCode = 'DB_UNAVAILABLE';
        wrapped.cause = error;
        throw wrapped;
      });
  }

  try {
    cache.conn = await cache.promise;
    return cache.conn;
  } catch (error) {
    cache.conn = null;
    cache.promise = null;
    throw error;
  }
};

/**
 * Snapshot of the current connection state - safe to call at any time.
 */
const getDbState = () => {
  const readyState = mongoose.connection.readyState;
  const statusMap = {
    0: 'disconnected',
    1: 'connected',
    2: 'connecting',
    3: 'disconnecting',
  };

  return {
    status: statusMap[readyState] || 'unknown',
    readyState,
    connected: readyState === 1,
    lastError: cache.lastError ? cache.lastError.message : null,
  };
};

const isDbConnected = () => mongoose.connection.readyState === 1;

// Register listeners once per process. They only update the cache; they never exit.
if (!global.mongooseListenersAttached) {
  global.mongooseListenersAttached = true;

  mongoose.connection.on('disconnected', () => {
    console.warn('[db] MongoDB disconnected');
    cache.conn = null;
    cache.promise = null;
  });

  mongoose.connection.on('error', (error) => {
    console.error('[db] MongoDB connection error:', error.message);
    cache.lastError = error;
  });
}

module.exports = connectDB;
module.exports.getDbState = getDbState;
module.exports.isDbConnected = isDbConnected;

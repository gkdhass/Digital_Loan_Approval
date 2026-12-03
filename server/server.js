require('dotenv').config();

const express = require('express');
const cors = require('cors');

const connectDB = require('./config/db');
const errorHandler = require('./middleware/errorHandler');

const app = express();

const NODE_ENV = process.env.NODE_ENV || 'development';
const isVercel = process.env.VERCEL === '1' || Boolean(process.env.VERCEL_ENV);

// Required for the API to work. Missing values produce a clear JSON error,
// never a crash/exit.
const REQUIRED_ENV = ['MONGODB_URI', 'JWT_SECRET', 'CLIENT_URL'];

const getMissingEnv = () =>
  REQUIRED_ENV.filter((key) => !process.env[key] || !process.env[key].trim());

// Startup diagnostics (never throw/exit). The request middleware below turns
// missing variables into a clear JSON error.
const missingEnvAtBoot = getMissingEnv();
if (missingEnvAtBoot.length > 0) {
  console.error('[env] Missing required environment variables:', missingEnvAtBoot.join(', '));
} else {
  console.log('[env] Required environment variables are present');
}

// Vercel runs behind a proxy - required for req.ip / rate limiting / secure cookies.
app.set('trust proxy', 1);

// Never let an uncaught error kill the serverless function process.
process.on('uncaughtException', (error) => {
  console.error('💥 UNCAUGHT EXCEPTION:', error);
});

process.on('unhandledRejection', (reason) => {
  console.error('💥 UNHANDLED REJECTION:', reason);
});

// ---------------------------------------------------------------------------
// CORS (must run before env/DB checks so OPTIONS preflight always succeeds)
// ---------------------------------------------------------------------------
const normalizeOrigin = (origin) => origin.trim().replace(/\/+$/, '');

const configuredOrigins = [
  'https://gkbank.vercel.app',
  'http://localhost:5173',
  'http://localhost:5174',
  'http://localhost:3000',
  ...(process.env.CLIENT_URL
    ? process.env.CLIENT_URL.split(',').map(normalizeOrigin).filter(Boolean)
    : []),
];

const allowedOrigins = [...new Set(configuredOrigins.map(normalizeOrigin))];

const isAllowedOrigin = (origin) => {
  // Allow non-browser clients (curl/Postman/mobile) with no Origin header.
  if (!origin) return true;

  const normalized = normalizeOrigin(origin);

  if (allowedOrigins.includes(normalized)) return true;

  // Allow any localhost/127.0.0.1 port during development.
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(normalized)) return true;

  // Optionally allow Vercel preview deployments.
  if (
    (isVercel || process.env.ALLOW_VERCEL_PREVIEWS === 'true') &&
    /^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(normalized)
  ) {
    return true;
  }

  return false;
};

const corsOptions = {
  origin(origin, callback) {
    if (isAllowedOrigin(origin)) {
      return callback(null, true);
    }
    console.warn('[cors] Blocked origin:', origin);
    return callback(null, false);
  },
  credentials: true,
  methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Accept', 'Origin'],
  optionsSuccessStatus: 204,
  maxAge: 86400,
};

app.use(cors(corsOptions));
app.options('*', cors(corsOptions));

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

console.log('🔒 CORS allowed origins:', allowedOrigins);
console.log('🚀 Running on Vercel:', isVercel);

// ---------------------------------------------------------------------------
// Health check - deliberately registered BEFORE env/DB middleware so it can
// report misconfiguration or a down database without crashing.
// ---------------------------------------------------------------------------
const buildHealth = async ({ checkDatabase = false } = {}) => {
  const missingEnv = getMissingEnv();
  let database = connectDB.getDbState();

  if (checkDatabase && missingEnv.length === 0) {
    try {
      await connectDB();
      database = connectDB.getDbState();
    } catch (error) {
      database = {
        ...connectDB.getDbState(),
        error: error.cause?.message || error.message,
      };
    }
  }

  return {
    success: missingEnv.length === 0 && database.connected,
    status:
      missingEnv.length > 0
        ? 'misconfigured'
        : database.connected
          ? 'ok'
          : 'degraded',
    message:
      missingEnv.length > 0
        ? 'Server is running but required environment variables are missing'
        : 'Digital Loan Approval API is running',
    timestamp: new Date().toISOString(),
    environment: NODE_ENV,
    vercel: isVercel,
    database,
    missingEnv,
  };
};

app.get('/api/health', async (req, res) => {
  try {
    // Always respond 200 when the process itself is alive; "success"/"status"
    // communicate whether the DB is reachable.
    res.status(200).json(await buildHealth({ checkDatabase: true }));
  } catch (error) {
    res.status(200).json({
      success: false,
      status: 'error',
      message: 'Health check failed',
      error: error.message,
      timestamp: new Date().toISOString(),
    });
  }
});

app.get('/', async (req, res) => {
  const health = await buildHealth();
  res.status(200).json({
    success: true,
    message: 'Digital Loan Approval API is running',
    health: '/api/health',
    timestamp: new Date().toISOString(),
    environment: NODE_ENV,
    database: health.database,
    missingEnv: health.missingEnv,
  });
});

// ---------------------------------------------------------------------------
// Environment validation - returns JSON, never throws/exits.
// ---------------------------------------------------------------------------
app.use((req, res, next) => {
  const missingEnv = getMissingEnv();

  if (missingEnv.length > 0) {
    console.error('[env] Missing required environment variables:', missingEnv.join(', '));
    return res.status(500).json({
      success: false,
      errorCode: 'ENV_MISSING',
      message: 'Server misconfiguration: required environment variables are missing',
      missingEnv,
    });
  }

  next();
});

// ---------------------------------------------------------------------------
// Database connection - awaited before every route handler.
// ---------------------------------------------------------------------------
app.use(async (req, res, next) => {
  try {
    await connectDB();
    next();
  } catch (error) {
    console.error(
      '[db] Request blocked:',
      error.message,
      error.cause?.message ? `(${error.cause.message})` : ''
    );

    return res.status(503).json({
      success: false,
      errorCode: 'DB_UNAVAILABLE',
      message: 'Database is temporarily unavailable. Please try again in a few seconds.',
    });
  }
});

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------
app.use('/api/auth', require('./routes/authRoutes'));
app.use('/api/loan-types', require('./routes/loanTypeRoutes'));
app.use('/api/applications', require('./routes/applicationRoutes'));
app.use('/api/documents', require('./routes/documentRoutes'));
app.use('/api/notifications', require('./routes/notificationRoutes'));
app.use('/api/dashboard', require('./routes/dashboardRoutes'));
app.use('/api/admin', require('./routes/adminRoutes'));

// Unknown API route -> JSON 404 (not Express HTML).
app.use('/api', (req, res) => {
  res.status(404).json({
    success: false,
    message: `Route not found: ${req.method} ${req.originalUrl}`,
  });
});

// Error handler must be last.
app.use(errorHandler);

// ---------------------------------------------------------------------------
// Local development only. On Vercel the app is exported, never listening.
// ---------------------------------------------------------------------------
const PORT = process.env.PORT || 5000;

if (!isVercel) {
  const server = app.listen(PORT, () => {
    console.log(`🚀 Server running on port ${PORT}`);
    console.log(`📍 Environment: ${NODE_ENV}`);
  });

  server.on('error', (error) => {
    // Never exit: log and keep the process alive for diagnostics.
    console.error(`❌ Server error: ${error.message}`);
  });
}

module.exports = app;

// Centralized error handling middleware
const errorHandler = (err, req, res, next) => {
  console.error('Error:', err);

  let statusCode = err.statusCode || 500;
  let message = err.message || 'Internal Server Error';
  let errorCode = err.errorCode;

  // Mongoose validation error
  if (err.name === 'ValidationError') {
    statusCode = 400;
    const messages = Object.values(err.errors).map((e) => e.message);
    message = messages.join(', ');
    errorCode = 'VALIDATION_ERROR';
  }

  // Mongoose duplicate key error
  if (err.code === 11000) {
    statusCode = 400;
    const field = Object.keys(err.keyPattern || {})[0] || 'field';
    message = `${field} already exists`;
    errorCode = 'DUPLICATE_KEY';
  }

  // JWT errors
  if (err.name === 'JsonWebTokenError') {
    statusCode = 401;
    message = 'Invalid token';
    errorCode = 'TOKEN_INVALID';
  }

  if (err.name === 'TokenExpiredError') {
    statusCode = 401;
    message = 'Token expired';
    errorCode = 'TOKEN_EXPIRED';
  }

  // Malformed JSON body (body-parser)
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    statusCode = 400;
    message = 'Invalid JSON in request body';
    errorCode = 'INVALID_JSON';
  }

  // Mongoose CastError
  if (err.name === 'CastError') {
    statusCode = 400;
    message = `Invalid ${err.path}: ${err.value}`;
    errorCode = 'INVALID_ID';
  }

  // Database connectivity / selection timeouts -> 503, not 500.
  const isDatabaseError =
    errorCode === 'DB_UNAVAILABLE' ||
    errorCode === 'MONGODB_URI_MISSING' ||
    [
      'MongooseServerSelectionError',
      'MongoServerSelectionError',
      'MongoNetworkError',
      'MongoNetworkTimeoutError',
      'MongoNotConnectedError',
      'MongoTimeoutError',
      'MongooseError',
    ].includes(err.name);

  if (isDatabaseError) {
    statusCode = 503;
    message = 'Database is temporarily unavailable. Please try again in a few seconds.';
    errorCode = 'DB_UNAVAILABLE';
  }

  // Never leak internal messages/stacks for unexpected 5xx errors.
  if (statusCode >= 500 && !isDatabaseError) {
    message = 'Something went wrong on our end. Please try again shortly.';
  }

  res.status(statusCode).json({
    success: false,
    ...(errorCode && { errorCode }),
    message,
    ...(process.env.NODE_ENV === 'development' && { stack: err.stack }),
  });
};

module.exports = errorHandler;

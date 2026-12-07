/**
 * Wraps an Express 4 async route handler so rejected promises forward to the error middleware
 * instead of crashing the Node process.
 */
function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

module.exports = asyncHandler;

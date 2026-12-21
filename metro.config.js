const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
const enhance = config.server.enhanceMiddleware;

config.server.enhanceMiddleware = (middleware, server) => {
  const serve = enhance ? enhance(middleware, server) : middleware;
  return (req, res, next) => {
    // Android's multipart reader can drop a byte at a chunk boundary and
    // append a trailing CR. Serve the JS directly without progress chunks.
    if (req.headers.accept?.includes('multipart/mixed') &&
        req.url?.includes('.bundle?') && /[?&]platform=android(&|$)/.test(req.url)) {
      req.headers.accept = '*/*';
    }
    return serve(req, res, next);
  };
};

module.exports = config;

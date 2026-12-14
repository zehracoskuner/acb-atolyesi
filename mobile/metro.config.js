const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
config.watchFolders = [...config.watchFolders, path.resolve(__dirname, '../shared')];
config.resolver.assetExts.push('wasm');

// The Expo SQLite web worker relies on SharedArrayBuffer.
const enhanceMiddleware = config.server.enhanceMiddleware;
config.server.enhanceMiddleware = (middleware, server) => {
  const handler = enhanceMiddleware ? enhanceMiddleware(middleware, server) : middleware;
  return (req, res, next) => {
    res.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    return handler(req, res, next);
  };
};
// Expo embeds the API URL at bundle time, so a different Wi-Fi address needs a new transform cache key.
config.cacheVersion = `${config.cacheVersion || ''}:api=${process.env.EXPO_PUBLIC_API_URL || ''}`;

module.exports = config;

const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const config = getDefaultConfig(__dirname);

// .wasm files required by expo-sqlite on web
config.resolver.assetExts.push('wasm');

// Alias react-native-ble-plx to a no-op shim on web so it never gets bundled
const WEB_SHIMS = {
  'react-native-ble-plx': path.resolve(__dirname, 'src/shims/ble-plx.js'),
  'expo-dev-client':       path.resolve(__dirname, 'src/shims/expo-dev-client.js'),
};

config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (platform === 'web' && WEB_SHIMS[moduleName]) {
    return { filePath: WEB_SHIMS[moduleName], type: 'sourceFile' };
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;

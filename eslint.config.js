const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  { ignores: ['.expo/**', 'dist/**', 'design/**', 'creator-web/dist/**', 'admin-web/dist/**'] },
  expoConfig,
]);

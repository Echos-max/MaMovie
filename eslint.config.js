// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*', '.development-backups/**', 'modules/marco-cpython/ios/vendor/**', 'modules/marco-quickjs/ios/script-assets/**'],
  },
  {
    files: ['.development-tests/**/*.cjs', 'scripts/*.js'],
    languageOptions: { globals: { __dirname: 'readonly', Buffer: 'readonly' } },
  },
]);

import baseConfig from './vite.config';

const plugins = Array.isArray(baseConfig.plugins)
  ? baseConfig.plugins.filter((plugin) => plugin.name !== 'vite:basic-ssl')
  : [];

export default {
  ...baseConfig,
  plugins,
  server: {
    ...baseConfig.server,
    host: '127.0.0.1',
    port: 5175,
  },
};

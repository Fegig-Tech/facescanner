module.exports = function (api) {
  api.cache(true);
  return {
    presets: ['babel-preset-expo'],
    // Required by VisionCamera frame processors (face detection).
    plugins: ['react-native-worklets-core/plugin'],
  };
};

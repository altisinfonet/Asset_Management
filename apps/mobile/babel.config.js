// Expo's preset (also what jest-expo transforms tests with).
module.exports = function (api) {
  api.cache(true);
  return { presets: ['babel-preset-expo'] };
};

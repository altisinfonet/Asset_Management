// The live screen tests (src/integration/*.test.tsx) run in jest-expo's React Native environment, which
// has no working network `fetch`. This hands the tests Node's own fetch (from outside the test sandbox)
// as `__nodeFetch`; the tests install it, as is or answering like Expo's fetch, as the global `fetch`.
const Base = require(require('jest-expo/jest-preset').testEnvironment);

class LiveEnvironment extends Base {
  constructor(config, context) {
    super(config, context);
    this.global.__nodeFetch = globalThis.fetch.bind(globalThis);
  }
}

module.exports = LiveEnvironment;
module.exports.TestEnvironment = LiveEnvironment;

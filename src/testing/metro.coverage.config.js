// The Metro config of the E2E build (e2e/PROTOCOL.md → Coverage): the app's own
// metro.config.js, with istanbul counters added to the modules under src/
// (coverage-transformer.js), so the test bridge can tell which files a test ran. The E2E
// configuration points the bundle phase at this file (BUNDLE_CONFIG in project.pbxproj);
// every other build bundles with metro.config.js alone.
const {createHash} = require('crypto')
const fs = require('fs')
const path = require('path')
const config = require('../../metro.config.js')

const transformer = require.resolve('./coverage-transformer.js')
const version = createHash('sha256')
  .update(config.cacheVersion)
  .update(fs.readFileSync(__filename))
  .update(fs.readFileSync(transformer))

module.exports = {
  ...config,
  transformer: {...config.transformer, babelTransformerPath: transformer},
  // A cache of its own: Metro's key for a file doesn't say which Babel transformer it went through
  // (metro.config.js), so an instrumented module could end up in the app, or the other way round.
  cacheStores: ({FileStore}) => [
    new FileStore({root: path.join(__dirname, '../../build/metro-cache/coverage')}),
  ],
  cacheVersion: version.digest('hex'),
}

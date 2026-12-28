const {createHash} = require('crypto')
const fs = require('fs')
const path = require('path')
const {getDefaultConfig, mergeConfig} = require('@react-native/metro-config')
const {withNativeWind} = require('nativewind/metro')

const CACHE = path.join(__dirname, 'build/metro-cache')
const FILE_MAP = path.join(CACHE, 'file-map')
fs.mkdirSync(FILE_MAP, {recursive: true})

// Metro keeps the files it transformed. It looks them up by their content and the options of the
// build, but not by how they are transformed (NativeWind's transformer doesn't say), so the cache
// version has to cover that: the configs, the packages with their patches, and the images, because
// the module of an image also lists its @2x and @3x files. The names under src/ count too, not the
// contents: Babel's module-resolver rewrites a bare import (`lib/foo`) by which files exist.
// NativeWind's styles need nothing here: it generates them anew for every bundle, and Metro looks
// at their content.
const TRANSFORMED_BY = [
  'babel.config.js',
  'metro.config.js',
  'tailwind.config.js',
  'package.json',
  'bun.lock',
  'patches',
  'src/assets',
]

function files(name) {
  const file = path.join(__dirname, name)
  if (!fs.statSync(file).isDirectory()) return [name]
  return fs.readdirSync(file).sort().flatMap(child => files(path.join(name, child)))
}

const version = createHash('sha256')
for (const name of TRANSFORMED_BY.flatMap(files)) {
  const content = fs.readFileSync(path.join(__dirname, name))
  version.update(`${name} ${content.length}\n`).update(content)
}
version.update(files('src').join('\n'))

const config = mergeConfig(getDefaultConfig(__dirname), {
  cacheStores: ({FileStore}) => [new FileStore({root: path.join(CACHE, 'app')})],
  cacheVersion: version.digest('hex'),
  fileMapCacheDirectory: FILE_MAP,
})

module.exports = withNativeWind(config, {input: './src/global.css'})

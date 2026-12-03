// The example uses the package straight from this repository (a symlink), so
// Metro has to be told about that folder:
//
// - `watchFolders` lets Metro read the package's files, which live outside the app.
// - `nodeModulesPaths` is where the package's own imports (react, react-native,
//   the camera libraries) are found: in THIS app, so there is one copy of each.
//
// An app that installs the package from npm needs none of this.
const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const projectRoot = __dirname;
const sdk = path.resolve(projectRoot, '../../packages/react-native');

const config = getDefaultConfig(projectRoot);
config.watchFolders = [sdk];
config.resolver.nodeModulesPaths = [path.resolve(projectRoot, 'node_modules')];

module.exports = config;

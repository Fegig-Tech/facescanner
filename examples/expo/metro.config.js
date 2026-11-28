// The example uses the package straight from this repository (a symlink), so
// Metro has to watch that folder and must resolve React, React Native and the
// camera libraries from THIS app only. A second copy of React breaks hooks.
//
// An app that installs the package from npm needs none of this.
const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const projectRoot = __dirname;
const sdk = path.resolve(projectRoot, '../../packages/react-native');

const config = getDefaultConfig(projectRoot);
config.watchFolders = [sdk];
config.resolver.nodeModulesPaths = [path.resolve(projectRoot, 'node_modules')];
config.resolver.disableHierarchicalLookup = true;

module.exports = config;

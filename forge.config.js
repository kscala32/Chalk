module.exports = {
  packagerConfig: { electronZipDir: require('path').resolve(__dirname, '.cache/electron'), asar: true, extendInfo: { CFBundleDocumentTypes: [{ CFBundleTypeName: 'Visual Board', CFBundleTypeRole: 'Editor', LSHandlerRank: 'Owner', LSItemContentTypes: ['local.kevin.visualboard'] }], UTExportedTypeDeclarations: [{ UTTypeIdentifier: 'local.kevin.visualboard', UTTypeDescription: 'Visual Workspace Board', UTTypeConformsTo: ['public.json'], UTTypeTagSpecification: { 'public.filename-extension': ['visualboard'], 'public.mime-type': 'application/x-visualboard' } }] }, appBundleId: 'local.kevin.visualworkspace', executableName: 'Visual Workspace', osxSign: { identity: '-' } },
  makers: [{ name: '@electron-forge/maker-zip', platforms: ['darwin'] }],
  plugins: [{ name: '@electron-forge/plugin-webpack', config: {
    mainConfig: './webpack.main.config.js',
    renderer: { config: './webpack.renderer.config.js', entryPoints: [{ html: './src/index.html', js: './src/bootstrap.ts', name: 'main_window', preload: { js: './src/preload.ts' } }] }
  } }]
};

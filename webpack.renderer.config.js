const CopyPlugin = require('copy-webpack-plugin');
module.exports = {
  module: { rules: [
    { test: /chunk-K2UTITRG\.js$/, use: require('path').resolve(__dirname, 'scripts/local-font-loader.cjs') },
    { test: /\.m?js$/, resolve: { fullySpecified: false } },
    { test: /\.tsx?$/, exclude: /node_modules/, use: { loader: 'ts-loader', options: { transpileOnly: true } } },
    { test: /\.css$/, use: ['style-loader', 'css-loader'] },
    { test: /\.(woff2?|ttf)$/, type: 'asset/resource' }
  ] },
  resolve: { extensions: ['.js', '.ts', '.tsx'] },
  plugins: [new CopyPlugin({ patterns: [{ from: 'node_modules/@excalidraw/excalidraw/dist/prod/fonts', to: 'main_window/fonts' }] })]
};

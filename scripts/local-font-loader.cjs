// Excalidraw 0.18.1 always appends a CDN fallback, even with local assets configured.
// Keep the pinned bundle's fallback on the same packaged path as its primary fonts.
module.exports = function localFontFallback(source) {
  const expression = /`https:\/\/esm\.sh\/[\s\S]*?\/dist\/prod\/`/g;
  const matches = source.match(expression);
  if (!matches || matches.length !== 1) {
    throw new Error('Excalidraw font fallback changed. Review the offline font adapter before updating the SDK.');
  }
  return source.replace(expression, 'window.EXCALIDRAW_ASSET_PATH');
};

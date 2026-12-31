const BASE83 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~';

export function artworkBackgroundColor(blurhash: string | null) {
  if (!blurhash || blurhash.length !== 6 || blurhash[0] !== '0') return null;

  // A 1×1 BlurHash stores the image's average sRGB color in its DC component.
  let rgb = 0;
  for (const char of blurhash.slice(2)) {
    const digit = BASE83.indexOf(char);
    if (digit < 0) return null;
    rgb = rgb * 83 + digit;
  }
  if (rgb > 0xFFFFFF) return null;

  // Keep the artwork's hue while leaving contrast for the light home controls.
  const channels = [(rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255];
  return '#' + channels.map(channel => Math.round(12 + channel * 0.37).toString(16).padStart(2, '0')).join('');
}

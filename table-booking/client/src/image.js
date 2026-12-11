// Shrink a photo on the phone before upload: long side <= max px, WebP (JPEG where the
// browser cannot encode WebP). square=true crops the centre (used for the round logo).
export const prepareImage = async (file, { max = 1600, square = false } = {}) => {
  const bitmap = await createImageBitmap(file);
  let sx = 0; let sy = 0; let sw = bitmap.width; let sh = bitmap.height;
  if (square) { const side = Math.min(sw, sh); sx = (sw - side) / 2; sy = (sh - side) / 2; sw = side; sh = side; }
  const scale = Math.min(1, max / Math.max(sw, sh));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(sw * scale);
  canvas.height = Math.round(sh * scale);
  canvas.getContext('2d').drawImage(bitmap, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  const toBlob = (type, q) => new Promise((resolve) => canvas.toBlob(resolve, type, q));
  let blob = await toBlob('image/webp', 0.82);
  if (!blob || blob.type !== 'image/webp') blob = await toBlob('image/jpeg', 0.85);
  return blob;
};

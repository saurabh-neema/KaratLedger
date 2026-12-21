/**
 * Compresses selected or camera-captured karigar portraits to a compact
 * square JPEG data URL (max 320x320) for fast offline database storage.
 */
export function compressImageFile(file: File, maxSize = 320, quality = 0.82): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Unsupported image format.'));
      img.onload = () => {
        resolve(drawCroppedSquare(img, maxSize, quality));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function captureVideoFrame(
  video: HTMLVideoElement,
  maxSize = 320,
  quality = 0.82,
): string {
  return drawCroppedSquare(video, maxSize, quality);
}

function drawCroppedSquare(
  source: HTMLImageElement | HTMLVideoElement,
  maxSize: number,
  quality: number,
): string {
  const sw = source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
  const sh = source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight;
  const side = Math.min(sw || maxSize, sh || maxSize);
  const sx = Math.max(0, (sw - side) / 2);
  const sy = Math.max(0, (sh - side) / 2);

  const canvas = document.createElement('canvas');
  canvas.width = maxSize;
  canvas.height = maxSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context is unavailable.');
  }
  ctx.drawImage(source, sx, sy, side, side, 0, 0, maxSize, maxSize);
  return canvas.toDataURL('image/jpeg', quality);
}

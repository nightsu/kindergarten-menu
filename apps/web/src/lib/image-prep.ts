export interface PreparedMenuImage {
  blob: Blob;
  filename: string;
  originalBytes: number;
  preparedBytes: number;
  originalWidth: number;
  originalHeight: number;
  preparedWidth: number;
  preparedHeight: number;
  wasDownscaled: boolean;
}

const MAX_LONG_EDGE = 2048;
const JPEG_QUALITY = 0.88;

const UNSUPPORTED_FORMAT_ERROR =
  '暂不支持直接解码该图片格式，请使用 JPG/PNG/WebP 截图或照片';

function isKnownUnsupportedExtension(filename: string, mimeType: string): boolean {
  const lowerName = filename.toLowerCase();
  const lowerMime = mimeType.toLowerCase();
  if (lowerMime === 'image/svg+xml' || lowerName.endsWith('.svg')) {
    return true;
  }
  return false;
}

async function decodeWithImageBitmap(file: File): Promise<{
  source: ImageBitmap;
  width: number;
  height: number;
  release: () => void;
}> {
  const bitmap = await createImageBitmap(file, {
    imageOrientation: 'from-image',
  });
  return {
    source: bitmap,
    width: bitmap.width,
    height: bitmap.height,
    release: () => bitmap.close(),
  };
}

async function decodeWithHtmlImage(file: File): Promise<{
  source: HTMLImageElement;
  width: number;
  height: number;
  release: () => void;
}> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(UNSUPPORTED_FORMAT_ERROR));
      el.src = objectUrl;
    });
    return {
      source: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      release: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

/**
 * Honors EXIF orientation, downscales proportionally only when max(width, height) > 2048,
 * and re-encodes via canvas to JPEG (0.88) which automatically strips GPS/EXIF metadata.
 */
export async function prepareMenuImageForUpload(
  file: File,
): Promise<PreparedMenuImage> {
  if (isKnownUnsupportedExtension(file.name, file.type)) {
    throw new Error(UNSUPPORTED_FORMAT_ERROR);
  }

  let decoded: {
    source: CanvasImageSource;
    width: number;
    height: number;
    release: () => void;
  };

  try {
    decoded = await decodeWithHtmlImage(file);
  } catch {
    try {
      if (typeof createImageBitmap === 'function') {
        decoded = await decodeWithImageBitmap(file);
      } else {
        throw new Error(UNSUPPORTED_FORMAT_ERROR);
      }
    } catch {
      throw new Error(UNSUPPORTED_FORMAT_ERROR);
    }
  }

  try {
    const { width: originalWidth, height: originalHeight } = decoded;
    if (originalWidth <= 0 || originalHeight <= 0) {
      throw new Error(UNSUPPORTED_FORMAT_ERROR);
    }

    const longEdge = Math.max(originalWidth, originalHeight);
    const scale = longEdge > MAX_LONG_EDGE ? MAX_LONG_EDGE / longEdge : 1;
    const preparedWidth = Math.max(1, Math.round(originalWidth * scale));
    const preparedHeight = Math.max(1, Math.round(originalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = preparedWidth;
    canvas.height = preparedHeight;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('浏览器不支持 Canvas 图像处理，请更换现代浏览器重试');
    }

    // Fill warm white paper backdrop in case source PNG/WebP has transparency
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, preparedWidth, preparedHeight);
    ctx.drawImage(decoded.source, 0, 0, preparedWidth, preparedHeight);

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (result) => {
          if (result) {
            resolve(result);
          } else {
            reject(new Error('图片压缩导出失败，请重试'));
          }
        },
        'image/jpeg',
        JPEG_QUALITY,
      );
    });

    const baseName = file.name.replace(/\.[^.]+$/, '') || 'menu';

    return {
      blob,
      filename: `${baseName}.jpg`,
      originalBytes: file.size,
      preparedBytes: blob.size,
      originalWidth,
      originalHeight,
      preparedWidth,
      preparedHeight,
      wasDownscaled: scale < 1,
    };
  } finally {
    decoded.release();
  }
}

export function formatFileSizeKb(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

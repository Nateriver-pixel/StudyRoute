export interface CompressedImage {
  dataUrl: string;
  base64: string;
  mimeType: string;
}

/**
 * 画像を <canvas> で長辺 maxSide 以下・JPEG quality にリサイズ＆圧縮して base64 化する。
 * スマホの高解像度写真でサーバーレス関数のリクエスト上限（4.5MB等）を超えるのを防ぐ。
 */
export async function compressImageToBase64(
  file: Blob,
  maxSide = 1600,
  quality = 0.8,
): Promise<CompressedImage> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("画像の読み込みに失敗しました。"));
      image.src = objectUrl;
    });

    let { width, height } = img;
    if (width > maxSide || height > maxSide) {
      if (width >= height) {
        height = Math.round((height * maxSide) / width);
        width = maxSide;
      } else {
        width = Math.round((width * maxSide) / height);
        height = maxSide;
      }
    }

    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, width);
    canvas.height = Math.max(1, height);

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Canvas の初期化に失敗しました。");
    }

    // 透過PNGなどをJPEGに変換する際の黒背景化を防ぐため白で塗る
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    const mimeType = "image/jpeg";
    const dataUrl = canvas.toDataURL(mimeType, quality);
    const base64 = dataUrl.includes(",") ? dataUrl.split(",")[1] : dataUrl;

    return { dataUrl, base64, mimeType };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * ファイルを圧縮せずそのまま Base64 化する（PDFなど画像以外の添付用）。
 */
export async function readFileAsBase64(file: Blob): Promise<CompressedImage> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("ファイルの読み込みに失敗しました。"));
      }
    };
    reader.onerror = () =>
      reject(new Error("ファイルの読み込みに失敗しました。"));
    reader.readAsDataURL(file);
  });

  const base64 = dataUrl.includes(",") ? dataUrl.split(",")[1] : dataUrl;
  const mimeType = file.type || "application/pdf";
  return { dataUrl, base64, mimeType };
}

/**
 * ClipboardEvent から画像ファイルを取り出す。見つからなければ null を返す。
 */
export function extractImageFromClipboard(event: ClipboardEvent): File | null {
  const items = event.clipboardData?.items;
  if (!items) return null;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.type.startsWith("image/")) {
      return item.getAsFile();
    }
  }
  return null;
}

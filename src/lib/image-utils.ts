import { z } from "zod";

export const MAX_IMAGE_MB = 8;
export const MAX_PDF_MB = 10;
export const MAX_IMAGE_DIMENSION = 1600;
export const IMAGE_QUALITY = 0.85;

export type ImageCrop = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

export const SUPPORTED_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

export function validateImageFile(file: File): void {
  if (!SUPPORTED_IMAGE_TYPES.has(file.type)) {
    throw new Error("Unsupported image type. Use PNG, JPEG, or WebP.");
  }
  if (file.size > MAX_IMAGE_MB * 1024 * 1024) {
    throw new Error("Image is too large (max 8 MB). Please crop or downscale before uploading.");
  }
}

export function validatePdfFile(file: File): void {
  if (file.type !== "application/pdf") {
    throw new Error("Unsupported file type. Upload a PDF.");
  }
  if (file.size > MAX_PDF_MB * 1024 * 1024) {
    throw new Error("PDF is too large (max 10 MB).");
  }
}

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", (): void => {
      const result = z.string().safeParse(reader.result);
      if (!result.success) {
        reject(new Error("Could not read file."));
        return;
      }
      resolve(result.data.split(",")[1] ?? "");
    });
    reader.addEventListener("error", (): void => { reject(new Error("Could not read file.")); });
    reader.readAsDataURL(file);
  });
}

export function downscaleImageFile(file: File, crop?: ImageCrop): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.addEventListener("load", (): void => {
      URL.revokeObjectURL(url);
      const source = crop ?? { x: 0, y: 0, width: img.naturalWidth, height: img.naturalHeight };
      if (source.width <= 0 || source.height <= 0) {
        reject(new Error("Crop selection is empty."));
        return;
      }
      let width = source.width;
      let height = source.height;
      if (width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION) {
        const scale = Math.min(MAX_IMAGE_DIMENSION / width, MAX_IMAGE_DIMENSION / height);
        width = Math.round(width * scale);
        height = Math.round(height * scale);
      }
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (ctx === null) {
        reject(new Error("Could not create canvas context."));
        return;
      }
      ctx.drawImage(img, source.x, source.y, source.width, source.height, 0, 0, width, height);
      const dataUrl = canvas.toDataURL("image/jpeg", IMAGE_QUALITY);
      resolve(dataUrl.split(",")[1] ?? "");
    });
    img.addEventListener("error", (): void => {
      URL.revokeObjectURL(url);
      reject(new Error("Failed to load image."));
    });
    img.src = url;
  });
}

import multer from "multer";
import sharp from "sharp";
import { optimizePortrait } from "../services/characterPortraits.js";

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_PIXELS = 40_000_000; // Includes every frame of animated images.
const MIME = { jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif" };

async function fitImageToLimit(bytes, meta, inputOptions, maxBytes) {
  const deadline = performance.now() + 10_000;
  const compression = meta.format === "png"
    ? [{ compressionLevel: 9, ...(meta.isPalette && { palette: true, effort: 3 }) }]
    : [{ quality: 72 }, { quality: 60 }];

  async function encode(outputOptions, edge) {
    const seconds = Math.ceil((deadline - performance.now()) / 1000);
    if (seconds <= 0) return null;
    // Each retry starts from the original, already validated by the full encode.
    const image = sharp(bytes, inputOptions).rotate().timeout({ seconds });
    if (edge) image.resize({ width: edge, height: edge, fit: "inside", withoutEnlargement: true });
    try {
      return await image.toFormat(meta.format, outputOptions).toBuffer();
    } catch (error) {
      if (performance.now() >= deadline) return null;
      throw error;
    }
  }

  let candidate;
  for (const outputOptions of compression) {
    candidate = await encode(outputOptions);
    if (!candidate || candidate.length <= maxBytes) return candidate;
  }

  // Estimate the next size from the encoded bytes and pixel area. The safety
  // margin also accounts for formats whose size doesn't track area precisely.
  let edge = Math.max(meta.width, meta.pageHeight || meta.height);
  for (let attempt = 0; attempt < 4 && edge > 1; attempt++) {
    const scale = Math.min(0.85, 0.9 * Math.sqrt(maxBytes / candidate.length));
    edge = Math.max(1, Math.floor(edge * scale));
    candidate = await encode(compression.at(-1), edge);
    if (!candidate || candidate.length <= maxBytes) return candidate;
  }
  return null;
}

export function imageUpload(field, formats = Object.keys(MIME), { maxBytes = MAX_IMAGE_BYTES, portrait = false, fitToLimit = false } = {}) {
  const allowedMimes = formats.map(format => MIME[format]);
  const sizeLabel = `${maxBytes / 1024 / 1024} MB`;
  const receive = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxBytes + (portrait ? 1 : 0), files: 1, fields: 0, parts: 2 },
  }).single(field);

  return (req, res, next) => receive(req, res, async (err) => {
    const reject = (code, message) => res.status(400).json({ code, message });
    if (err?.code === "LIMIT_FILE_SIZE" || req.file?.size > maxBytes) {
      return reject("IMAGE_FILE_TOO_LARGE", `Dosya boyutu ${sizeLabel} sınırını aşıyor.`);
    }
    if (err) return reject("IMAGE_UPLOAD_INVALID", "Geçersiz dosya yükleme isteği.");
    if (!req.file) return reject("IMAGE_FILE_REQUIRED", "Yüklemek için bir görsel seçin.");
    if (!allowedMimes.includes(req.file.mimetype)) {
      return reject("IMAGE_FORMAT_UNSUPPORTED", `${formats.map(format => format.toUpperCase()).join(", ")} biçiminde bir görsel seçin.`);
    }
    try {
      const options = { failOn: "warning", limitInputPixels: MAX_PIXELS, animated: true };
      const meta = await sharp(req.file.buffer, options).metadata();
      if (MIME[meta.format] !== req.file.mimetype) {
        return reject("IMAGE_CONTENT_INVALID", "Görselin içeriği bildirilen dosya biçimiyle eşleşmiyor.");
      }
      if (!meta.width || !meta.height ||
          meta.width * (meta.pageHeight || meta.height) * (meta.pages || 1) > MAX_PIXELS ||
          (meta.pages || 1) > (portrait ? 1 : 200)) throw new Error("Invalid image");
      // Decode all pixels/frames, strip metadata and trailing payloads, and encode
      // the same supported format. Metadata/signature checks alone are insufficient.
      const format = portrait ? "webp" : meta.format;
      let buffer = portrait ? await optimizePortrait(req.file.buffer) :
        await sharp(req.file.buffer, options).rotate().timeout({ seconds: 10 }).toFormat(format).toBuffer();
      if (fitToLimit && !portrait && buffer.length > maxBytes) {
        buffer = await fitImageToLimit(req.file.buffer, meta, options, maxBytes);
      }
      if (!buffer || buffer.length > maxBytes) {
        return reject("IMAGE_ENCODED_TOO_LARGE", fitToLimit
          ? `Görsel güvenli biçimde işlenerek ${sizeLabel} sınırına indirilemedi.`
          : `Görsel güvenli biçimde yeniden işlendikten sonra ${sizeLabel} sınırını aştı. Daha küçük bir görsel seçin.`);
      }
      req.file.buffer = buffer;
      req.file.size = buffer.length;
      req.file.mimetype = MIME[format];
    } catch {
      return reject("IMAGE_CONTENT_INVALID",
        "Görselin içeriği doğrulanamadı. Dosya bozuk olabilir veya görselin piksel ya da kare sayısı sınırı aşmış olabilir.");
    }
    next();
  });
}

import type { ImageMimeType, MessageAttachment } from '../types/chat';
import { sanitizeFilename } from './sanitize';

const MAX_IMAGE_INPUT_BYTES = 15 * 1024 * 1024; // 15MB
const MAX_IMAGE_DIMENSION = 1568;
const MAX_TEXT_FILE_BYTES = 1 * 1024 * 1024; // 1MB raw
const MAX_PDF_FILE_BYTES = 15 * 1024 * 1024; // 15MB PDF
const MAX_EXTRACTED_CHARS = 90_000; // safely below 100k server limit per part

const IMAGE_MIME_SET = new Set<string>(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

const TEXT_EXTENSIONS = new Set([
  'txt',
  'md',
  'markdown',
  'json',
  'jsonl',
  'csv',
  'tsv',
  'yaml',
  'yml',
  'toml',
  'xml',
  'html',
  'htm',
  'css',
  'scss',
  'js',
  'mjs',
  'cjs',
  'jsx',
  'ts',
  'tsx',
  'py',
  'rb',
  'go',
  'rs',
  'java',
  'kt',
  'c',
  'h',
  'cpp',
  'hpp',
  'cs',
  'php',
  'sh',
  'bash',
  'zsh',
  'ps1',
  'sql',
  'graphql',
  'gql',
  'env',
  'ini',
  'cfg',
  'conf',
  'log',
  'svg',
  'dockerfile',
]);

function getExtension(filename: string): string {
  const base = filename.toLowerCase().trim();
  const idx = base.lastIndexOf('.');
  return idx >= 0 ? base.slice(idx + 1) : base;
}

function isTextFile(file: File): boolean {
  if (file.type.startsWith('text/')) return true;
  if (
    file.type === 'application/json' ||
    file.type === 'application/xml' ||
    file.type === 'application/javascript' ||
    file.type === 'application/x-javascript' ||
    file.type === 'application/typescript' ||
    file.type === 'image/svg+xml'
  ) {
    return true;
  }
  const ext = getExtension(file.name);
  return TEXT_EXTENSIONS.has(ext);
}

function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode image file.'));
    img.src = src;
  });
}

async function processImageFile(file: File, safeName: string): Promise<MessageAttachment> {
  if (file.size > MAX_IMAGE_INPUT_BYTES) {
    throw new Error(`Image "${safeName}" exceeds the 15 MB limit.`);
  }

  const originalDataUrl = await readFileAsDataUrl(file);
  const img = await loadImageElement(originalDataUrl);
  const { naturalWidth, naturalHeight } = img;

  const needsResize = naturalWidth > MAX_IMAGE_DIMENSION || naturalHeight > MAX_IMAGE_DIMENSION;
  let finalMime: ImageMimeType = (
    IMAGE_MIME_SET.has(file.type) ? file.type : 'image/png'
  ) as ImageMimeType;

  // Keep small animated GIFs untouched if within max dimensions
  if (finalMime === 'image/gif' && !needsResize) {
    const base64 = originalDataUrl.split(',')[1] ?? '';
    return {
      id: crypto.randomUUID(),
      kind: 'image',
      name: safeName,
      mimeType: finalMime,
      sizeBytes: file.size,
      dataBase64: base64,
      previewUrl: originalDataUrl,
      width: naturalWidth,
      height: naturalHeight,
    };
  }

  const scale = needsResize
    ? MAX_IMAGE_DIMENSION / Math.max(naturalWidth, naturalHeight)
    : 1;
  const targetWidth = Math.max(1, Math.round(naturalWidth * scale));
  const targetHeight = Math.max(1, Math.round(naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable for image processing.');
  }
  ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

  if (finalMime === 'image/gif') {
    finalMime = 'image/png';
  }
  const quality = finalMime === 'image/jpeg' || finalMime === 'image/webp' ? 0.9 : undefined;
  const outputUrl = canvas.toDataURL(finalMime, quality);
  const base64 = outputUrl.split(',')[1] ?? '';

  return {
    id: crypto.randomUUID(),
    kind: 'image',
    name: safeName,
    mimeType: finalMime,
    sizeBytes: Math.round((base64.length * 3) / 4),
    dataBase64: base64,
    previewUrl: outputUrl,
    width: targetWidth,
    height: targetHeight,
  };
}

async function extractPdfAttachments(file: File, safeName: string): Promise<MessageAttachment[]> {
  if (file.size > MAX_PDF_FILE_BYTES) {
    throw new Error(`PDF "${safeName}" exceeds the 15 MB limit.`);
  }

  const [{ getDocument, GlobalWorkerOptions }, workerMod] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  GlobalWorkerOptions.workerSrc = workerMod.default;

  const buffer = await file.arrayBuffer();
  const loadingTask = getDocument({ data: new Uint8Array(buffer) });
  const pdf = await loadingTask.promise;

  const pageTexts: string[] = [];
  let charCount = 0;

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const textContent = await page.getTextContent();
    const lines = textContent.items
      .map((item) => ('str' in item ? item.str : ''))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (lines) {
      const section = `[Page ${pageNum}]\n${lines}`;
      if (charCount + section.length > MAX_EXTRACTED_CHARS) {
        const remaining = MAX_EXTRACTED_CHARS - charCount;
        if (remaining > 40) {
          pageTexts.push(`${section.slice(0, remaining)}\n...[truncated]`);
        }
        break;
      }
      pageTexts.push(section);
      charCount += section.length;
    }
  }

  const fullText = pageTexts.join('\n\n').trim();
  if (fullText) {
    return [
      {
        id: crypto.randomUUID(),
        kind: 'text',
        name: safeName,
        mimeType: 'application/pdf',
        sizeBytes: file.size,
        extractedText: fullText,
      },
    ];
  }

  // Fallback for scanned / image-only PDFs: rasterize pages 1-3 to PNG images for vision models
  const maxVisionPages = Math.min(pdf.numPages, 3);
  const renderedImages: MessageAttachment[] = [];

  for (let pageNum = 1; pageNum <= maxVisionPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const baseViewport = page.getViewport({ scale: 1 });
    const maxDim = Math.max(baseViewport.width, baseViewport.height) || 1;
    const scale = Math.min(2, MAX_IMAGE_DIMENSION / maxDim);
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;

    await page.render({ canvasContext: ctx, viewport, canvas }).promise;
    const outputUrl = canvas.toDataURL('image/png');
    const base64 = outputUrl.split(',')[1] ?? '';
    if (base64) {
      renderedImages.push({
        id: crypto.randomUUID(),
        kind: 'image',
        name: `${safeName} (p${pageNum}.png)`,
        mimeType: 'image/png',
        sizeBytes: Math.round((base64.length * 3) / 4),
        dataBase64: base64,
        previewUrl: outputUrl,
        width: canvas.width,
        height: canvas.height,
      });
    }
  }

  if (renderedImages.length === 0) {
    throw new Error(
      `No extractable text or renderable pages found in "${safeName}".`,
    );
  }

  return renderedImages;
}

async function processTextFile(file: File, safeName: string): Promise<MessageAttachment> {
  if (file.size > MAX_TEXT_FILE_BYTES) {
    throw new Error(`File "${safeName}" exceeds the 1 MB text file limit.`);
  }

  const text = await file.text();
  if (!text.trim()) {
    throw new Error(`File "${safeName}" is empty.`);
  }

  const clipped =
    text.length > MAX_EXTRACTED_CHARS
      ? `${text.slice(0, MAX_EXTRACTED_CHARS)}\n\n...[truncated at ${MAX_EXTRACTED_CHARS.toLocaleString()} characters]`
      : text;

  return {
    id: crypto.randomUUID(),
    kind: 'text',
    name: safeName,
    mimeType: file.type || 'text/plain',
    sizeBytes: file.size,
    extractedText: clipped,
  };
}

export async function processAttachedFileList(file: File): Promise<MessageAttachment[]> {
  const safeName = sanitizeFilename(file.name);

  if (IMAGE_MIME_SET.has(file.type)) {
    return [await processImageFile(file, safeName)];
  }

  if (file.type === 'application/pdf' || getExtension(safeName) === 'pdf') {
    return extractPdfAttachments(file, safeName);
  }

  if (isTextFile(file)) {
    return [await processTextFile(file, safeName)];
  }

  throw new Error(
    `Unsupported file type for "${safeName}". Attach PNG/JPEG/WebP/GIF images, PDFs, or text/code files.`,
  );
}

export async function processAttachedFile(file: File): Promise<MessageAttachment> {
  const list = await processAttachedFileList(file);
  return list[0]!;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

import { strToU8, zipSync } from 'fflate';
import { sanitizeFilename } from './sanitize';
import type { ArtifactProjectFile } from '../types/chat';

function sanitizeZipPath(rawPath: string, fallbackName: string): string {
  const normalized = rawPath.replace(/\\/g, '/').trim();
  const segments = normalized
    .split('/')
    .map((seg) => seg.trim())
    .filter((seg) => seg.length > 0 && seg !== '.' && seg !== '..')
    .map((seg) => sanitizeFilename(seg));

  if (segments.length === 0) {
    return sanitizeFilename(fallbackName);
  }
  return segments.join('/');
}

/**
 * Packages multi-file deliverables cleanly into a deterministic ZIP byte array using fflate.
 */
export function buildProjectZipBytes(files: ArtifactProjectFile[]): Uint8Array {
  const entries: Record<string, Uint8Array> = {};
  const seen = new Set<string>();

  files.forEach((file, index) => {
    let cleanPath = sanitizeZipPath(file.path, `file-${index + 1}.txt`);
    if (seen.has(cleanPath)) {
      const dot = cleanPath.lastIndexOf('.');
      cleanPath =
        dot > 0
          ? `${cleanPath.slice(0, dot)}-${index + 1}${cleanPath.slice(dot)}`
          : `${cleanPath}-${index + 1}`;
    }
    seen.add(cleanPath);
    entries[cleanPath] = strToU8(file.code);
  });

  return zipSync(entries, { level: 6 });
}

export function triggerProjectZipDownload(
  files: ArtifactProjectFile[],
  archiveTitle = 'project-bundle',
): void {
  const bytes = buildProjectZipBytes(files);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: 'application/zip' });
  const url = URL.createObjectURL(blob);
  const slug = sanitizeFilename(archiveTitle).replace(/\s+/g, '-').toLowerCase() || 'project';
  const a = document.createElement('a');
  a.href = url;
  a.download = `${slug.slice(0, 48)}.zip`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

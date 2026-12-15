export interface DiffLine {
  type: 'equal' | 'add' | 'remove';
  line: string;
  oldLineNumber?: number;
  newLineNumber?: number;
}

export interface DiffResult {
  lines: DiffLine[];
  addedCount: number;
  removedCount: number;
  truncated: boolean;
}

/**
 * Computes a clean line-by-line diff between two strings using LCS dynamic programming.
 * Falls back cleanly on very large inputs (> 1,200 lines per side) to keep the UI responsive.
 */
export function computeUnifiedDiff(beforeText: string, afterText: string): DiffResult {
  const oldLines = beforeText.split(/\r?\n/);
  const newLines = afterText.split(/\r?\n/);

  if (oldLines.length * newLines.length > 400_000) {
    // Simple prefix/suffix hunk fallback for huge inputs
    const lines: DiffLine[] = [
      ...oldLines.map((line, i) => ({ type: 'remove' as const, line, oldLineNumber: i + 1 })),
      ...newLines.map((line, i) => ({ type: 'add' as const, line, newLineNumber: i + 1 })),
    ];
    return {
      lines,
      addedCount: newLines.length,
      removedCount: oldLines.length,
      truncated: true,
    };
  }

  const m = oldLines.length;
  const n = newLines.length;
  const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));

  for (let i = m - 1; i >= 0; i--) {
    const row = dp[i]!;
    const nextRow = dp[i + 1]!;
    const a = oldLines[i];
    for (let j = n - 1; j >= 0; j--) {
      if (a === newLines[j]) {
        row[j] = (nextRow[j + 1] ?? 0) + 1;
      } else {
        row[j] = Math.max(nextRow[j] ?? 0, row[j + 1] ?? 0);
      }
    }
  }

  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  let oldNum = 1;
  let newNum = 1;
  let addedCount = 0;
  let removedCount = 0;

  while (i < m && j < n) {
    if (oldLines[i] === newLines[j]) {
      lines.push({
        type: 'equal',
        line: oldLines[i]!,
        oldLineNumber: oldNum++,
        newLineNumber: newNum++,
      });
      i += 1;
      j += 1;
    } else if ((dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0)) {
      lines.push({ type: 'remove', line: oldLines[i]!, oldLineNumber: oldNum++ });
      removedCount += 1;
      i += 1;
    } else {
      lines.push({ type: 'add', line: newLines[j]!, newLineNumber: newNum++ });
      addedCount += 1;
      j += 1;
    }
  }

  while (i < m) {
    lines.push({ type: 'remove', line: oldLines[i]!, oldLineNumber: oldNum++ });
    removedCount += 1;
    i += 1;
  }

  while (j < n) {
    lines.push({ type: 'add', line: newLines[j]!, newLineNumber: newNum++ });
    addedCount += 1;
    j += 1;
  }

  return { lines, addedCount, removedCount, truncated: false };
}

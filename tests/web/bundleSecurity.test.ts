import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(__dirname, '../..');
const WEB_DIST = resolve(REPO_ROOT, 'web/dist');
const SERVER_DIST = resolve(REPO_ROOT, 'server/dist');

function walkFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      results.push(...walkFiles(full));
    } else {
      results.push(full);
    }
  }
  return results;
}

describe('bundle and source security checks', () => {
  it('contains no server API key env names, raw nvapi keys, or eval calls in client bundle', () => {
    expect(existsSync(WEB_DIST)).toBe(true);
    const files = walkFiles(WEB_DIST).filter(
      (f) => f.endsWith('.js') || f.endsWith('.html') || f.endsWith('.css'),
    );
    expect(files.length).toBeGreaterThan(0);

    const forbiddenPatterns = [
      'MODEL_A_API_KEY',
      'MODEL_B_API_KEY',
      'MODEL_C_API_KEY',
      'MODEL_D_API_KEY',
      'IMAGE_GEN_1_API_KEY',
      'IMAGE_GEN_2_API_KEY',
      'OPENAI_API_KEY',
      'ANTHROPIC_API_KEY',
      'nvapi-',
    ];

    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      for (const secretName of forbiddenPatterns) {
        expect(content).not.toContain(secretName);
      }
    }

    if (existsSync(SERVER_DIST)) {
      const serverFiles = walkFiles(SERVER_DIST).filter((f) => f.endsWith('.js'));
      for (const file of serverFiles) {
        expect(readFileSync(file, 'utf8')).not.toContain('nvapi-');
      }
    }
  });

  it('has no direct eval() usage in server/src or web/src', () => {
    const sourceFiles = [
      ...walkFiles(resolve(REPO_ROOT, 'server/src')),
      ...walkFiles(resolve(REPO_ROOT, 'web/src')),
    ].filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'));

    for (const file of sourceFiles) {
      const content = readFileSync(file, 'utf8');
      expect(content).not.toMatch(/\beval\s*\(/);
    }
  });
});

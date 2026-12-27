import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Where a file or folder of this project is. The web server's bundler trips over `new URL('../x', import.meta.url)`, so every path comes from here. */
export const inProject = (...path: string[]): string => join(ROOT, ...path);

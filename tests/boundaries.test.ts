import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { expect, it } from 'vitest';
import { inProject } from '../src/paths.ts';

/** What a file loads at run time. Imports of types are gone by then. */
const importsOf = (file: string): string[] => [...readFileSync(file, 'utf8').matchAll(/^(?:import|export) (?!type\b)[^;]*?from ['"]([^'"]+)['"]|\bimport\('([^']+)'\)|^import '([^']+)'/gm)].map((match) => (match[1] ?? match[2] ?? match[3])!);

it('the pages know only the API: no database, no NSE and nothing of Node', () => {
  const files = ['src/ui', 'src/app'].flatMap((folder) => readdirSync(inProject(folder), { recursive: true, encoding: 'utf8' }).map((name) => inProject(folder, name))).filter((file) => /\.tsx?$/.test(file) && !file.endsWith('route.ts')); // The routes are the API.
  const packages = new Set<string>();
  for (const file of files) {
    for (const name of importsOf(file)) {
      const target = name.startsWith('@/') ? inProject('src', `${name.slice(2)}.tsx`) : join(dirname(file), name); // The parts of shadcn/ui write @/ for src.
      if (!/^(\.|@\/)/.test(name)) packages.add(name);
      else if (/\.tsx?$/.test(target) && !files.includes(target)) files.push(target); // And so on, until nothing new is found.
    }
  }
  const outside = files.map((file) => relative(inProject(), file)).filter((file) => !/^src\/(ui|app)\//.test(file));
  expect(outside.sort()).toEqual(['src/market/dates.ts', 'src/query/ast.ts', 'src/query/errors.ts', 'src/query/lexer.ts', 'src/query/names.ts', 'src/query/print.ts']); // The language itself is shared.
  expect([...packages].filter((name) => /^node:|prisma|sqlite|modelcontextprotocol/.test(name))).toEqual([]);
  expect(packages).toContain('lightweight-charts'); // So imports in the middle of a file are found too.
});

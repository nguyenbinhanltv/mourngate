import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAX_BODY } from '@/contracts/server';

/** Runs the very commands of the workflow, because nobody sees them work before a release does. */
const ROOT = join(import.meta.dirname, '..');
const read = (file: string): string => readFileSync(join(ROOT, file), 'utf8');
const workflow = read('.github/workflows/release.yml');
const command = (around: RegExp): string => {
  const found = around.exec(workflow)?.[1];
  if (!found) throw new Error(`release.yml has no ${String(around)}`);
  return found;
};
const COMMIT = '844700e1e4d00ac550a2b6d773470e45ef3e2a44';
const run = (line: string, input: string): string => execFileSync('bash', ['-c', `set -euo pipefail; ${line}`], { input, encoding: 'utf8', env: { PATH: process.env.PATH, GITHUB_SHA: COMMIT } }).trim();

/** What kustomize makes of the folder, as far as the workflow looks at it: all files in one, without their comments. */
const rendered = (files: readonly string[]): string => files.map((f) => read(`k8s/${f}`).replace(/ *#.*$/gm, '')).join('\n---\n');
const ALL = readdirSync(join(ROOT, 'k8s')).filter((f) => f !== 'kustomization.yaml').sort();
const release = (files: readonly string[]): string => run(command(/kubectl kustomize k8s \| (sed .*) > /), rendered(files));

const SITE = `ghcr.io/nguyenbinhanltv/mourngate:${COMMIT}`;
describe('a release', () => {
  it('names the commit in both images, in one package', () => {
    const images = [...release(ALL).matchAll(/^ *-? *image: (.*)$/gm)].map((m) => m[1]);
    expect(images.sort()).toEqual([SITE, `${SITE}-server`]);
    expect(release(ALL)).not.toContain('RELEASE');
    expect(read('k8s/kustomization.yaml')).toContain(`resources: [${['deployment.yaml', 'service.yaml', 'ingress.yaml', 'server.yaml'].join(', ')}]`);
  });
  it('finds the site of the release before, whatever stands first, and where there was no server yet', () => {
    const find = command(/image=\$\(git show "\$commit:mourngate\.yaml" \| (.*)\)$/m);
    expect(run(find, release(ALL))).toBe(SITE);
    expect(run(find, release(ALL.toReversed()))).toBe(SITE);
    expect(run(find, release(['deployment.yaml', 'ingress.yaml', 'service.yaml']))).toBe(SITE);
  });
  it('tells the page which release it is', () => {
    expect(workflow).toMatch(/build-args: \|\n +PREVIOUS=.*\n +COMMIT=\$\{\{ github\.sha \}\}\n/);
    expect(read('Dockerfile')).toMatch(/^ARG COMMIT=\n(?:#.*\n)*RUN pnpm build /m);
  });
  it('lets the ingress take as much as the server does', () => {
    expect(read('k8s/server.yaml')).toContain(`proxy-body-size: ${MAX_BODY / 1024}k`);
  });
});

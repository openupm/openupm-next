import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  createRegistryTransport,
  removePackage,
  removeVersions,
} from '../../src/utils/registryRemoval.js';

const registryUrl = process.env.OPENUPM_E2E_REGISTRY ?? '';
const packageName = 'com.openupm.e2e-removal';
const versions = ['1.0.0', '1.1.0', '1.2.0'];

/**
 * End-to-end check against a real Verdaccio. It exists because the registry
 * splits an unpublish into two calls: the revision update only changes
 * metadata, and each tarball is deleted separately. Mocks cannot show that.
 *
 * Runs only when OPENUPM_E2E_REGISTRY is set (CI sets it to a service
 * container); skipped locally when no registry is provided.
 */
describe.skipIf(!registryUrl)('registry removal against a real Verdaccio', () => {
  let transport: ReturnType<typeof createRegistryTransport>;
  let workDir = '';

  beforeAll(async () => {
    const base = registryUrl.replace(/\/+$/, '');
    await waitForRegistry(base);

    const user = `e2e${Date.now()}`;
    const password = 'e2e-password-123';
    const response = await fetch(`${base}/-/user/org.couchdb.user:${user}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: user, password, email: `${user}@example.com` }),
    });
    const body = (await response.json()) as { token?: string };
    if (!body.token) {
      throw new Error(`could not create a registry user: ${JSON.stringify(body)}`);
    }

    workDir = mkdtempSync(path.join(tmpdir(), 'openupm-e2e-'));
    const npmrc = path.join(workDir, '.npmrc');
    writeFileSync(
      npmrc,
      `registry=${base}/\n//${base.replace(/^https?:\/\//, '')}/:_authToken=${body.token}\n`,
    );
    transport = createRegistryTransport(base, body.token, 15000);

    for (const version of versions) {
      publish(registryUrl, npmrc, version);
    }
  }, 180000);

  afterAll(() => {
    if (workDir) rmSync(workDir, { recursive: true, force: true });
  });

  it('published every fixture version', async () => {
    const packument = await transport.get(packageName);
    expect(Object.keys(packument.versions ?? {}).sort()).toEqual(versions);
    expect(packument['dist-tags']?.latest).toBe('1.2.0');
  });

  it('removes metadata and the tarball for a version', async () => {
    const result = await removeVersions({
      transport,
      packageName,
      versions: ['1.0.0'],
      dryRun: false,
    });
    expect(result.removed).toEqual(['1.0.0']);
    expect(result.tarballsDeleted).toBe(1);

    const packument = await transport.get(packageName);
    expect(packument.versions?.['1.0.0']).toBeUndefined();

    const base = registryUrl.replace(/\/+$/, '');
    const metadata = await fetch(`${base}/${packageName}/1.0.0`);
    expect(metadata.status).toBe(404);
    const tarball = await fetch(`${base}/${packageName}/-/${packageName}-1.0.0.tgz`);
    expect(tarball.status).toBe(404);
  }, 60000);

  it('moves latest to the highest remaining version', async () => {
    const result = await removeVersions({
      transport,
      packageName,
      versions: ['1.2.0'],
      dryRun: false,
    });
    expect(result.tarballsDeleted).toBe(1);

    const packument = await transport.get(packageName);
    expect(Object.keys(packument.versions ?? {})).toEqual(['1.1.0']);
    expect(packument['dist-tags']?.latest).toBe('1.1.0');
  }, 60000);

  it('removes the whole package', async () => {
    const result = await removePackage({
      transport,
      packageName,
      dryRun: false,
    });
    expect(result.published).toBe(false);

    const base = registryUrl.replace(/\/+$/, '');
    const packument = await fetch(`${base}/${packageName}`);
    expect(packument.status).toBe(404);
  }, 60000);
});

async function waitForRegistry(base: string): Promise<void> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch(`${base}/-/ping`);
      if (response.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`registry at ${base} did not become ready`);
}

function publish(registry: string, npmrc: string, version: string): void {
  const dir = mkdtempSync(path.join(tmpdir(), 'openupm-e2e-pkg-'));
  writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify(
      {
        name: packageName,
        version,
        displayName: 'E2E Removal Fixture',
        description: 'fixture for the registry removal e2e test',
        unity: '2021.3',
        license: 'MIT',
        author: { name: 'OpenUPM' },
      },
      null,
      2,
    ),
  );
  writeFileSync(path.join(dir, 'README.md'), `e2e ${version}\n`);
  execFileSync('npm', ['publish', `--registry=${registry}`, `--userconfig=${npmrc}`], {
    cwd: dir,
    stdio: 'pipe',
  });
  rmSync(dir, { recursive: true, force: true });
}

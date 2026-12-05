/* eslint-disable jest/expect-expect */
import request from 'supertest';

import { ReleaseModel } from '@openupm/types';
import redis from '@openupm/server-common/build/redis.js';
import {
  save,
  getRedisKeyForRelease,
} from '@openupm/server-common/build/models/release.js';
import {
  getRedisKeyForPackageExtra,
  setAggregatedExtraData,
  setReadmeUpdatedAt,
} from '@openupm/server-common/build/models/packageExtra.js';
import {
  buildStorageRetirementCycle,
  recordStorageRetirement,
  saveStorageRetirementCycle,
} from '@openupm/server-common/build/models/packageStorageRetirement.js';
import { app } from '../../src/apiServer.js';

const SAMPLE_PACKAGE_NAME = 'sample-package';

const releases: ReleaseModel[] = [
  {
    packageName: SAMPLE_PACKAGE_NAME,
    version: '0.1.0',
    commit: '0000001',
    tag: 'v0.1.0',
    state: 2,
    buildId: '10',
    reason: 0,
    createdAt: 0,
    updatedAt: 0,
    source: 'git',
    signed: false,
  },
  {
    packageName: SAMPLE_PACKAGE_NAME,
    version: '0.2.0',
    commit: '0000002',
    tag: 'v0.2.0',
    state: 2,
    buildId: '16',
    reason: 0,
    createdAt: 0,
    updatedAt: 0,
    source: 'githubRelease',
    signed: true,
    publishedVersion: '0.2.1',
  },
];

describe('packages', () => {
  beforeEach(async () => {
    await app.ready();
    for (const item of releases) {
      await save(item);
    }
    await setReadmeUpdatedAt(SAMPLE_PACKAGE_NAME, 1767225600000);
    await setAggregatedExtraData({});
  });

  afterEach(async () => {
    await redis.client!.del(getRedisKeyForRelease(SAMPLE_PACKAGE_NAME));
    await redis.client!.del(getRedisKeyForPackageExtra(SAMPLE_PACKAGE_NAME));
    await redis.client!.del('sizes:retirement:current');
    await redis.client!.del('sizes:retirement:history');
  });

  afterAll(async () => {
    await redis.close();
  });

  it('/packages/:name should return 200', async () => {
    const response = await request(app.server)
      .get('/packages/' + SAMPLE_PACKAGE_NAME)
      .set('Accept', 'application/json')
      .expect(200)
      .expect('Content-Type', /json/);
    expect(response.body).not.toBeNull();
    expect(response.body.releases).not.toBeUndefined();
    expect(response.body.releases.map((x) => x.tag)).toEqual(
      releases
        .slice()
        .reverse()
        .map((x) => x.tag),
    );
    expect(response.body.releases[0]).toMatchObject({
      tag: 'v0.2.0',
      source: 'githubRelease',
      signed: true,
      publishedVersion: '0.2.1',
    });
    expect(response.body.releases[1]).toMatchObject({
      tag: 'v0.1.0',
      source: 'git',
      signed: false,
    });
    expect(response.body.readmeUpdatedAt).toEqual(1767225600000);
  });

  it('/packages/:name attaches the frozen retirement announcement', async () => {
    const cycle = buildStorageRetirementCycle({
      id: '2026-12',
      announcedAt: '2026-12-05T02:00:00.000Z',
      retireAfter: '2027-01-04T02:00:00.000Z',
      sizes: {
        [SAMPLE_PACKAGE_NAME]: {
          bytes: 6_000_000_000,
          versions: 12,
          prereleaseBytes: 0,
          updatedAt: 0,
          versionBytes: Object.fromEntries(
            Array.from({ length: 12 }, (_, index) => [
              `1.${index}.0`,
              500_000_000,
            ]),
          ),
        },
      },
    });
    await saveStorageRetirementCycle(cycle);
    const response = await request(app.server)
      .get('/packages/' + SAMPLE_PACKAGE_NAME)
      .set('Accept', 'application/json')
      .expect(200);
    expect(response.body.retirement.cycleId).toBe('2026-12');
    expect(response.body.retirement.retireAfter).toBe(
      '2027-01-04T02:00:00.000Z',
    );
    expect(response.body.retirement.package.name).toBe(SAMPLE_PACKAGE_NAME);
    expect(response.body.retirement.package.versions.length).toBeGreaterThan(0);
  });

  it('/packages/:name returns this package retirement history', async () => {
    await recordStorageRetirement({
      cycleId: '2026-11',
      name: SAMPLE_PACKAGE_NAME,
      versions: ['0.0.1', '0.0.2'],
      bytes: 1234,
      retiredAt: '2026-11-20T00:00:00.000Z',
    });
    await recordStorageRetirement({
      cycleId: '2026-11',
      name: 'other-package',
      versions: ['1.0.0'],
      bytes: 1,
      retiredAt: '2026-11-20T00:00:00.000Z',
    });
    const response = await request(app.server)
      .get('/packages/' + SAMPLE_PACKAGE_NAME)
      .set('Accept', 'application/json')
      .expect(200);
    expect(response.body.retirementHistory).toHaveLength(1);
    expect(response.body.retirementHistory[0].versions).toEqual([
      '0.0.1',
      '0.0.2',
    ]);
  });

  it('/packages/:name should return 200 for package-not-exist', async () => {
    const response = await request(app.server)
      .get('/packages/package-not-exist')
      .set('Accept', 'application/json')
      .expect(200)
      .expect('Content-Type', /json/);
    expect(response.body).not.toBeNull();
    expect(response.body.releases).toEqual([]);
  });

  it('/packages/extra should return 200', async () => {
    const response = await request(app.server)
      .get('/packages/extra')
      .set('Accept', 'application/json')
      .expect(200)
      .expect('Content-Type', /json/);
    expect(response.body).toEqual({});
  });
});

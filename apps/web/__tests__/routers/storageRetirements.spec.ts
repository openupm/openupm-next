import request from 'supertest';

import redis from '@openupm/server-common/build/redis.js';
import {
  buildStorageRetirementCycle,
  recordStorageRetirement,
  saveStorageRetirementCycle,
} from '@openupm/server-common/build/models/packageStorageRetirement.js';
import { app } from '../../src/apiServer.js';

const GB = 1_000_000_000;

describe('storage retirements', () => {
  beforeEach(async () => {
    await app.ready();
    await redis.client!.del('sizes:retirement:current');
    await redis.client!.del('sizes:retirement:history');
  });

  afterEach(async () => {
    await redis.client!.del('sizes:retirement:current');
    await redis.client!.del('sizes:retirement:history');
  });

  afterAll(async () => {
    await redis.close();
  });

  it('returns empty when nothing is announced', async () => {
    const response = await request(app.server)
      .get('/storage/retirements')
      .set('Accept', 'application/json')
      .expect(200)
      .expect('Content-Type', /json/);
    expect(response.body).toEqual({ cycle: null, history: [] });
  });

  it('returns the current cycle and the history', async () => {
    const cycle = buildStorageRetirementCycle({
      id: '2026-12',
      announcedAt: '2026-12-05T02:00:00.000Z',
      retireAfter: '2027-01-04T02:00:00.000Z',
      sizes: {
        'sample.package': {
          bytes: 6 * GB,
          versions: 12,
          prereleaseBytes: 2 * GB,
          updatedAt: 0,
          versionBytes: Object.fromEntries(
            Array.from({ length: 12 }, (_, index) => [`1.${index}.0`, GB / 2]),
          ),
        },
      },
    });
    await saveStorageRetirementCycle(cycle);
    await recordStorageRetirement({
      cycleId: '2026-11',
      name: 'retired.package',
      versions: ['0.9.0'],
      bytes: GB / 4,
      retiredAt: '2026-12-01T00:00:00.000Z',
    });

    const response = await request(app.server)
      .get('/storage/retirements')
      .set('Accept', 'application/json')
      .expect(200);
    expect(response.body.cycle.id).toBe('2026-12');
    expect(response.body.cycle.packages[0].name).toBe('sample.package');
    expect(response.body.history[0].name).toBe('retired.package');
  });
});

import { FastifyInstance } from 'fastify';

import {
  getStorageRetirementCycle,
  getStorageRetirementHistory,
} from '@openupm/server-common/build/models/packageStorageRetirement.js';

/**
 * Public storage retirement announcements.
 *
 * The cycle is the frozen notice: the versions listed there are the ones that
 * retire after `retireAfter`. History holds the retirements that already ran.
 */
export default function router(server: FastifyInstance): void {
  server.get('/storage/retirements', async function (_request, reply) {
    try {
      const [cycle, history] = await Promise.all([
        getStorageRetirementCycle(),
        getStorageRetirementHistory(),
      ]);
      return { cycle, history };
    } catch {
      reply.code(503);
      return {
        error: 'StorageRetirementUnavailable',
        message: 'Storage retirement announcements are temporarily unavailable.',
      };
    }
  });
}

import { execSync } from 'node:child_process';
import { rm } from 'node:fs/promises';
import { Client as OpenSearch } from '@opensearch-project/opensearch';
import { Redis } from 'ioredis';
import { Client } from 'pg';
import { pipelineName } from '../src/processing/infrastructure/search/text-index.mapping.js';
import { testEnv } from './env.js';

// a clean test database, redis db, storage folder, search indices and
// pipeline for every run
export default async function setup() {
  const admin = new URL(testEnv.DATABASE_URL);
  admin.pathname = '/postgres';
  const pg = new Client({ connectionString: admin.toString() });
  await pg.connect();
  await pg.query('DROP DATABASE IF EXISTS unihub_test WITH (FORCE)');
  await pg.query('CREATE DATABASE unihub_test');
  await pg.end();

  execSync('npx prisma migrate deploy', {
    stdio: 'ignore',
    env: { ...process.env, ...testEnv },
  });

  const redis = new Redis(testEnv.REDIS_URL);
  await redis.flushdb();
  await redis.quit();

  await rm(testEnv.STORAGE_PATH, { recursive: true, force: true });
  await rm(testEnv.UPLOADS_PATH, { recursive: true, force: true });
  await rm(testEnv.WEB_PATH, { recursive: true, force: true });

  const opensearch = new OpenSearch({ node: testEnv.OPENSEARCH_URL });
  await opensearch.indices.delete({
    index: `${testEnv.OPENSEARCH_INDEX_PREFIX}-*`,
  });
  await opensearch.searchPipeline.delete(
    { id: pipelineName(testEnv.OPENSEARCH_INDEX_PREFIX) },
    { ignore: [404] },
  );
  await opensearch.close();
}

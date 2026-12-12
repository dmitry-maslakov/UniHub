import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { bootApp } from './app.js';

// what the HTTP app answers anyone, without signing in
describe('the HTTP app', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await bootApp();
  });

  afterAll(() => app.close());

  it('says it is healthy, with what it checked', async () => {
    const res = await http().get('/api/health').expect(200);
    expect(res.body).toMatchObject({
      status: 'ok',
      info: { database: { status: 'up' }, redis: { status: 'up' } },
    });
    // helmet's headers
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toContain(
      "default-src 'self'",
    );
  });
});

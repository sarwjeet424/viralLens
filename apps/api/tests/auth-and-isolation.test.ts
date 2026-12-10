import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { assertUserOwnsStoragePath } from '../src/services/storage.js';

describe('API security, auth gating, and tenant isolation', () => {
  const app = createApp();

  it('responds to health check without authentication', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, service: 'virallens-api' });
  });

  it('rejects unauthenticated requests to private document and chat endpoints', async () => {
    const docsRes = await request(app).get('/api/documents');
    expect(docsRes.status).toBe(401);

    const uploadRes = await request(app)
      .post('/api/documents/upload-url')
      .send({ filename: 'secret.pdf', mimeType: 'application/pdf', fileSize: 1024 });
    expect(uploadRes.status).toBe(401);

    const askRes = await request(app)
      .post('/api/chat/ask')
      .send({ question: 'What is in the contract?' });
    expect(askRes.status).toBe(401);
  });

  it('blocks cross-tenant or traversal storage paths', () => {
    expect(() =>
      assertUserOwnsStoragePath('user-a', 'user-a/123-contract.pdf')
    ).not.toThrow();

    expect(() =>
      assertUserOwnsStoragePath('user-a', 'user-b/123-contract.pdf')
    ).toThrow(/Access denied/i);

    expect(() =>
      assertUserOwnsStoragePath('user-a', 'user-a/../user-b/123-contract.pdf')
    ).toThrow(/Access denied/i);
  });
});

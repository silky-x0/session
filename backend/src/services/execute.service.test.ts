import { describe, it, expect, vi, afterEach } from 'vitest';

vi.mock('../config/env', () => ({
  config: { jdoodleClientId: 'id', jdoodleClientSecret: 'secret' },
}));

import { handleCodeExecution } from './execute.service';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('handleCodeExecution', () => {
  it('reports a JDoodle timeout as timedOut instead of a 500', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new DOMException('timed out', 'TimeoutError')),
    );

    const result = await handleCodeExecution({ language: 'python', code: 'print(1)' });
    expect(result.timedOut).toBe(true);
  });

  it('does not echo the upstream error body to the client', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('{"error":"Daily limit reached for client id"}', { status: 429 })),
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await expect(
      handleCodeExecution({ language: 'python', code: 'print(1)' }),
    ).rejects.toMatchObject({
      statusCode: 502,
      message: 'Code execution service returned HTTP 429',
    });
  });
});

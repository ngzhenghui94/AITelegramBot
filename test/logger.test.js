import assert from 'node:assert/strict';
import test from 'node:test';
import logger from '../lib/logger.js';

test('request failures retain context without exposing the bot token', (t) => {
  const previous = process.env.TELEGRAM_BOT_API_KEY;
  t.after(() => {
    if (previous === undefined) delete process.env.TELEGRAM_BOT_API_KEY;
    else process.env.TELEGRAM_BOT_API_KEY = previous;
  });
  const token = 'test:bot-key';
  process.env.TELEGRAM_BOT_API_KEY = token;
  const output = t.mock.method(console, 'error', () => {});
  logger.error('Failed:', `/bot${token}/getMe`, encodeURIComponent(token));
  assert.equal(output.mock.calls[0].arguments.at(-1), 'Failed: /bot[REDACTED]/getMe [REDACTED]');
});

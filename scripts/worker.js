import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { checkAgentRuntime, launchAgent } from '../lib/agentRuntime.js';
import { workerServer } from '../lib/workerSocket.js';

const chatId = process.env.ADMINID;
if (process.env.LISTEN_PID !== String(process.pid) || process.env.LISTEN_FDS !== '1' ||
    !/^[1-9]\d*$/.test(chatId) || !process.env.ANTHROPIC_API_KEY || process.env.OMP_WORKER_SOCKET) {
  throw new Error('Invalid worker service configuration.');
}
await checkAgentRuntime();
// A broker killed during cleanup must not create a second writer to the volumes.
const { stdout } = await promisify(execFile)('docker', [
  'ps', '-aq', '--filter', 'label=app=telegram-omp-agent', '--filter', `name=^/telegram-omp-${chatId}-`,
], { env: { PATH: process.env.PATH, HOME: process.env.HOME }, timeout: 15000 });
if (stdout.trim()) throw new Error('An existing worker requires review before restarting.');

const server = workerServer(options => launchAgent({ ...options, chatId }));
server.listen({ fd: 3 });
process.once('SIGTERM', () => {
  server.close();
  server.emit('shutdown');
});

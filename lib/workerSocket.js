import { createConnection, createServer } from 'node:net';
import { posix } from 'node:path';

// Only the managed worker service can select the image, owner, volumes or Docker flags.
function parseStart(line) {
  const request = JSON.parse(line);
  if (!request || typeof request !== 'object' || Array.isArray(request) ||
      Object.keys(request).some(key => !['modelId', 'sessionFile'].includes(key))) {
    throw new Error('Invalid worker request');
  }
  const { modelId, sessionFile } = request;
  if (typeof modelId !== 'string' || !/^claude-[a-z0-9][a-z0-9.-]{0,127}$/.test(modelId)) {
    throw new Error('Invalid model');
  }
  if (sessionFile !== undefined && (typeof sessionFile !== 'string' ||
      !sessionFile.startsWith('/home/agent/sessions/') || sessionFile.endsWith('/') ||
      /[\0\r\n]/.test(sessionFile) || posix.normalize(sessionFile) !== sessionFile)) {
    throw new Error('Invalid session');
  }
  return { modelId, sessionFile };
}

export function connectWorker(path, { modelId, sessionFile }) {
  const socket = createConnection({ path });
  socket.write(JSON.stringify({ modelId, sessionFile }) + '\n');
  // Half-close input to cancel. The broker closes output only after Docker cleanup.
  const closed = new Promise(resolve => socket.once('close', resolve));
  socket.stdin = socket.stdout = socket;
  socket.terminate = async () => {
    if (!socket.destroyed) socket.end();
    socket.setTimeout(35000, () => socket.destroy(new Error('Worker cleanup timed out.')));
    await closed;
    if (socket.errored) throw new Error('Worker connection failed during cleanup.');
  };
  return socket;
}

export function workerServer(launch) {
  let active = false;
  const server = createServer({ allowHalfOpen: true }, socket => {
    if (active) return socket.destroy();
    active = true;
    server.once('shutdown', stop);
    let worker;
    let stopping = false;
    let header = Buffer.alloc(0);
    async function stop() {
      if (stopping) return;
      stopping = true;
      server.off('shutdown', stop);
      socket.setTimeout(0);
      socket.off('data', start);
      try {
        if (worker) await worker.terminate();
        active = false;
        socket.end();
      } catch {
        // No replacement may run against the same volumes after uncertain removal.
        console.error('Worker removal failed; broker locked until operator review.');
        socket.destroy();
      }
    }
    function start(chunk) {
      const end = chunk.indexOf(10);
      const bytes = end < 0 ? chunk : chunk.subarray(0, end);
      if (header.length + bytes.length > 4096) return void stop();
      header = Buffer.concat([header, bytes]);
      if (end < 0) return;
      socket.off('data', start);
      socket.setTimeout(0);
      try {
        worker = launch(parseStart(header.toString('utf8')));
      } catch {
        return void stop();
      }
      worker.once('error', stop);
      worker.once('close', stop);
      worker.stdin.on('error', stop);
      worker.stderr.resume();
      worker.stdout.pipe(socket, { end: false });
      socket.pause();
      if (end + 1 < chunk.length) socket.unshift(chunk.subarray(end + 1));
      socket.pipe(worker.stdin, { end: false });
    }
    socket.setTimeout(5000, stop);
    socket.on('error', stop);
    socket.once('end', stop);
    socket.once('close', stop);
    socket.on('data', start);
  });
  return server;
}

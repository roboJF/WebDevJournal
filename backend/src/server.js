import app from './app.js';
import { env } from './config/env.js';
import { connectDB, disconnectDB } from './config/db.js';
import { purgeExpiredEntries } from './controllers/entries.controller.js';

async function start() {
  await connectDB();

  let stopping = false;
  let nextPurge;
  async function purge() {
    try {
      await purgeExpiredEntries();
    } catch (err) {
      console.error('[db] Failed to purge expired journal entries:', err.message);
    } finally {
      if (!stopping) nextPurge = setTimeout(purge, 60_000);
    }
  }
  void purge();

  const server = app.listen(env.port, () => {
    console.log(`[server] Listening on port ${env.port} (${env.nodeEnv})`);
  });

  const shutdown = (signal) => {
    stopping = true;
    clearTimeout(nextPurge);
    console.log(`[server] ${signal} received, shutting down`);
    server.close(async () => {
      await disconnectDB();
      process.exit(0);
    });
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

start().catch((err) => {
  console.error('[server] Failed to start:', err.message);
  process.exit(1);
});

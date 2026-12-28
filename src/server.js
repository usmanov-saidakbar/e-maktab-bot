import { config } from './config.js';
import { db, run, getSetting, setSetting } from './db.js';
import { syncRootAccount } from './auth.js';
import { createApp } from './app.js';
import { handleUpdate, setupBot } from './bot.js';
import { startPolling, flushQueue, queueLength } from './telegram.js';
import { finishExpired } from './quiz.js';
import { notifyTestFinished } from './notify.js';

syncRootAccount();

const server = createApp().listen(config.port, () => console.log(`Admin panel: ${config.publicUrl}`));
const stop = new AbortController();
const sweeper = setInterval(() => {
  try {
    finishExpired(notifyTestFinished);
  } catch (err) {
    console.error('closing expired tests:', err); // must not stop the server
  }
}, 30_000);

for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, async () => {
    stop.abort();
    clearInterval(sweeper);
    server.close();
    // Docker allows 10 seconds: use them to finish messages that are already on their way.
    await Promise.race([flushQueue(), new Promise((r) => setTimeout(r, 8000))]);
    if (queueLength()) console.error(`Stopped with ${queueLength()} messages not sent.`);
    db.close();
    process.exit(0);
  });

// Keep trying: the web panel must work even while Telegram is unreachable.
async function runBot() {
  while (!stop.signal.aborted) {
    try {
      const me = await setupBot();
      // File ids belong to one bot: after switching bots, upload the files again.
      if (getSetting('bot_username') !== me.username) {
        run('UPDATE homework_files SET tg_file_id=NULL');
        setSetting('welcome_photo', '');
      }
      setSetting('bot_username', me.username);
      console.log(`Bot: https://t.me/${me.username}`);
      return startPolling(handleUpdate, stop.signal);
    } catch (err) {
      console.error(`Bot not started: ${err.message}. Retrying in 15 s.`);
      await new Promise((r) => setTimeout(r, 15_000));
    }
  }
}
if (config.botToken) runBot();
else console.warn('BOT_TOKEN is empty: only the web panel is running.');

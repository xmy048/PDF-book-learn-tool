import { DatabaseSync } from 'node:sqlite';
import { parentPort, workerData } from 'node:worker_threads';

const database = new DatabaseSync(workerData, { readOnly: true });
try {
  const version = database.prepare("SELECT value FROM meta WHERE key='schemaVersion'").get()?.value;
  if (version !== '1') throw new Error('schemaVersion');
  database.prepare('SELECT id,sourceSha256,data FROM documents LIMIT 0').all();
  const rows = database.prepare('PRAGMA integrity_check').all();
  parentPort.postMessage(rows.length === 1 && rows[0].integrity_check === 'ok');
} finally {
  database.close();
}

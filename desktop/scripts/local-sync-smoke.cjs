'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createLocalBridge } = require('../src/local-bridge');

async function main() {
  const temporaryRoot = await fs.realpath(os.tmpdir());
  const directory = await fs.mkdtemp(path.join(temporaryRoot, 'avocado-local-sync-'));
  const backend = process.argv[2] ? path.resolve(process.argv[2]) : path.join(__dirname, '..', '..', 'backend');
  const options = { backend, directory, port: 0 };
  let bridge = createLocalBridge(options);
  const credentials = { email: 'local@example.test', password: 'test-account-password' };

  async function call(route, token, body, status = 200) {
    const response = await fetch(bridge.status().desktopUrl + '/api/v1' + route, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' })
      },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    assert.equal(response.status, status);
    return status === 204 ? undefined : response.json();
  }

  try {
    await bridge.start();
    assert.equal((await call('/ready')).status, 'ok');
    const desktop = await call('/auth/register', null, credentials, 201);
    const phone = await call('/auth/login', null, credentials);
    await call('/sync/push', phone.access_token, {
      payload: { conversations: [{ id: 'recording-1', source: 'recording', summary: 'Call summary for desktop' }] }
    }, 201);
    const snapshot = await call('/sync/latest', desktop.access_token);
    assert.equal(snapshot.payload.conversations[0].summary, 'Call summary for desktop');
    const task = { id: 'task-1', kind: 'task', title: 'Review the recording', detail: '', start: null, end: null, done: false };
    await call('/schedule/mobile', phone.access_token, { account_id: phone.user.id, timezone: 'UTC', items: [task] });
    const item = { ...task, id: '733aa411-dbfd-45a3-8939-07d25c9a4aea', title: 'Saved by the PC' };
    await call('/schedule/call', desktop.access_token, { item }, 204);
    assert.deepEqual((await call('/schedule', phone.access_token)).items, [
      { ...task, source: 'mobile' }, { ...item, source: 'call' }
    ]);
    await call('/sync/latest', null, undefined, 401);

    await bridge.stop();
    const database = new DatabaseSync(path.join(directory, 'avocado.db'), { readOnly: true });
    try {
      assert.match(database.prepare('SELECT payload FROM snapshots').get().payload, /^enc:v1:/);
    } finally {
      database.close();
    }
    bridge = createLocalBridge(options);
    await bridge.start();
    assert.equal((await call('/sync/latest', desktop.access_token)).id, snapshot.id);
    assert.equal((await call('/schedule', phone.access_token)).items.length, 2);
    console.log('Local sync passed: shared sign-in, recordings, two-way schedules, encryption and restart.');
  } finally {
    await bridge.stop();
    await fs.unlink(path.join(directory, 'keys.json')).catch(() => {});
    for (const suffix of ['', '-shm', '-wal']) {
      await fs.unlink(path.join(directory, 'avocado.db' + suffix)).catch(() => {});
    }
    await fs.rmdir(directory);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

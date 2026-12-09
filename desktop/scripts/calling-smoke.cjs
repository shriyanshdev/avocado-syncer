'use strict';

const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { mkdtemp, rm, rmdir } = require('node:fs/promises');
const { createServer } = require('node:http');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { createCalling, normalizeCallingNumbers } = require('../src/calling');

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return server.address().port;
}

const nativeFetch = global.fetch;
const origin = 'https://voice.example.com';
const secret = 'twilio-test-secret';
const draft = {
  kind: 'meeting', title: 'Budget review', detail: 'Bring the forecast',
  start: '2026-12-09T15:00:00+05:30', end: '2026-12-09T15:30:00+05:30'
};
const mobile = { id: 'a1', kind: 'task', title: 'Send invoice', detail: '', start: null, end: null, done: false, source: 'mobile' };

async function main() {
  const folder = await mkdtemp(join(tmpdir(), 'avocado-calling-'));
  const posted = new Map();
  let online = true;
  const backend = createServer(async (req, res) => {
    if (!online) return res.writeHead(503).end();
    if (req.headers.authorization !== 'Bearer testing') return res.writeHead(401).end();
    if (req.method === 'POST' && req.url === '/api/v1/schedule/call') {
      const buffers = [];
      for await (const chunk of req) buffers.push(chunk);
      const { item } = JSON.parse(Buffer.concat(buffers));
      posted.set(item.id, { ...item, source: 'call' });
      return res.writeHead(204).end();
    }
    if (req.url !== '/api/v1/schedule?paged=1') return res.writeHead(404).end();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ timezone: 'Asia/Kolkata', items: [mobile, ...posted.values()] }));
  });
  const portReservation = createServer();
  let assistant;
  try {
    const backendPort = await listen(backend);
    const port = await listen(portReservation);
    await new Promise((resolve) => portReservation.close(resolve));
    Object.assign(process.env, {
      AVOCADO_VOICE_URL: origin, AVOCADO_VOICE_PORT: String(port),
      TWILIO_AUTH_TOKEN: secret, AVOCADO_TWILIO_NUMBER: '+12025550100', AVOCADO_CALLER_NUMBER: '+12025550101',
      TWILIO_ACCOUNT_SID: 'AC' + '1'.repeat(32),
      AVOCADO_CALL_PIN: '', GEMINI_API_KEY: 'mock-key', ELEVENLABS_API_KEY: 'mock-key', ELEVENLABS_VOICE_ID: 'mock-voice'
    });
    let requests = 0;
    const voiced = [];
    global.fetch = async (url, options) => {
      if (url.startsWith('https://api.twilio.com/')) {
        assert.equal(options.body.get('To'), process.env.AVOCADO_CALLER_NUMBER);
        assert.equal(options.body.get('From'), process.env.AVOCADO_TWILIO_NUMBER);
        assert.equal(options.body.get('Url'), origin + '/voice');
        return Response.json({ sid: 'CA' + 'e'.repeat(32), status: 'queued' });
      }
      if (url.startsWith('https://api.elevenlabs.io/')) {
        voiced.push(JSON.parse(options.body).text);
        return new Response('mock-mp3');
      }
      if (url.startsWith('https://generativelanguage.googleapis.com/')) {
        requests++;
        const data = JSON.parse(JSON.parse(options.body).contents[0].parts[0].text);
        assert.ok(data.schedule.some((item) => item.title === mobile.title));
        const answer = data.question.startsWith('Add')
          ? { reply: '', item: draft } : { reply: 'Your schedule includes Send invoice.', item: null };
        return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] });
      }
      return nativeFetch(url, options);
    };
    let numbers;
    assistant = createCalling({
      getNumbers: () => numbers,
      script: join(__dirname, '..', '..', 'syncer', 'syncer.py'),
      database: join(folder, 'schedule.db'),
      credentials: async () => ({ base: 'http://127.0.0.1:' + backendPort, id: 'owner', token: 'testing' }),
      refresh: async () => { throw new Error('Unexpected refresh'); },
      runSync: process.env.AVOCADO_SMOKE_SYNC_BRIDGE ? async (_script, database, input) => {
        const response = await nativeFetch(process.env.AVOCADO_SMOKE_SYNC_BRIDGE, {
          method: 'POST', body: JSON.stringify({ database, input })
        });
        assert.equal(response.status, 200, await response.clone().text());
        return response.json();
      } : undefined
    });
    assert.ok((await assistant.start()).running);
    assert.equal((await assistant.callNumber(process.env.AVOCADO_CALLER_NUMBER)).status, 'queued');
    await assert.rejects(assistant.callNumber('+12025550999'), /allowed callers/);
    await assistant.sync();
    const sid = 'CA' + 'a'.repeat(32);
    async function hook(path, fields = {}, sign = true) {
      const params = {
        CallSid: sid, From: process.env.AVOCADO_CALLER_NUMBER, To: process.env.AVOCADO_TWILIO_NUMBER, ...fields
      };
      const signature = createHmac('sha1', secret)
        .update(origin + path + Object.keys(params).sort().map((key) => key + params[key]).join('')).digest('base64');
      return nativeFetch('http://127.0.0.1:' + port + path, {
        method: 'POST',
        headers: sign ? { 'X-Twilio-Signature': signature } : {},
        body: new URLSearchParams(params)
      });
    }
    const action = (xml) => new URL(xml.match(/action="([^"]+)"/)[1]).pathname;
    async function next(initial, fields) {
      const wait = new URL(initial.match(/<Redirect method="POST">([^<]+)</)[1]).pathname;
      for (let tries = 0; tries < 120; tries++) {
        const xml = await (await hook(wait, fields)).text();
        if (!xml.includes('<Redirect')) return xml;
        await delay(50);
      }
      throw new Error('Call step timed out');
    }

    assert.equal((await hook('/voice', {}, false)).status, 403);
    assert.match(await (await hook('/voice', { From: '+12025550102' })).text(), /<Reject/);
    assert.throws(() => normalizeCallingNumbers(process.env.AVOCADO_TWILIO_NUMBER, '2025550102'), /country code/);
    numbers = normalizeCallingNumbers('+1 (202) 555-0100', '+1 202 555 0101\n+1 202 555 0102\n+12025550102');
    assert.equal(numbers.callers.length, 2);
    const addedCaller = { From: '+12025550102', CallSid: 'CA' + 'b'.repeat(32) };
    assert.match(await next(await (await hook('/voice', addedCaller)).text(), addedCaller), /input="speech"/);
    numbers = normalizeCallingNumbers(numbers.twilio, process.env.AVOCADO_CALLER_NUMBER);
    assert.match(await (await hook('/voice', addedCaller)).text(), /<Reject/);
    assert.match(await (await hook('/voice', { To: '+12025550109' })).text(), /<Reject/);
    const outgoing = { Direction: 'outbound-api', From: process.env.AVOCADO_TWILIO_NUMBER, To: process.env.AVOCADO_CALLER_NUMBER, CallSid: 'CA' + 'c'.repeat(32) };
    assert.match(await next(await (await hook('/voice', outgoing)).text(), outgoing), /input="speech"/);
    assert.match(await (await hook('/voice', { ...outgoing, CallSid: 'CA' + 'd'.repeat(32), To: '+12025550199' })).text(), /<Reject/);
    const welcome = await next(await (await hook('/voice')).text());
    assert.match(welcome, /input="speech"/);
    const audio = new URL(welcome.match(/<Play>([^<]+)<\/Play>/)[1]);
    assert.equal(await (await nativeFetch('http://127.0.0.1:' + port + audio.pathname)).text(), 'mock-mp3');
    assert.equal(requests, 0);
    let ask = await next(await (await hook(action(welcome), { SpeechResult: 'What is on my schedule?' })).text());
    assert.match(voiced.at(-1), /Send invoice/);
    let confirm = await next(await (await hook(action(ask), { SpeechResult: 'Add the budget review' })).text());
    assert.match(confirm, /numDigits="1"/);
    assert.equal(posted.size, 0);
    ask = await next(await (await hook(action(confirm), { Digits: '2' })).text());
    assert.match(voiced.at(-1), /cancelled/);
    confirm = await next(await (await hook(action(ask), { SpeechResult: 'Add the budget review' })).text());

    online = false;
    const save = await (await hook(action(confirm), { Digits: '1' })).text();
    assert.equal(await (await hook(action(confirm), { Digits: '1' })).text(), save);
    await next(save);
    assert.match(voiced.at(-1), /Saved on this PC/);
    await assert.rejects(assistant.sync());
    assert.equal(assistant.status().pending, 1);
    assert.equal(posted.size, 0);
    assistant.reset();
    online = true;
    process.env.AVOCADO_CALL_PIN = '738246';
    await assistant.start();
    await assistant.sync();
    assert.equal(assistant.status().pending, 0);
    assert.equal(posted.size, 1);
    assert.equal([...posted.values()][0].start, '2026-12-09T09:30:00.000Z');
    const pinPrompt = await next(await (await hook('/voice')).text());
    assert.match(pinPrompt, /input="dtmf"/);
    const afterPin = await next(await (await hook(action(pinPrompt), { Digits: process.env.AVOCADO_CALL_PIN })).text());
    assert.match(afterPin, /input="speech"/);
    console.log('Calling smoke passed: signature, allowlist changes, PIN-free and PIN calls, audio, offline save and sync.');
  } finally {
    assistant?.reset();
    global.fetch = nativeFetch;
    await new Promise((resolve) => backend.close(resolve));
    await rm(join(folder, 'schedule.db'), { force: true });
    await rmdir(folder);
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });

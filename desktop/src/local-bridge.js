'use strict';

const { randomBytes } = require('node:crypto');
const fs = require('node:fs/promises');
const { isIP } = require('node:net');
const { networkInterfaces } = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const BRIDGE_PORT = 8791;
const BRIDGE_URL = 'http://127.0.0.1:' + BRIDGE_PORT;

function isLocalPeer(address) {
  const ip = address?.replace(/^::ffff:/i, '');
  if (ip === '::1') return true;
  if (!ip || isIP(ip) !== 4) return false;
  const [first, second] = ip.split('.').map(Number);
  return first === 127 || first === 10 || (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168);
}

function phoneUrls(port) {
  return [...new Set(Object.values(networkInterfaces()).flat()
    .filter((entry) => entry?.family === 'IPv4' && !entry.internal && isLocalPeer(entry.address))
    .map((entry) => 'http://' + entry.address + ':' + port))];
}

async function bridgeKeys(directory, database) {
  const file = path.join(directory, 'keys.json');
  try {
    const keys = JSON.parse(await fs.readFile(file, 'utf8'));
    if (!/^[\w-]{64}$/.test(keys.signing) || !/^[\w-]{64}$/.test(keys.encryption)) {
      throw new Error('Local sync keys are invalid. Restore keys.json from your Avocado profile.');
    }
    return keys;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (await fs.stat(database).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  })) {
    throw new Error('The local sync database needs its original keys.json file.');
  }
  const keys = { signing: randomBytes(48).toString('base64url'), encryption: randomBytes(48).toString('base64url') };
  await fs.writeFile(file, JSON.stringify(keys), { mode: 0o600, flag: 'wx' });
  return keys;
}

function createLocalBridge({ backend, directory, port = BRIDGE_PORT }) {
  let server;
  let starting;
  let error = '';

  function status() {
    const running = Boolean(server?.server.listening);
    const activePort = running ? server.server.address().port : port;
    return {
      running, error,
      desktopUrl: 'http://127.0.0.1:' + activePort,
      phoneUrls: running ? phoneUrls(activePort) : []
    };
  }

  function start() {
    if (server?.server.listening) return Promise.resolve();
    if (starting) return starting;
    starting = (async () => {
      error = '';
      await fs.mkdir(directory, { recursive: true });
      const database = path.join(directory, 'avocado.db');
      const keys = await bridgeKeys(directory, database);
      const { buildApp } = await import(pathToFileURL(path.join(backend, 'dist', 'application.js')).href);
      const { loadConfig } = await import(pathToFileURL(path.join(backend, 'dist', 'config.js')).href);
      const config = loadConfig({
        ENVIRONMENT: 'production',
        DATABASE_URL: 'sqlite://' + database,
        DB_AUTO_CREATE: 'true',
        SECRET_KEY: keys.signing,
        ENCRYPTION_KEY: keys.encryption,
        CORS_ORIGINS: ''
      });
      const instance = await buildApp({ config, logger: false, allowPeer: isLocalPeer });
      try {
        await instance.listen({ host: '0.0.0.0', port });
      } catch (caught) {
        await instance.close();
        throw caught;
      }
      server = instance;
    })().catch((caught) => {
      error = caught.code === 'EADDRINUSE'
        ? 'Port ' + port + ' is already in use. Close the other service and try again.'
        : caught.code === 'ERR_MODULE_NOT_FOUND'
          ? 'The local bridge files are missing. Build Avocado Desktop again.'
          : caught.message;
      throw new Error(error);
    }).finally(() => { starting = null; });
    return starting;
  }

  async function stop() {
    await starting?.catch(() => {});
    const instance = server;
    server = null;
    await instance?.close();
  }

  return { start, stop, status };
}

module.exports = { BRIDGE_URL, createLocalBridge };

'use strict';

const handoff = new URLSearchParams(location.hash.slice(1));
if (location.hash || location.search) history.replaceState(null, '', location.pathname);

const code = handoff.get('code') ?? '';
const device = handoff.get('device');
const port = handoff.get('port') ?? '';

if (/^[\w-]{43}$/.test(code)) {
  const link = document.getElementById('return-link');
  const instructions = document.getElementById('instructions');
  if (device === 'android') {
    link.href = 'avocado://sync/google?code=' + code;
    instructions.textContent = 'Google verified your account. Open Avocado on this phone to finish connecting sync.';
  } else if (device === 'desktop' && /^\d{1,5}$/.test(port) && Number(port) >= 1024 && Number(port) <= 65535) {
    link.href = 'http://127.0.0.1:' + port + '/callback?code=' + code;
    instructions.textContent = 'Google verified your account. Return to Avocado Desktop to finish connecting sync.';
  }
  if (link.hasAttribute('href')) {
    link.hidden = false;
    document.getElementById('recovery').hidden = false;
  }
}

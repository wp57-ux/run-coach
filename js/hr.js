// Heart rate from a Bluetooth armband (Dec 19): any monitor with the standard
// heart-rate service, like the Polar Verity Sense. Works in Chrome on Android
// (Web Bluetooth); iPhones can't, so there you type the average in afterwards.
// Nothing is stored here: the workout keeps its own averages.

let dev = null;
let bpm = null;
let at = 0;
let wanted = false;
const listeners = new Set();

export const supported = () => typeof navigator !== 'undefined' && !!navigator.bluetooth;
export const connected = () => !!dev?.gatt?.connected;
// The latest reading, if it's fresh (an armband sends about once a second).
export const current = () => (connected() && Date.now() - at < 5000 ? bpm : null);
export const deviceName = () => dev?.name || 'armband';
export const onChange = fn => (listeners.add(fn), () => listeners.delete(fn));
const tell = () => listeners.forEach(fn => { try { fn(bpm); } catch {} });

// Heart Rate Measurement: flags byte, then the rate as 8 or 16 bits.
export function parse(view) {
  const flags = view.getUint8(0);
  return flags & 1 ? view.getUint16(1, true) : view.getUint8(1);
}

function onValue(e) {
  const v = parse(e.target.value);
  if (v > 25 && v < 240) { bpm = v; at = Date.now(); tell(); }
}

async function attach(d) {
  const server = await d.gatt.connect();
  const svc = await server.getPrimaryService('heart_rate');
  const ch = await svc.getCharacteristic('heart_rate_measurement');
  ch.removeEventListener('characteristicvaluechanged', onValue);
  ch.addEventListener('characteristicvaluechanged', onValue);
  await ch.startNotifications();
}

function watch(d) {
  if (d.__rc) return;
  d.__rc = true;
  d.addEventListener('gattserverdisconnected', async () => {
    bpm = null;
    tell();
    // Out of range for a moment, or the armband slept: try again a few times.
    for (let i = 0; i < 6 && wanted && dev === d && !d.gatt.connected; i++) {
      await new Promise(r => setTimeout(r, 2000 * (i + 1)));
      try { await attach(d); tell(); return; } catch {}
    }
  });
}

// Must run straight from a tap: Chrome shows its own list of nearby monitors.
export async function connect() {
  const d = await navigator.bluetooth.requestDevice({ filters: [{ services: ['heart_rate'] }] });
  dev = d;
  wanted = true;
  watch(d);
  await attach(d);
  tell();
  return d.name || 'armband';
}

// Reconnects, without a tap, to an armband you've connected before, where
// Chrome allows it. Quietly gives up after a few seconds.
export async function reconnect() {
  if (!supported() || connected() || !navigator.bluetooth.getDevices) return false;
  try {
    const list = await navigator.bluetooth.getDevices();
    for (const d of list) {
      try {
        await Promise.race([attach(d), new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 6000))]);
        dev = d;
        wanted = true;
        watch(d);
        tell();
        return true;
      } catch {}
    }
  } catch {}
  return false;
}

export function disconnect() {
  wanted = false;
  const d = dev;
  dev = null;
  bpm = null;
  try { d?.gatt?.disconnect(); } catch {}
  tell();
}

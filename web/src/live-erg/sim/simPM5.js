import { SIM_PACKET_S, simScript } from './simScript.js';

// A fake PM5 for the simulated debug mode (#909): the same
// { device, chars, errors } that openPM5() resolves to, so usePM5's real
// subscribe, parsers, merge and finish logic run on it unchanged. This file
// owns only the timer and the CSAFE byte packing; what is sent comes from
// simScript.js. Byte offsets follow pm5Bluetooth.js's parsers (CSAFE rev 0.34).

const PACKET_MS = SIM_PACKET_S * 1000;

function put24(dv, at, value) {
  const n = Math.max(0, Math.round(value));
  dv.setUint8(at, n & 0xff);
  dv.setUint8(at + 1, (n >> 8) & 0xff);
  dv.setUint8(at + 2, (n >> 16) & 0xff);
}

// 0031, 19 bytes.
export function encodeGeneral(g) {
  const dv = new DataView(new ArrayBuffer(19));
  put24(dv, 0, g.elapsedTime * 100);
  put24(dv, 3, g.distance * 10);
  dv.setUint8(6, g.workoutType);
  dv.setUint8(7, g.intervalType);
  dv.setUint8(8, g.workoutState);
  dv.setUint8(9, g.rowingState);
  dv.setUint8(10, g.strokeState);
  put24(dv, 11, g.totalWorkDistance);
  dv.setUint8(18, g.dragFactor);
  return dv;
}

// 0032, 17 bytes. Heart rate (byte 6) stays 0: the app never reads it.
export function encodeAdd1(a) {
  const dv = new DataView(new ArrayBuffer(17));
  put24(dv, 0, a.elapsedTime * 100);
  dv.setUint16(3, Math.round(a.speed * 1000), true);
  dv.setUint8(5, a.strokeRate);
  dv.setUint16(7, a.currentPace, true);
  dv.setUint16(9, a.averagePace, true);
  return dv;
}

// 0033, 20 bytes.
export function encodeAdd2(a) {
  const dv = new DataView(new ArrayBuffer(20));
  put24(dv, 0, a.elapsedTime * 100);
  dv.setUint8(3, a.intervalCount);
  dv.setUint16(4, a.averagePower, true);
  dv.setUint16(6, a.totalCalories, true);
  return dv;
}

// 0039, 20 bytes.
export function encodeSummary(s) {
  const dv = new DataView(new ArrayBuffer(20));
  put24(dv, 4, s.elapsedTime * 100);
  put24(dv, 7, s.distance * 10);
  dv.setUint8(10, s.avgSpm);
  dv.setUint8(15, 125);
  dv.setUint8(17, s.workoutType);
  return dv;
}

function characteristic(uuid, onStart) {
  const char = new window.EventTarget();
  char.uuid = uuid;
  char.value = null;
  char.startNotifications = async () => {
    onStart?.();
    return char;
  };
  char.stopNotifications = async () => char;
  char.send = (dv) => {
    char.value = dv;
    char.dispatchEvent(new window.Event('characteristicvaluechanged'));
  };
  return char;
}

// Packets start when 0031's notifications do, as on a real PM5, and stop on
// gatt.disconnect(). `timers` is for tests.
export function connectSimulatedPM5(preset, timers = globalThis) {
  let handle = null;
  let tS = 0;
  let summarySent = false;
  const device = new window.EventTarget();
  const stop = () => {
    if (handle != null) timers.clearInterval(handle);
    handle = null;
  };
  const tick = () => {
    const out = simScript(preset, tS);
    if (out.add1) chars.additionalStatus1.send(encodeAdd1(out.add1));
    if (out.add2) chars.additionalStatus2.send(encodeAdd2(out.add2));
    chars.generalStatus.send(encodeGeneral(out.general));
    if (out.summary && !summarySent) {
      summarySent = true;
      chars.workoutSummary.send(encodeSummary(out.summary));
    }
    // Simulated time runs `speed` times faster; packets stay at 2 Hz.
    tS += SIM_PACKET_S * (preset.speed || 1);
  };
  const chars = {
    generalStatus: characteristic('ce060031-sim', () => {
      if (handle == null && device.gatt.connected) {
        handle = timers.setInterval(tick, PACKET_MS);
      }
    }),
    additionalStatus1: characteristic('ce060032-sim'),
    additionalStatus2: characteristic('ce060033-sim'),
    workoutSummary: characteristic('ce060039-sim'),
  };
  device.id = 'simulated';
  device.name = 'Simulated PM5';
  device.gatt = {
    connected: true,
    disconnect() {
      if (!device.gatt.connected) return;
      device.gatt.connected = false;
      stop();
      device.dispatchEvent(new window.Event('gattserverdisconnected'));
    },
  };
  return { device, chars, errors: {} };
}

// Bluetooth transport for the PM5's CSAFE control channel: requests go to
// 0x0021, replies come back as notifications on 0x0022 ("PM CSAFE
// Communication Definition" rev 0.34, p.16). Takes the device or its
// characteristics as arguments, so it shares no state with pm5Bluetooth.js.
import {
  PM5_CONTROL_SERVICE,
  PM5_CSAFE_FROM_PM,
  PM5_CSAFE_TO_PM,
} from '../../constants/csafe.js';

export const PM5_NO_CONTROL = 'PM5_NO_CONTROL';
export const PM5_SUBSCRIBE_FAILED = 'PM5_SUBSCRIBE_FAILED';

function coded(message, code, cause) {
  const err = new Error(message, { cause });
  err.code = code;
  return err;
}

export async function openControl(device) {
  try {
    const service = await device.gatt.getPrimaryService(PM5_CONTROL_SERVICE);
    const [toPm, fromPm] = await Promise.all([
      service.getCharacteristic(PM5_CSAFE_TO_PM),
      service.getCharacteristic(PM5_CSAFE_FROM_PM),
    ]);
    return { toPm, fromPm };
  } catch (cause) {
    throw coded('PM5 control service not available', PM5_NO_CONTROL, cause);
  }
}

export function createBleTransport({ toPm, fromPm }) {
  const listeners = new Set();
  // Copied at once: the browser may reuse the DataView for the next
  // notification before a listener reads it.
  const onValue = (event) => {
    const view = event.target.value;
    if (!view) return;
    const bytes = new Uint8Array(
      view.buffer,
      view.byteOffset,
      view.byteLength
    ).slice();
    listeners.forEach((listener) => listener(bytes));
  };

  return {
    async start() {
      // Listen before starting notifications so a reply sent in between is
      // kept (as pm5Bluetooth.js subscribe does).
      fromPm.addEventListener('characteristicvaluechanged', onValue);
      try {
        await fromPm.startNotifications();
      } catch (cause) {
        fromPm.removeEventListener('characteristicvaluechanged', onValue);
        throw coded(
          'PM5 reply notifications did not start',
          PM5_SUBSCRIBE_FAILED,
          cause
        );
      }
    },
    write(bytes) {
      return toPm.writeValueWithResponse(bytes);
    },
    onChunk(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async stop() {
      fromPm.removeEventListener('characteristicvaluechanged', onValue);
      listeners.clear();
      try {
        await fromPm.stopNotifications();
      } catch {
        // Expected non-event: stop runs on teardown, often after the link has
        // already dropped, when there is nothing left to stop.
      }
    },
  };
}

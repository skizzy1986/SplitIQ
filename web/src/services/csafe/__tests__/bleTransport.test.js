import { describe, expect, it, vi } from 'vitest';
import {
  PM5_CONTROL_SERVICE,
  PM5_CSAFE_FROM_PM,
  PM5_CSAFE_TO_PM,
} from '../../../constants/csafe.js';
import {
  PM5_NO_CONTROL,
  PM5_SUBSCRIBE_FAILED,
  createBleTransport,
  openControl,
} from '../bleTransport.js';

// A characteristic stand-in with the Web Bluetooth calls this module uses,
// as services/__tests__/pm5Bluetooth.test.js mocks them.
function makeChar(uuid, overrides = {}) {
  const listeners = new Set();
  const calls = [];
  return {
    uuid,
    calls,
    addEventListener: vi.fn((type, fn) => {
      calls.push(`add:${type}`);
      listeners.add(fn);
    }),
    removeEventListener: vi.fn((type, fn) => {
      calls.push(`remove:${type}`);
      listeners.delete(fn);
    }),
    startNotifications: vi.fn(async () => {
      calls.push('start');
    }),
    stopNotifications: vi.fn(async () => {}),
    writeValueWithResponse: vi.fn(async () => {}),
    emit(view) {
      listeners.forEach((fn) => fn({ target: { value: view } }));
    },
    listenerCount: () => listeners.size,
    ...overrides,
  };
}

function makeDevice(service) {
  return {
    gatt: {
      getPrimaryService: vi.fn(async (uuid) => {
        if (uuid !== PM5_CONTROL_SERVICE || !service) {
          throw new Error('NotFoundError');
        }
        return service;
      }),
    },
  };
}

describe('openControl', () => {
  it('TC-42: returns the 0021 and 0022 characteristics of the control service', async () => {
    const toPm = makeChar(PM5_CSAFE_TO_PM);
    const fromPm = makeChar(PM5_CSAFE_FROM_PM);
    const service = {
      getCharacteristic: vi.fn(async (uuid) =>
        uuid === PM5_CSAFE_TO_PM ? toPm : fromPm
      ),
    };
    const device = makeDevice(service);
    expect(await openControl(device)).toEqual({ toPm, fromPm });
    expect(device.gatt.getPrimaryService).toHaveBeenCalledWith(
      'ce060020-43e5-11e4-916c-0800200c9a66'
    );
    expect(service.getCharacteristic.mock.calls.map((c) => c[0])).toEqual([
      'ce060021-43e5-11e4-916c-0800200c9a66',
      'ce060022-43e5-11e4-916c-0800200c9a66',
    ]);
  });

  it('TC-42: a missing service or characteristic throws PM5_NO_CONTROL with its cause', async () => {
    const missing = openControl(makeDevice(null));
    await expect(missing).rejects.toMatchObject({ code: PM5_NO_CONTROL });
    await expect(missing).rejects.toHaveProperty(
      'cause.message',
      'NotFoundError'
    );

    const noChar = makeDevice({
      getCharacteristic: vi.fn(async () => {
        throw new Error('NotFoundError');
      }),
    });
    await expect(openControl(noChar)).rejects.toMatchObject({
      code: 'PM5_NO_CONTROL',
    });
  });
});

describe('createBleTransport', () => {
  it('TC-43: start adds the listener before starting notifications', async () => {
    const fromPm = makeChar(PM5_CSAFE_FROM_PM);
    const transport = createBleTransport({ toPm: makeChar('to'), fromPm });
    await transport.start();
    expect(fromPm.calls).toEqual(['add:characteristicvaluechanged', 'start']);
  });

  it('TC-43: a failed start removes the listener and throws PM5_SUBSCRIBE_FAILED', async () => {
    const cause = new Error('GATT operation failed');
    const fromPm = makeChar(PM5_CSAFE_FROM_PM, {
      startNotifications: vi.fn(async () => {
        throw cause;
      }),
    });
    const transport = createBleTransport({ toPm: makeChar('to'), fromPm });
    await expect(transport.start()).rejects.toMatchObject({
      code: PM5_SUBSCRIBE_FAILED,
      cause,
    });
    expect(fromPm.removeEventListener).toHaveBeenCalledWith(
      'characteristicvaluechanged',
      expect.any(Function)
    );
    expect(fromPm.listenerCount()).toBe(0);
  });

  it('TC-44: write uses writeValueWithResponse with the frame bytes', async () => {
    const toPm = makeChar(PM5_CSAFE_TO_PM);
    const transport = createBleTransport({ toPm, fromPm: makeChar('from') });
    const frame = Uint8Array.from([0xf1, 0x1a, 0x01, 0x8d, 0x96, 0xf2]);
    await transport.write(frame);
    expect(toPm.writeValueWithResponse).toHaveBeenCalledWith(frame);
  });

  it('TC-44: each notification reaches listeners as a copied Uint8Array', async () => {
    const fromPm = makeChar(PM5_CSAFE_FROM_PM);
    const transport = createBleTransport({ toPm: makeChar('to'), fromPm });
    await transport.start();
    const got = [];
    const unsubscribe = transport.onChunk((bytes) => got.push(bytes));
    // A view into a larger buffer, as a stack may hand over.
    const buffer = new Uint8Array([9, 0xf1, 0x01, 0x01, 0xf2, 9]).buffer;
    const view = new DataView(buffer, 1, 4);
    fromPm.emit(view);
    expect(got).toHaveLength(1);
    expect(got[0]).toBeInstanceOf(Uint8Array);
    expect(Array.from(got[0])).toEqual([0xf1, 0x01, 0x01, 0xf2]);
    // Reusing the buffer afterwards does not change what was delivered.
    new Uint8Array(buffer).fill(0);
    expect(Array.from(got[0])).toEqual([0xf1, 0x01, 0x01, 0xf2]);
    fromPm.emit(undefined);
    expect(got).toHaveLength(1);
    unsubscribe();
    fromPm.emit(view);
    expect(got).toHaveLength(1);
  });

  it('TC-44: stop removes the listener and tolerates a rejecting stopNotifications', async () => {
    const fromPm = makeChar(PM5_CSAFE_FROM_PM, {
      stopNotifications: vi.fn(async () => {
        throw new Error('NetworkError: GATT Server is disconnected');
      }),
    });
    const transport = createBleTransport({ toPm: makeChar('to'), fromPm });
    await transport.start();
    const got = [];
    transport.onChunk((bytes) => got.push(bytes));
    await expect(transport.stop()).resolves.toBeUndefined();
    expect(fromPm.stopNotifications).toHaveBeenCalled();
    expect(fromPm.listenerCount()).toBe(0);
    fromPm.emit(new DataView(new ArrayBuffer(2)));
    expect(got).toHaveLength(0);
  });
});

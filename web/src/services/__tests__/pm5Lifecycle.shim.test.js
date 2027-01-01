import { describe, expect, it, vi } from 'vitest';
import { installBluetoothLowEnergyShim } from '@capgo/capacitor-bluetooth-low-energy/dist/esm/shim.js';
import { parseGeneralStatus, subscribe } from '../pm5Bluetooth.js';

const service = 'ce060030-43e5-11e4-916c-0800200c9a66';
const characteristic = 'ce060031-43e5-11e4-916c-0800200c9a66';

describe('installed Capgo shim', () => {
  it('keeps a packet during delayed notification startup and removes its listener', async () => {
    const events = {};
    let finishStart;
    const start = new Promise((resolve) => {
      finishStart = resolve;
    });
    const plugin = {
      initialize: vi.fn().mockResolvedValue(),
      addListener: vi.fn(async (name, callback) => {
        events[name] = callback;
        return { remove() {} };
      }),
      getConnectedDevices: vi
        .fn()
        .mockResolvedValue({ devices: [{ deviceId: 'AA', name: 'PM5' }] }),
      discoverServices: vi.fn().mockResolvedValue(),
      getServices: vi.fn().mockResolvedValue({
        services: [
          {
            uuid: service,
            characteristics: [
              { uuid: characteristic, properties: {}, descriptors: [] },
            ],
          },
        ],
      }),
      startCharacteristicNotifications: vi.fn(() => start),
    };
    const root = { navigator: {} };
    installBluetoothLowEnergyShim(plugin, {
      root,
      isNativePlatform: true,
      isPluginAvailable: true,
    });
    const [device] = await root.navigator.bluetooth.getDevices();
    const [again] = await root.navigator.bluetooth.getDevices();
    expect(again).toBe(device);
    const svc = await device.gatt.getPrimaryService(service);
    const char = await svc.getCharacteristic(characteristic);
    const received = vi.fn();
    const pending = subscribe(char, parseGeneralStatus, received);
    await vi.waitFor(() =>
      expect(plugin.startCharacteristicNotifications).toHaveBeenCalledOnce()
    );
    const packet = Array(19).fill(0);
    packet[8] = 5;
    const event = { deviceId: 'AA', service, characteristic, value: packet };
    events.characteristicChanged(event);
    expect(received).toHaveBeenCalledOnce();
    finishStart();
    const dispose = await pending;
    dispose();
    events.characteristicChanged(event);
    expect(received).toHaveBeenCalledOnce();
  });
});

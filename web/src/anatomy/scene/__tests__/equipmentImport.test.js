import { BARBELL } from '../../../squat/constants/barbell.js';

// A static import runs before createAnatomyScene.js turns colour management
// off, so an equipment module that made a colour, material, geometry or
// vector at module scope would make it under the default and convert it.
// Here every function and class three exports throws when it is called or
// constructed, and the registry (which imports every builder) is imported
// fresh against that: the import must not throw.
//
// vi.doMock is not hoisted and applies to the next dynamic import;
// vi.resetModules clears the module cache so the registry is evaluated
// again rather than served from it (Vitest docs, Context7 /vitest-dev/vitest,
// docs/api/vi.md: vi.doMock, vi.resetModules).
const calls = [];

beforeEach(() => {
  calls.length = 0;
  vi.resetModules();
  vi.doMock('three', async () => {
    const actual = await vi.importActual('three');
    return Object.fromEntries(
      Object.entries(actual).map(([name, value]) => [
        name,
        typeof value === 'function'
          ? function trapped() {
              calls.push(name);
              throw new Error(`three.${name} used`);
            }
          : value,
      ])
    );
  });
});
afterEach(() => {
  vi.doUnmock('three');
  vi.resetModules();
});

describe('the equipment modules', () => {
  it('make nothing with three when they are imported', async () => {
    const { buildEquipment } = await import('../equipment/index.js');
    expect(calls).toEqual([]);
    expect(typeof buildEquipment).toBe('function');
  });

  it('were imported against the trapped three: building a bar reaches it', async () => {
    const { buildEquipment } = await import('../equipment/index.js');
    const ctx = {
      meta: { bar: { c: [0, 0, 0] } },
      matrixFor: () => new Float32Array(16),
      movers: [],
      geometries: [],
      materials: [],
      group: { add() {} },
      shadows: false,
    };
    expect(() => buildEquipment({ bar: BARBELL }, ctx)).toThrow(
      'three.MeshStandardMaterial used'
    );
    expect(calls).toEqual(['MeshStandardMaterial']);
  });
});

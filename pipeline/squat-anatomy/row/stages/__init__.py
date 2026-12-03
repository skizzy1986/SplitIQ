"""The row's stage registry: what each stage reads and writes, what it needs fetched, what it costs, and whether CI
runs it. Each stage's output is a committed cache under pipeline/row/, pinned here by sha256: the committed bytes
are what the gate in CI, the later stages and the built manifest read."""
from dataclasses import dataclass
from typing import Callable

from row.stages import armik, motion, paths, stroke, tables, upper


@dataclass(frozen=True)
class Stage:
    name: str
    fn: Callable
    inputs: tuple
    outputs: tuple
    needs: str
    runtime_s: str
    ci: bool


STAGES = {s.name: s for s in [
    Stage('paths', paths.run, ('the shipped squat', 'frames3', 'deltas3', 'hips3', 'mlen3', 'curve_alpha', 'curve_ends'),
          paths.OUTPUTS, 'the model file', '~2300', False),
    Stage('stroke', stroke.run, ('the shipped squat', 'frames3', 'base', 'Tcur', 'girdle_p', 'armik4_x'), stroke.OUTPUTS,
          'the rowing data', '~30', False),
    Stage('armik', armik.run, ('stroke.npz', 'the shipped squat', 'base', 'Tcur', 'girdle_p', 'armik4_x'), armik.OUTPUTS,
          'the STLs', '~4600', False),
    Stage('upper', upper.run, ('stroke.npz', 'armik.npz', 'the shipped squat', 'base', 'st_W', 'Tcur'), upper.OUTPUTS,
          'the STLs', '~1600', False),
    Stage('motion', motion.run, ('pathmodel.json', 'stroke.npz', 'armik.npz', 'the shipped squat'), motion.OUTPUTS,
          'nothing fetched', '~600', False),
    Stage('tables', tables.run, ('stroke.npz', 'armik.npz', 'motion.npz', 'the shipped squat'), tables.OUTPUTS,
          'the STLs', '~10', False),
]}

# sha256 of each committed cache. Regenerate and re-pin only when the change is intended, and say which machine
# wrote it: on another CPU stage paths may write other bytes (docs/ARCHITECTURE.md, section 5), and stage stroke's
# solve may differ in its last bits (its test then compares the numbers, as the squat's stage tests do).
PINS = {
    'pathmodel.json': 'c8281cef7b3cbf323ca7d7fd685c096a06bea1529b3e65c0831d1639d890b43f',
    'stroke.npz': '48c60627f56e48d2840feff0f1bce7b91e98db125b148cec04efcf8a964d6314',
    'armik.npz': '3584c0befa67cd8d8b14ea0a09cd254cc3dbe152184bef7b8ac71e1fdf3d0c73',
    'upper.npz': '6c1ac4f110f268378871b2a740b0aa15a6e3af5481681f5464505af81dcc8db0',
    'motion.npz': 'e07bfb8502087a148805f329e5ee31b2f38c5a2dbe44fe620f710a56c5b0d321',
    'tables.json': '5b36fb4747e2d18a8c398c85677ffa55faa88968a5cd353066b4d281d98e2df9',
}

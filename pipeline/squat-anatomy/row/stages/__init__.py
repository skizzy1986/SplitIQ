"""The row's stage registry: what each stage reads and writes, what it needs fetched, what it costs, and whether CI
runs it. Each stage's output is a committed cache under pipeline/row/, pinned here by sha256: the committed bytes
are what the gate in CI, the later stages and the built manifest read."""
from dataclasses import dataclass
from typing import Callable

from row.stages import armik, motion, paths, stroke, upper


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
    Stage('stroke', stroke.run, ('the shipped squat', 'frames3', 'base', 'Tcur', 'girdle_p'), stroke.OUTPUTS,
          'the rowing data', '~10', False),
    Stage('armik', armik.run, ('stroke.npz', 'the shipped squat', 'base', 'Tcur', 'girdle_p', 'armik4_x'), armik.OUTPUTS,
          'the STLs', '~4100', False),
    Stage('upper', upper.run, ('stroke.npz', 'armik.npz', 'the shipped squat', 'base', 'st_W', 'Tcur'), upper.OUTPUTS,
          'the STLs', '~4800', False),
    Stage('motion', motion.run, ('pathmodel.json', 'stroke.npz', 'armik.npz', 'the shipped squat'), motion.OUTPUTS,
          'nothing fetched', '~900', False),
]}

# sha256 of each committed cache. Regenerate and re-pin only when the change is intended, and say which machine
# wrote it: on another CPU stage paths may write other bytes (docs/ARCHITECTURE.md, section 5), and stage stroke's
# solve may differ in its last bits (its test then compares the numbers, as the squat's stage tests do).
PINS = {
    'pathmodel.json': 'c8281cef7b3cbf323ca7d7fd685c096a06bea1529b3e65c0831d1639d890b43f',
    'stroke.npz': '2e9b74b98288842acfd52bec960f810341b2f715acefcf5924e6248a04ef9428',
    'armik.npz': '137795e0a6d35420f1267f54bd700adb458b34b4c6c4cc2fef5373b0eacc3c22',
    'upper.npz': '84b2de9b3aeb7861c66b6e525a2c4fe44d2263218226534fc4ca0f29b8665973',
    'motion.npz': '11e59a83748bade5a065c7960738ec82a6440a6d3db60aea3575fa9f8413e2de',
}

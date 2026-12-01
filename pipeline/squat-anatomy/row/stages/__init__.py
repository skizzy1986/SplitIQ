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
    'stroke.npz': '3ad3912844cf030807127c17c1d4f55231dca4a5b101da70b3da5f42bfa87eed',
    'armik.npz': '36662bbaaf38feababa3492dadad5f5f71bf001be5f594f21d2537eb7b65d622',
    'upper.npz': 'f92ab4a9d37c34def75d4a7bb1a7b79ffad7e39a7cf85d0a754d804f083f518a',
    'motion.npz': '11e59a83748bade5a065c7960738ec82a6440a6d3db60aea3575fa9f8413e2de',
}

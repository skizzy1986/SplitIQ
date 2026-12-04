"""The rowing data's licence file (spec-759 D16): `python -m row build` writes it beside the three files, and the same
text is committed as pipeline/row/LICENSE.md, beside the caches the build reads. One text for both places, so the
built file can be held to the committed one byte for byte."""
from pathlib import Path

NAME = 'LICENSE.md'

TEXT = """# Licence for the rowing anatomy data

This licence covers the rowing anatomy data:

- `anatomy-body.bin`, `row-motion.bin` and `row-manifest.json`, the three files
  `python -m row build` writes, with a copy of this file beside them;
- the stage caches the build reads, committed with a copy of this file in
  `pipeline/squat-anatomy/pipeline/row/`: `pathmodel.json`, `stroke.npz`,
  `armik.npz`, `upper.npz`, `motion.npz` and `tables.json`.

They contain geometry derived from **BodyParts3D**, © The Database Center for
Life Science (DBCLS), licensed under the
[Creative Commons Attribution-Share Alike 2.1 Japan](https://creativecommons.org/licenses/by-sa/2.1/jp/deed.en)
licence (CC BY-SA 2.1 JP). Source: <https://lifesciencedb.jp/bp3d/>.

The derived data in these files — scaled, posed, decimated and quantised
meshes, muscle-path curves, and the rowing stroke's frames, curves and
per-sample tables built on them — is shared under the same terms, CC BY-SA 2.1
JP. You may copy and adapt it provided you credit BodyParts3D © DBCLS, state
that changes were made, and share your adaptation under the same licence.

The stroke's timing and the shape of its joint curves are read from the
Engstrom et al. (2023) rowing dataset, under the MIT licence. The leg-muscle
paths' wrap cylinders start from the LaiUhlrich2022 OpenSim model. The
repository's `NOTICE.md` gives both notices and their terms.

Nothing else in this repository is covered by this licence. The code that
reads and writes these files is under the repository's root `LICENSE`, except
where `NOTICE.md` says otherwise.
"""


def write(out_dir):
    """Write LICENSE.md into ``out_dir``; returns its path."""
    p = Path(out_dir) / NAME
    p.write_text(TEXT, encoding='utf-8')
    return p

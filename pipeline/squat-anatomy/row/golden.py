"""The rowing data files' golden values (spec-759 §2.14): the manifest's bytes and sha256, and each bin's raw
(decompressed) bytes and raw sha256, as python -m row build writes them from the committed caches. Gzip bytes depend
on the zlib build and are reported, never pinned. A build that moves any of these must be intended: re-pin all of
them together, from one build, and say why.

verify() reads a built folder with core.datafile.read, which checks every bin against the manifest's lock, and
compares the values: python -m row verify DIR exits 0, or 1 on any mismatch."""
import hashlib
import zlib
from pathlib import Path

from core import datafile
from core.paths import MissingInputError
from row.build import BIN_NAMES, MANIFEST_NAME

MANIFEST_BYTES = 91141
MANIFEST_SHA256 = 'daa6202782236c24a06c00f743b743abc3cc5742b9ae97ff0921de732eaee852'
BINS = {'body': (2684875, 'd31cb4f7b9675b1846821a46a9c65b1171f6a28a0d8c3d711b6128a6b542daed'),
        'motion': (1018032, 'bb144657caab62832967d92e7c04e699e3dff4601b000336391073b8af2ab864')}


def verify(folder, log=print):
    """Whether the folder holds the golden files; prints each value with ok or MISMATCH."""
    d = Path(folder)
    mp = d / MANIFEST_NAME
    try:
        man, _ = datafile.read(mp, {i: d / name for i, name in BIN_NAMES.items()})
    except MissingInputError:
        raise
    except (ValueError, OSError, EOFError, zlib.error) as e:     # a lock, an entry, the JSON or a gzip stream
        log(f'{d}: {e}  MISMATCH')
        return False
    mb = mp.read_bytes()
    lock = {b['id']: b for b in man.get('bins', ())}
    rows = [('manifest bytes', len(mb), MANIFEST_BYTES),
            ('manifest sha256', hashlib.sha256(mb).hexdigest(), MANIFEST_SHA256)]
    for i, (n, sha) in BINS.items():
        rows += [(f'{i} raw bytes', lock.get(i, {}).get('rawBytes'), n),
                 (f'{i} raw sha256', lock.get(i, {}).get('rawSha256'), sha)]
    for what, got, want in rows:
        log(f'{what:16} {got}  ' + ('ok' if got == want else f'MISMATCH (golden {want})'))
    return all(got == want for _, got, want in rows)

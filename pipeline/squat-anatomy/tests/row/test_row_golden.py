"""row/golden.py (spec-759 §2.14; #759 AC5): a build from the committed caches is the golden data, and python -m
row verify says so, exits 1 on a folder with one byte flipped and 3 on a folder that is not there."""
import hashlib
import shutil

import pytest

from row import build, golden
from row.cli import main


def test_a_build_from_the_committed_caches_is_the_golden_data(row_build):
    out, man, _ = row_build
    mb = (out / build.MANIFEST_NAME).read_bytes()
    assert (len(mb), hashlib.sha256(mb).hexdigest()) == (golden.MANIFEST_BYTES, golden.MANIFEST_SHA256)
    assert {b['id']: (b['rawBytes'], b['rawSha256']) for b in man['bins']} == golden.BINS
    assert golden.verify(out, log=lambda *_: None)


def test_verify_exits_0_on_the_build(row_build, capsys):
    assert main(['verify', str(row_build[0])]) == 0
    lines = capsys.readouterr().out.splitlines()
    assert len(lines) == 6 and all(ln.endswith('  ok') for ln in lines)


@pytest.mark.parametrize('name, at', [(build.MANIFEST_NAME, 100), (build.BIN_NAMES['body'], 1000),
                                      (build.BIN_NAMES['motion'], 1000)])
def test_verify_exits_1_on_a_folder_with_one_byte_flipped(row_build, tmp_path, capsys, name, at):
    copy = tmp_path / 'copy'
    shutil.copytree(row_build[0], copy)
    b = bytearray((copy / name).read_bytes())
    b[at] ^= 1
    (copy / name).write_bytes(bytes(b))
    assert main(['verify', str(copy)]) == 1
    assert 'MISMATCH' in capsys.readouterr().out


def test_verify_of_a_missing_folder_exits_3(tmp_path, capsys):
    assert main(['verify', str(tmp_path / 'none')]) == 3
    err = capsys.readouterr().err
    assert err.startswith('row: missing file ') and err.endswith(' — check the path\n') and len(err.splitlines()) == 1

"""The rowing data's licence file (spec-759 D16; #759 AC4): the build writes it beside the three files, the same
bytes are committed beside the caches, and it names every file it covers."""
from row import build, licence
from row import paths as rowpaths
from row.stages import PINS


def test_the_built_licence_is_the_committed_one(paths, row_build):
    committed = (rowpaths.caches(paths) / licence.NAME).read_bytes()
    assert (row_build[0] / licence.NAME).read_bytes() == committed == licence.TEXT.encode('utf-8')


def test_it_names_every_file_it_covers_and_bodyparts3ds_licence(paths):
    for name in (build.MANIFEST_NAME, *build.BIN_NAMES.values(), *PINS):
        assert f'`{name}`' in licence.TEXT, name
    assert 'CC BY-SA 2.1 JP' in licence.TEXT and 'https://lifesciencedb.jp/bp3d/' in licence.TEXT
    assert 'NOTICE.md' in licence.TEXT and 'Engstrom et al. (2023)' in licence.TEXT

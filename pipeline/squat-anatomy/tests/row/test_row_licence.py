"""The rowing data's licence file and the repository's notices (spec-759 D16; #759 AC4): the build writes the licence
beside the three files, the same bytes are committed beside the caches, and it names every file it covers; NOTICE.md
names BodyParts3D with both its licence statements and every rowing file, gives the rowing data's MIT notice
verbatim, and says what the rowing paths take from OpenSim."""
import re

from row import build, inputs, licence
from row import paths as rowpaths
from row.stages import PINS


def _notice(paths):
    return (paths.repo / 'NOTICE.md').read_text(encoding='utf-8')


def _flat(text):
    """Every run of whitespace as one space, so a statement wrapped over lines reads as one string."""
    return ' '.join(text.split())


def _section(text, heading):
    """The section that starts with ``heading``, up to the next second-level heading."""
    return text.split('\n' + heading, 1)[1].split('\n## ', 1)[0]


def test_the_built_licence_is_the_committed_one(paths, row_build):
    committed = (rowpaths.caches(paths) / licence.NAME).read_bytes()
    assert (row_build[0] / licence.NAME).read_bytes() == committed == licence.TEXT.encode('utf-8')


def test_it_names_every_file_it_covers_and_bodyparts3ds_licence(paths):
    for name in (build.MANIFEST_NAME, *build.BIN_NAMES.values(), *PINS):
        assert f'`{name}`' in licence.TEXT, name
    assert 'CC BY-SA 2.1 JP' in licence.TEXT and 'https://lifesciencedb.jp/bp3d/' in licence.TEXT
    assert 'NOTICE.md' in licence.TEXT and 'Engstrom et al. (2023)' in licence.TEXT


def test_notice_names_bodyparts3d_with_both_statements_and_every_rowing_file(paths):
    """D16 (i): the licence page's CC BY 4.0 (updated 2025-02-27) and the archive's own grant, the data kept under
    CC BY-SA 2.1 JP; the three files, their LICENSE.md and the six caches."""
    section = _flat(_section(_notice(paths), '## BodyParts3D'))
    assert 'CC BY 4.0' in section and '2025-02-27' in section
    assert f'"{inputs.SKIN_ATTRIBUTION}"' in section and 'is kept under it' in section
    for name in (build.MANIFEST_NAME, *build.BIN_NAMES.values(), licence.NAME, *PINS):
        assert f'`{name}`' in section, name


def test_notice_gives_the_rowing_datas_mit_notice_verbatim(paths):
    """D16 (ii): the dataset's licence as row/inputs.py pins it, with its repository and commit."""
    section = _section(_notice(paths), '## Rowing biomechanics data')
    assert f'```text\n{inputs.ENGSTROM_LICENSE}```\n' in section
    assert inputs.ENGSTROM_REPO in section and f'`{inputs.ENGSTROM_COMMIT}`' in section
    assert build.LABEL in _flat(section)


def test_notice_says_what_the_rowing_paths_take_from_opensim(paths):
    """D16 (iii): the paragraph as it now stands, with the port's copyright line as core/wrap.py copies it from the
    pinned source header."""
    section = _flat(_section(_notice(paths), '## OpenSim'))
    header = (paths.project / 'core' / 'wrap.py').read_text(encoding='utf-8')
    copyright_line = re.search(r'Copyright \(c\) .*?(?=\s+\*)', header).group(0)
    assert copyright_line in section and 'Apache License 2.0' in section
    assert "The rowing dataset's leg-muscle paths are generated in this repository." in section
    assert 'LaiUhlrich2022' in section and 'the model file is not redistributed' in section


def test_the_documents_say_what_the_stroke_is(paths):
    """The pipeline's rule 3 (modelled, never measured): the stroke's label as the build writes it, in the README,
    ARCHITECTURE.md, NEW_MOVEMENT.md and NOTICE.md."""
    for path in (paths.project / 'README.md', paths.project / 'docs' / 'ARCHITECTURE.md',
                 paths.repo / 'docs' / 'onboarding' / 'NEW_MOVEMENT.md', paths.repo / 'NOTICE.md'):
        assert build.LABEL in _flat(path.read_text(encoding='utf-8')), path

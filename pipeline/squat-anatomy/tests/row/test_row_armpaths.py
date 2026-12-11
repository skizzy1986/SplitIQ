"""The row's arm paths (#906). What the pinned arm model files hold: the counts the design was made on (the tests
of row/model/armpaths.py itself join this file with it)."""
import collections

import pytest

from core import simm
from row import inputs


@pytest.mark.arm_models
def test_the_holzbaur_files_hold_what_the_design_counts(need_armmodels):
    """52 wrap surfaces, 3 of them switched off; 22 segments that slide on their parent with a coordinate, used by
    17 rows; 4 rows with points that switch on and off."""
    files = need_armmodels()['holzbaur']
    J = simm.read_joints(files[inputs.HOLZBAUR_JNT].read_bytes().decode('ascii'))
    M = simm.read_muscles(files[inputs.HOLZBAUR_MSL].read_bytes().decode('ascii'), J)
    assert len(J['wraps']) == 52 and len(M) == 50
    assert collections.Counter(w['type'] for w in J['wraps'].values()) == dict(ellipsoid=21, cylinder=16, torus=12, sphere=3)
    assert sorted(n for n, w in J['wraps'].items() if not w['active']) == ['APL', 'Delt3', 'Deltoid2']
    sliding = {j['child'] for j in J['joints'].values()
               if any(j['components'][c][0] == 'function' for c in ('tx', 'ty', 'tz'))}
    assert len(sliding) == 22
    assert sum(any(p['segment'] in sliding for p in row['points']) for row in M.values()) == 17
    # one of the 22 carries the next sliding segment and no point of its own; one slides on two coordinates
    assert len(sliding & {p['segment'] for row in M.values() for p in row['points']}) == 21
    two = [j['child'] for j in J['joints'].values() if j['child'] in sliding
           and len({j['components'][c][2] for c in ('tx', 'ty', 'tz') if j['components'][c][0] == 'function'}) > 1]
    assert two == ['bicpt2']
    assert sorted(n for n, row in M.items() if any(p['range'] for p in row['points'])) == ['BIClong', 'BICshort', 'BRA', 'PT']

"""The muscles the row's data leaves out (#956, row/withheld.py): the list, what stage upper does with it (the
committed upper.npz), and that both pinned lists name only muscles the stage judges."""
import numpy as np
import pytest

from row import thigh_contact, upper_misses, withheld

# The 46, by their places in the squat's muscle table: the 28 of the upper arm and the forearm (89 to 116), the
# shoulder's twelve (77 to 88), and six of the back and the chest that end on the arm, the collarbone or the shoulder
# blade
IDS = sorted([*range(89, 117), *range(77, 89), 54, 55, 58, 59, 62, 63])
# vertices and triangles of the two blended sets: (written, left out)
ST, LB = ((4680, 9094), (15595, 30682)), ((6477, 12776), (1282, 2600))


def _names(shipped):
    return [m['name'] for m in shipped.meta['muscles']]


def test_the_list_is_the_46_of_the_arm_and_the_shoulder(shipped):
    names = _names(shipped)
    assert len(names) == 118 and len(set(names)) == 118
    assert len(withheld.MUSCLES) == len(set(withheld.MUSCLES)) == 46
    assert withheld.ids(names) == IDS
    assert [names[m] for m in (54, 55, 58, 59, 62, 63)] == [
        'Latissimus dorsi', 'Trapezius (descending part)', 'Rhomboid major', 'Rhomboid minor', 'Pectoralis minor',
        'Subclavius']
    assert names[77] == 'Deltoid (acromial part)' and names[116] == 'Pronator quadratus'
    with pytest.raises(ValueError):
        withheld.ids(names[:100])


def test_the_cache_holds_the_muscles_judged_and_keeps_the_others_apart(upper_cache, shipped):
    """upper.npz's st and lb are the 28 muscles stage upper judges, whole; the 46 left out are under withheld_*,
    with their own triangles, and in neither set (tests/row/test_row_upper.py holds both to the rig, row by row)."""
    z = upper_cache
    assert z['withheld'].tolist() == IDS
    judged = sorted(set(z['st_mid'].tolist()) | set(z['lb_mid'].tolist()))
    assert judged == z['mids'].tolist() and len(judged) == 28 and not set(judged) & set(IDS)
    assert sorted(set(z['withheld_st_mid'].tolist()) | set(z['withheld_lb_mid'].tolist())) == IDS
    assert set(z['withheld_lb_mid'].tolist()) == {_names(shipped).index('Latissimus dorsi')}
    for name, (kept, out) in (('st', ST), ('lb', LB)):
        for prefix, (nv, nt) in ((name, kept), (f'withheld_{name}', out)):
            rest, faces, mid = z[f'{prefix}_rest'], z[f'{prefix}_idx'], z[f'{prefix}_mid']
            assert (len(rest), len(faces)) == (nv, nt), prefix
            assert z[f'{prefix}_bi'].shape == z[f'{prefix}_bw'].shape == (nv, 4) and len(mid) == nv, prefix
            assert np.array_equal(np.unique(faces), np.arange(nv)), prefix              # every vertex, no other
            assert (mid[faces] == mid[faces][:, :1]).all(), prefix                      # no triangle joins two muscles
            assert (z[f'{prefix}_bw'].astype(int).sum(1) == 255).all(), prefix
    assert len(z['st_tw']) == ST[0][0] and len(z['withheld_st_tw']) == ST[1][0]
    # every muscle of the two sets is in one or the other, with the vertices the shipped squat's lb gives it
    lb = np.bincount(shipped.arr['lb_mid'], minlength=118)
    got = np.bincount(z['lb_mid'], minlength=118) + np.bincount(z['withheld_lb_mid'], minlength=118)
    assert np.array_equal(got, lb) and len(shipped.arr['lb_mid']) == sum(LB[0][:1] + LB[1][:1])


def test_no_pinned_row_names_a_muscle_the_row_leaves_out(upper_cache, shipped):
    """The gate's two lists hold muscles the stage judges, and no others; the rows are those the lists held for
    them before the stroke's arm changed, each at its figure."""
    names = _names(shipped)
    judged = {names[m] for m in upper_cache['mids']}
    assert {m for m, _, _, _ in upper_misses.MISSES} | {m for m, _, _, _ in thigh_contact.THIGH} <= judged
    assert not ({m for m, _, _, _ in upper_misses.MISSES} | {m for m, _, _, _ in thigh_contact.THIGH}) & set(
        withheld.MUSCLES)
    assert upper_misses.MISSES == (('External oblique', 'depth', 5.39, 37), ('External oblique', 'volume', 14.46, 3),
                                   ('Quadratus lumborum', 'volume', 22.21, 3))
    assert thigh_contact.THIGH == (('External oblique', 'femur_r:0', (0, 1, 2, 3, 46, 47), 15.19),
                                   ('Internal oblique', 'femur_r:0', (0, 1, 47), 4.98),
                                   ('Rectus abdominis', 'femur_r:0', (0, 1, 2, 46, 47), 8.03))

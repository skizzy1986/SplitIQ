"""Concept2 RowErg geometry, in model axes: the rower faces +x, the flywheel is at +x, +y up, z = 0 the mid-plane.

Every entry says whether its value is published, estimated or inferred, and names its source by a key of
row/references.py; ``note`` says what the dimension is and how it was reached. check() refuses an entry without a
status or with a key the registry does not hold. An entry keyed spike754 is this project's own estimate: no
published figure was found for it. The chain exit has no entry: its height is not published (Gate 1 research on
#753), and whether it is measured or dropped is decided with the dataset's readouts.
"""
from row import references

STATUSES = ('published', 'estimated', 'inferred')

ERG = {
    'seat_top_y': dict(value=0.36, unit='m', status='published', ref='concept2Specs',
                       note='seat height, standard legs (36 cm)'),
    'ischial_tissue': dict(value=0.015, unit='m', status='estimated', ref='spike754',
                           note='soft tissue under the ischial tuberosities, sitting'),
    'footplate_deg': dict(value=41.0, unit='°', status='estimated', ref='soperHume2005',
                          note='footstretcher angle: the "currently used angle" of a Concept II study; the RFP013 '
                               'RANK→RTOE line is reported beside it'),
    'ankle_x': dict(value=0.0, unit='m', status='inferred', ref='spike754', note='origin: the heel-down ankle centre'),
    'ankle_y': dict(value=None, unit='m', status='inferred', ref='engstromData',
                    note='RFP013 RANK height at the finish (testtarget.txt); lab floor taken as the erg floor'),
    'handle_r': dict(value=0.016, unit='m', status='estimated', ref='spike754', note='handle grip radius'),
    'handle_len': dict(value=0.495, unit='m', status='published', ref='concept2Handle',
                       note='handle length, 19.5 in, to the millimetre'),
    'handle_y': dict(value=None, unit='m', status='inferred', ref='engstromData',
                     note='RFP013 median wrist-marker height over the drive, minus a 0.035 m marker-to-axis offset '
                          '(estimated)'),
    'grip_z': dict(value=0.19, unit='m', status='estimated', ref='spike754',
                   note='third metacarpal 0.19 m from the mid-plane'),
    'rail_len': dict(value=1.37, unit='m', status='published', ref='concept2Specs', note='monorail (137 cm)'),
    'flywheel_dx': dict(value=0.55, unit='m', status='estimated', ref='spike754',
                        note='where renders end the chain, ahead of the ankle (render only)'),
}


def erg(ankle_y, handle_y):
    """The table with the two data-derived values filled in."""
    out = {k: dict(v) for k, v in ERG.items()}
    out['ankle_y']['value'] = float(ankle_y)
    out['handle_y']['value'] = float(handle_y)
    return out


def v(table, key):
    return table[key]['value']


def check(table):
    """Refuse an entry that does not say whether it is published, estimated or inferred, or whose reference key
    row/references.py does not hold."""
    for k, e in table.items():
        if e.get('status') not in STATUSES:
            raise ValueError(f'erg entry {k!r}: status {e.get("status")!r} is not one of {", ".join(STATUSES)}')
        if e.get('ref') not in references.REFS:
            raise ValueError(f'erg entry {k!r}: no reference {e.get("ref")!r} in row/references.py')
    return table

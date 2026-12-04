"""The machine the model rows on, a Concept2 RowErg (spec-759 errata row 23), in model axes: the rower faces +x, the
flywheel is at +x, +y up, z = 0 the mid-plane. The solve and the renders read it from here and nowhere else.

Every entry says how its value was reached and names its source by a key of row/references.py; ``note`` says what
the dimension is. The labels: published (Concept2's own figure); third-party model (read from a third-party 3D model
of the RowErg whose overall length is within 2 % of Concept2's published length); modelled (this project's choice
where neither gives a figure; the note says what it stands for); inferred (from the rowing data). check() refuses
an entry without one of these or with a key the registry does not hold. The chain's exit is not published (Gate 1
research on #753); it is read from the third-party model (errata row 40) and kept in CHAIN, beside ERG and not in it:
stroke.npz stores ERG's values in ERG's key order and the arm and motion stages read them back by position, so a new
key there would move the stroke's pin. The build merges both into the manifest's erg table. The exit's other readings,
in CHAIN_BESIDE, are reported beside Gate 1 and never fitted or shipped. Minor differences from a real Concept2 are
accepted (errata row 23).
"""
from row import references

STATUSES = ('published', 'third-party model', 'modelled', 'inferred')

ERG = {
    'seat_top_y': dict(value=0.36, unit='m', status='published', ref='concept2Specs',
                       note='seat height, standard legs (36 cm)'),
    'ischial_tissue': dict(value=0.015, unit='m', status='modelled', ref='spike754',
                           note='soft tissue under the ischial tuberosities, sitting'),
    'footplate_deg': dict(value=41.0, unit='°', status='modelled', ref='soperHume2005',
                          note='footrest angle from horizontal: the "currently used angle" of a Concept II study, kept '
                               'because the measured ankle curves agree with it for a flat sole (the third-party model '
                               'reads 54.1°)'),
    'footrest_spacing': dict(value=0.240, unit='m', status='third-party model', ref='c2Model3d',
                             note='the two footrests, centre to centre across the rail'),
    'footrest_width': dict(value=0.133, unit='m', status='third-party model', ref='c2Model3d',
                           note='each footrest board, across'),
    'footrest_splay': dict(value=0.0, unit='°', status='third-party model', ref='c2Model3d',
                           note='the boards are parallel to the rail'),
    'footrest_len': dict(value=0.32, unit='m', status='modelled', ref='spike754',
                         note='each board along its slope, as the renders draw it (render only)'),
    'ankle_x': dict(value=0.0, unit='m', status='inferred', ref='spike754', note='origin: the heel-down ankle centre'),
    'ankle_y': dict(value=None, unit='m', status='inferred', ref='engstromData',
                    note='RFP013 RANK height at the finish (testtarget.txt); lab floor taken as the erg floor'),
    'handle_r': dict(value=0.016, unit='m', status='modelled', ref='spike754', note='handle grip radius'),
    'handle_len': dict(value=0.495, unit='m', status='published', ref='concept2Handle',
                       note='handle length, 19.5 in, to the millimetre, end to end'),
    'handle_bend': dict(value=10.0, unit='°', status='published', ref='concept2Handle',
                        note='the ergonomic bend; where and which way are modelled: each half straight from the centre '
                             'and turned this much, its end toward the rower'),
    'handle_y': dict(value=None, unit='m', status='inferred', ref='engstromData',
                     note='RFP013 median wrist-marker height over the drive, minus a 0.035 m marker-to-axis offset '
                          '(estimated)'),
    'grip_tissue': dict(value=0.010, unit='m', status='modelled', ref='errata759',
                        note='soft tissue beyond the fifth metacarpal\'s ulnar edge: the hand\'s bone edge sits this far '
                             'inside the handle\'s end, the whole hand on the grip'),
    'rail_len': dict(value=1.37, unit='m', status='published', ref='concept2Specs', note='monorail (137 cm)'),
    'flywheel_dx': dict(value=0.55, unit='m', status='modelled', ref='spike754',
                        note='where renders end the chain, ahead of the ankle (render only)'),
}

# The chain's exit (errata row 40): the model draws its chain at rest, handle on its holder, but no exit, sprocket or
# flywheel; its frontmost link stands in for the exit. Fore and aft, the model's footrest boards' box centre is put on
# the stroke's footplate centre, the boards' mid-length about the foot on the sole's plane as row/model/renders.py
# places them (0.100224 m ahead of the heel-down ankle centre; tests/row/test_row_erg.py recomputes it).
CHAIN = {
    'chain_exit_x': dict(value=0.8958, unit='m', status='third-party model', ref='c2Model3d',
                         note='where the chain leaves toward the flywheel, from the heel-down ankle centre along the '
                              'rail: the model\'s drawn chain end, its frontmost link, 0.7956 m ahead of the model\'s '
                              'footrest boards, whose centre is put on the stroke\'s footplate centre; the model draws '
                              'no exit or sprocket'),
    'chain_exit_y': dict(value=0.7101, unit='m', status='third-party model', ref='c2Model3d',
                         note='height of the chain\'s exit above the floor: the model\'s drawn chain end, its '
                              'frontmost link\'s centre; the model draws no exit or sprocket, and this is taken as the '
                              'top of the sprocket the loaded chain runs level from'),
}

# The chain exit's other readings (errata rows 40 and 42), reported beside Gate 1's handle row against the handle's
# height and never fitted: Gate 1 reads CHAIN's. Heights above the floor in CHAIN's axes and scale, as part C's
# scripts read them from the model (dae_chain.py, dae_section.py; build-report-6c.md); a pair is a range. The forum's
# axle (c2forum2017: 29.2 cm above the monorail's top, Models B and C) is set on rail_top_y.
CHAIN_BESIDE = {
    'cover_centre_y': dict(value=(0.6870, 0.6949), unit='m', status='third-party model', ref='c2Model3d',
                           note='the side cover\'s centre taken as the axle (its box centre, then a circle fitted to '
                                'its rim), plus the chain line\'s distance above it: the top of a sprocket that size, '
                                'where a level chain leaves'),
    'housing_entry_y': dict(value=(0.6545, 0.6636), unit='m', status='third-party model', ref='c2Model3d',
                            note='where the resting chain\'s line crosses the housing\'s faces in the chain\'s plane; '
                                 'the model draws no opening there'),
    'rail_top_y': dict(value=0.2948, unit='m', status='third-party model', ref='c2Model3d',
                       note='the monorail\'s top face, cut by its middle plane'),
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

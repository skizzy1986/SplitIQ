"""The catch grip (#956), recorded.

The closed grip's rule (armrow.grip_solve) does not fix one grip. It leaves the thumb's two joints, the thumb base's
palmar turn and the end joints of the ring and little fingers free inside a flat cost: four solves of it from
different starts ended with objectives between 0.48896 and 0.48911, up to 13 degrees apart in those joints and
within 2.2 degrees in every other. So the build does not solve the grip. This is one solution of that rule: the
catch grip of the stroke that was reviewed in pictures and approved for #956, whose listed angles it matches within
0.06 degrees. Every sample's grip is held against it (tests/row/test_row_catchgrip.py holds it to those angles and,
in the slow path, solves the rule once more and compares). A real grip is fixed by force; this one by a recorded
pose (docs/SIMPLIFICATIONS.md).

It was solved, and is read back (armrow.catch_grip), on the handle level at the erg's own height: there it stands,
every level and limit met, and the rule's solve started from it ends on it.
"""
# rad, in the arm's own unknowns (armrow's module docstring), then the handle's place (m): the pose of the grip's own
# solve at the catch. The fingers' and thumb's 14 hinges and the thumb base's two turns are the grip. The seven arm
# angles and the handle's place are where that solve had the arm: the hand's turn round the handle there is the
# slip's zero, and the handle's axis as that hand holds it is what the finish's start is built on
# (armrow.finish_start).
POSE = (
    # the shoulder's rotation vector
    -2.3335361652977427, 1.0778489127380766, -1.222850557598677,
    # the elbow, the forearm's turn, the wrist's bend and tilt
    -2.3527630866890457, 0.3742177109949763, 0.10086827058338012, -0.009113386133492992,
    # the index finger: knuckle, middle, end
    0.20141232567289938, -0.23645060462278308, -0.07318772200351661,
    # the middle finger
    0.04883500119040338, 0.11006877254390256, -0.7182705765287176,
    # the ring finger
    0.11216734103718502, -0.022766109664151688, -0.28244743292448193,
    # the little finger
    0.15152576030515014, 0.06104632459766373, -0.32911974610636885,
    # the thumb: knuckle, end
    -0.4808446340575083, 0.06696656505706518,
    # the thumb base's two turns: palmar, radial
    0.46390319729102714, -0.7865856913382939,
    # the handle's place
    0.5799082181587165,
)

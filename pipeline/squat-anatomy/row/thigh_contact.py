"""The thigh in the front of the trunk at the catch (#906): where the judge finds a part of the femur more than 3.0 mm
inside a muscle of the upper body, as (muscle, bone part, samples, worst mm).

The femur sits in the front trunk muscles at the catch because the pose puts the thigh there (#932, which owns
these rows), and no rig of a trunk or chest muscle moves the thigh, so how deep it sits does not measure the rig.
These rows are records, not limits: at a row's samples its part is left out of that muscle's 3.0 mm test, and every
other bone part, and that part at every other sample, is held to it. A row names only a part of the femur, and
exactly the samples at which the judge finds that part more than 3.0 mm inside the muscle (at 2 dp, as it
compares), measured with the weights upper.npz holds; its worst is the deepest of the part there. The stage upper
refuses a row that is not so, and a femur part more than 3.0 mm inside a muscle that no row names. Before #906 these
contacts were pinned as depth misses in row/upper_misses.py, at each muscle's worst over every bone.

#956: a muscle the row's data leaves out (row/withheld.py) is not judged, so it has no row: the two rows of pectoralis
major's sternocostal and abdominal parts have gone with them. The three that stay are as they were.
"""

THIGH = (
    ('External oblique', 'femur_r:0', (0, 1, 2, 3, 46, 47), 15.19),
    ('Internal oblique', 'femur_r:0', (0, 1, 47), 4.98),
    ('Rectus abdominis', 'femur_r:0', (0, 1, 2, 46, 47), 8.03),
)

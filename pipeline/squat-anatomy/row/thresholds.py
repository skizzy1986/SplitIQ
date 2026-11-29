"""The row's thresholds (#759): the one copy the path generator, its gate and the judges read.

row/spike/thresholds.py keeps the numbers of the #754 spike as its report quotes them; nothing here edits it.
"""
from row.spike import thresholds as spike

# The gate: the six limits of #754's Q2, unchanged (Gate 3 of slice 1). Points and vertices in mm, length in %.
GATE = dict(point_rms=spike.T_PT_RMS, point_max=spike.T_PT_MAX, vertex_p99=spike.T_V_P99, vertex_max=spike.T_V_MAX,
            length=spike.T_LEN, sig=spike.T_SIG)

# Placing a wrap cylinder (Gate 2 of #759, D2): its window is scanned this far either side; it is put this far
# inside a single closed edge; and a window closed on both sides must be at least this wide. Measured on the
# squat, the narrowest window is 1.03 mm.
PLACE_SCAN_MM, PLACE_EDGE_MM, PLACE_MIN_WINDOW_MM = 3.0, 0.5, 0.2

# A path that moves this far against its neighbouring steps has switched: the squat's switches are 23 mm and up,
# ordinary motion stays under 10.
JUMP_MM = 15.0

"""Where the row's own files live (#759), from squat.paths.Paths: SQUAT_ROOT moves the data folder, and nothing
reads the current directory."""


def caches(paths):
    """The committed stage outputs: pipeline/row/."""
    return paths.data / 'row'


def out(paths):
    """Reports, and a candidate that failed its gate: out/row/, which is git-ignored."""
    return paths.project / 'out' / 'row'

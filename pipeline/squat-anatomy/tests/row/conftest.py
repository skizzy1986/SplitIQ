"""Fixtures for the row's tests. A missing data set skips unless its own strict variable is set (not CI=true: CI
does not fetch the rowing data, the skin or the model file, so keying on it would fail the job)."""
import os

import pytest

from row.fetch import RowDataError, require_model, require_rowing, require_skin


def _need(env, fn, paths):
    def check():
        try:
            return fn(paths)
        except RowDataError as e:
            if os.environ.get(env) == '1':
                pytest.fail(str(e))
            pytest.skip(str(e))
    return check


@pytest.fixture(scope='session')
def need_rowing(paths):
    return _need('ROW_STRICT_DATA', require_rowing, paths)


@pytest.fixture(scope='session')
def need_skin(paths):
    return _need('ROW_STRICT_SKIN', require_skin, paths)


@pytest.fixture(scope='session')
def need_model(paths):
    return _need('ROW_STRICT_MODEL', require_model, paths)


@pytest.fixture(scope='session')
def shipped(paths):
    """The shipped squat, loaded once: what is derived from it is cached on this one object."""
    from row.model.squatdata import load_shipped
    return load_shipped(paths)

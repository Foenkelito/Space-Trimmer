#!/usr/bin/env python3
"""Regression model for a partial 74/26 batch transition."""
batch=[f'libfile_fixture_{i:03d}' for i in range(1,101)]
absent=batch[:74]
present_selected=batch[74:90]
present_unselected=batch[90:]
residual=present_selected+present_unselected
assert (len(absent),len(present_selected),len(present_unselected),len(residual))==(74,16,10,26)
assert set(absent).isdisjoint(residual)
assert set(absent)|set(residual)==set(batch)
print('PASS: partial deletion is reconciled as an exact 26-identity residual')

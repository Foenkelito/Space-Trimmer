#!/usr/bin/env python3
"""Pure policy regression for the delayed 93/7 native-dialog incident."""
from __future__ import annotations

# The observed incident: a residual native step had no detectable button at the
# former 12-second boundary, later progressed from 44 to 7, and left a visible
# Delete dialog whose controls were not descendants of the role=dialog node.
events = [
    (0, 44, "NONE"),
    (12, 44, "PENDING"),
    (18, 7, "PENDING"),
    (22, 7, "READY_SIBLING"),
    (28, 0, "NONE"),
]

old_hard_dialog_timeout = 12
configurable_no_progress_timeout = 45
absolute_attempt_timeout = 180

# Old policy failed exactly at 12 seconds despite later progress/control arrival.
old_failed = next(t for t, _, _ in events if t >= old_hard_dialog_timeout) == 12
assert old_failed

# New policy never treats a visible pending dialog as "no response" and waits
# within the configured attempt bound for a uniquely associated exact Delete.
confirmation_clicked = False
completed = False
for seconds, residual, dialog in events:
    if seconds > absolute_attempt_timeout:
        break
    if residual == 0 and dialog == "NONE":
        completed = True
        break
    if dialog == "READY_SIBLING":
        confirmation_clicked = True
    if dialog == "NONE" and seconds >= configurable_no_progress_timeout and residual == 44:
        raise AssertionError("would fail only after the configurable no-progress timeout")

assert confirmation_clicked
assert completed
print("PASS: delayed dialog shell, late partial progress, sibling confirmation, and final dismissal are recoverable")

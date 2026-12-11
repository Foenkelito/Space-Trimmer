#!/usr/bin/env python3
"""Pure configurable keep/batch/cap boundary model."""


def plan(total: int, keep: int, batch: int, cap: int = 0):
    ids = [f"libfile_fixture_{i:04d}" for i in range(1, total + 1)]
    protected = ids[:keep]
    older = ids[keep:]
    batches = [older[i:i + batch] for i in range(0, len(older), batch)]
    return protected, batches if cap == 0 else batches[:cap]

protected, batches = plan(365, 50, 100)
assert len(protected) == 50
assert [len(batch) for batch in batches] == [100, 100, 100, 15]
assert set(protected).isdisjoint({item for batch in batches for item in batch})

protected, batches = plan(111, 20, 25)
assert len(protected) == 20
assert [len(batch) for batch in batches] == [25, 25, 25, 16]

_, batches = plan(365, 50, 100, cap=2)
assert [len(batch) for batch in batches] == [100, 100]

protected, batches = plan(40, 50, 10)
assert len(protected) == 40 and batches == []
print("PASS: configurable protected count, batch size, final partial batch, and run cap")

#!/usr/bin/env python3
"""Check capacity before requesting concurrent Estio checkouts."""
import argparse
import shutil
from pathlib import Path

ADVISORY = 20_000_000_000 + 12 * 1024**3
CHECKOUT = 300 * 1024**2  # Round up the measured 255 MiB legacy checkout.


def capacity(free, reserve, per_task):
    return max(0, free - max(ADVISORY, reserve)) // max(CHECKOUT, per_task)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("count", type=int, help="total planned new checkouts including pending requests")
    parser.add_argument("--reserve", type=int, default=ADVISORY, help="required headroom in bytes")
    parser.add_argument("--per-task", type=int, default=CHECKOUT, help="bytes per checkout including scratch output")
    parser.add_argument("--volume", type=Path, default=Path.home()/".t3/worktrees/Estio")
    args = parser.parse_args()
    if min(args.count, args.reserve, args.per_task) < 1:
        parser.error("all counts and byte budgets must be positive")
    free = shutil.disk_usage(args.volume).free
    limit = capacity(free, args.reserve, args.per_task)
    print(f"{free} bytes free. Capacity for {limit} new checkouts. Requested {args.count}.")
    if args.count > limit:
        parser.exit(1, "Defer new worktrees. Review documentation/mac-disk-pressure.md.\n")


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""Merge `retrieve.mjs` shard files (contiguous --start/--limit slices) into one.

Usage:
    python merge_parts.py part0.json part1.json ... --out merged.json
"""

import argparse
import json


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("parts", nargs="+")
    args = ap.parse_args()

    merged = None
    instances = []
    for p in args.parts:
        d = json.load(open(p))
        if merged is None:
            merged = {"meta": d["meta"], "instances": []}
        instances.extend(d["instances"])

    merged["instances"] = instances
    merged["meta"]["shards"] = args.parts

    with open(args.out, "w") as f:
        json.dump(merged, f)
    print(f"wrote {args.out} ({len(instances)} instances)")


if __name__ == "__main__":
    main()

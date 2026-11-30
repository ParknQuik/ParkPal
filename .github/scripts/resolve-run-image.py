#!/usr/bin/env python3
"""Resolve a published immutable image to Cloud Run's linux/amd64 manifest."""
import json
import re
import sys


def resolve(image, manifest):
    if not re.fullmatch(r"[^\s@]+@sha256:[0-9a-f]{64}", image):
        raise ValueError("Expected an immutable image digest")
    media_type = manifest.get("mediaType")
    if media_type in (
        "application/vnd.oci.image.manifest.v1+json",
        "application/vnd.docker.distribution.manifest.v2+json",
    ):
        return image
    if media_type not in (
        "application/vnd.oci.image.index.v1+json",
        "application/vnd.docker.distribution.manifest.list.v2+json",
    ):
        raise ValueError("Unsupported image manifest type")
    candidates = [item for item in manifest.get("manifests", [])
                  if item.get("platform", {}).get("os") == "linux"
                  and item.get("platform", {}).get("architecture") == "amd64"]
    if len(candidates) != 1:
        raise ValueError("Expected exactly one linux/amd64 manifest")
    digest = candidates[0].get("digest", "")
    if not re.fullmatch(r"sha256:[0-9a-f]{64}", digest):
        raise ValueError("Invalid linux/amd64 manifest digest")
    return image.split("@", 1)[0] + "@" + digest


if __name__ == "__main__":
    try:
        print(resolve(sys.argv[1], json.load(sys.stdin)))
    except (ValueError, KeyError, IndexError, TypeError) as error:
        sys.exit(str(error))

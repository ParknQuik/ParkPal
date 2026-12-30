#!/usr/bin/env python3
"""Stage an isolated development web/backend pair without moving traffic."""
import argparse
import json
import os
import re
import subprocess
import sys
import urllib.request
from pathlib import Path

PROJECT = "parkpal-474417"
REGION = "asia-southeast1"
SQL = f"{PROJECT}:{REGION}:parkpal-demo-db"
BACKEND = "parkpal-backend-dev"
WEB = "parkpal-web-dev"
REDIS_SECRET = "parkpal-dev-upstash-redis-url"
OLD_TAG = "candidate-9b4658afd1d3"


def run(*args):
    return subprocess.check_output(args, text=True).strip()


def cloud(kind, name):
    return json.loads(run("gcloud", "run", kind, "describe", name,
                          "--project", PROJECT, "--region", REGION, "--format=json"))


def entries(service):
    return service["status"]["traffic"]


def tagged(service, tag):
    found = [item for item in entries(service) if item.get("tag") == tag]
    if len(found) != 1 or not found[0].get("revisionName") or not found[0].get("url"):
        raise ValueError(f"Expected one URL and revision for {tag}")
    return found[0]


def stable(service):
    found = [item for item in entries(service) if item.get("percent") == 100]
    if len(found) != 1:
        raise ValueError("Expected exactly one stable revision at 100%")
    return found[0]["revisionName"]


def tag_url(service, tag):
    from urllib.parse import urlsplit
    # Cloud Run can expose a new-style service run.app URL while revision tags
    # still use the older a.run.app hostname. Use the existing tag metadata.
    url = urlsplit(tagged(service, OLD_TAG)["url"])
    prefix = OLD_TAG + "---"
    if url.scheme != "https" or not url.hostname or not url.hostname.startswith(prefix) or url.path or url.query:
        raise ValueError("Invalid Cloud Run tag URL")
    return f"https://{tag}---{url.hostname[len(prefix):]}"


def assert_cap(service):
    annotations = service["metadata"]["annotations"]
    if annotations.get("run.googleapis.com/maxScale") != "2" or annotations.get("run.googleapis.com/minScale", "0") != "0":
        raise ValueError("Expected service max 2 and min 0")
    for item in entries(service):
        if item.get("tag"):
            revision = cloud("revisions", item["revisionName"])
            if revision["metadata"]["annotations"].get("autoscaling.knative.dev/maxScale") != "1":
                raise ValueError(f"Tagged revision {item['revisionName']} exceeds one instance")


def assert_unchanged(before, after, new_tag):
    if stable(before) != stable(after):
        raise ValueError("Stable traffic changed")
    prior = {i["tag"]: i for i in entries(before) if i.get("tag")}
    current = {i["tag"]: i for i in entries(after) if i.get("tag") and i["tag"] != new_tag}
    if prior != current:
        raise ValueError("Existing candidate tags changed")
    item = tagged(after, new_tag)
    if item.get("percent", 0) != 0 or item["url"] != tag_url(after, new_tag):
        raise ValueError("Connection tag URL or zero traffic differs from service metadata")
    return item


def env(revision, name):
    matches = [item for item in revision["spec"]["containers"][0].get("env", []) if item["name"] == name]
    if len(matches) != 1:
        raise ValueError(f"Missing or duplicate {name}")
    return matches[0]


def assert_backend(revision, image, secret_version, origins):
    annotations = revision["metadata"]["annotations"]
    if revision["spec"]["containers"][0]["image"] != image or not re.search(r"@sha256:[0-9a-f]{64}$", image):
        raise ValueError("Backend image digest differs")
    if annotations.get("run.googleapis.com/cloudsql-instances") != SQL:
        raise ValueError("Backend SQL attachment differs")
    if annotations.get("autoscaling.knative.dev/maxScale") != "1":
        raise ValueError("Backend revision must allow one instance")
    if env(revision, "REDIS_URL").get("valueFrom", {}).get("secretKeyRef") != {"name": REDIS_SECRET, "key": secret_version}:
        raise ValueError("Numbered Redis binding differs")
    env(revision, "DATABASE_URL")
    if env(revision, "CORS_ALLOWED_ORIGINS").get("value") != origins:
        raise ValueError("Exact CORS allowance differs")


def check_health(url):
    for path in ("/health/ready", "/health"):
        with urllib.request.urlopen(url + path, timeout=10) as response:
            if response.status != 200:
                raise ValueError(f"Backend {path} returned {response.status}")
            if path == "/health" and json.load(response)["checks"]["redis"]["status"] != "up":
                raise ValueError("Backend Redis is not up")


def stage(args):
    tag = "connection-" + args.sha[:12]
    backend, web = cloud("services", BACKEND), cloud("services", WEB)
    for service in (backend, web):
        assert_cap(service)
        stable(service)
        if any(i.get("tag") == tag for i in entries(service)):
            raise ValueError("Connection tag already exists; refusing to replace it")
    old = tagged(backend, OLD_TAG)
    candidate = cloud("revisions", old["revisionName"])
    image = candidate["spec"]["containers"][0]["image"]
    secret_version = env(candidate, "REDIS_URL")["valueFrom"]["secretKeyRef"]["key"]
    if not re.fullmatch(r"[1-9][0-9]*", secret_version):
        raise ValueError("Candidate Redis version must be numbered")
    existing = env(candidate, "CORS_ALLOWED_ORIGINS")["value"]
    origins = existing.split(",")
    if not origins or any(not origin.startswith("https://") or origin.strip() != origin for origin in origins):
        raise ValueError("Candidate CORS origins must be explicit HTTPS URLs")
    assert_backend(candidate, image, secret_version, existing)
    web_url = tag_url(web, tag)
    if web_url in origins:
        raise ValueError("Connection origin already allowed")
    combined = ",".join(origins + [web_url])
    Path(args.state + ".started").write_text(tag)
    run("gcloud", "run", "deploy", BACKEND, "--image", image, "--no-traffic", "--tag", tag,
        "--update-env-vars", f"^@^CORS_ALLOWED_ORIGINS={combined}",
        "--update-secrets", f"REDIS_URL={REDIS_SECRET}:{secret_version}",
        "--min", "0", "--max", "2", "--min-instances", "0", "--max-instances", "1",
        "--project", PROJECT, "--region", REGION, "--quiet")
    updated = cloud("services", BACKEND)
    assert_cap(updated)
    item = assert_unchanged(backend, updated, tag)
    assert_backend(cloud("revisions", item["revisionName"]), image, secret_version, combined)
    check_health(item["url"])
    state = {"tag": tag, "backend_url": item["url"], "web_url": web_url,
             "backend_revision": item["revisionName"], "backend_image": image,
             "secret_version": secret_version, "origins": combined,
             "backend_before": backend, "web_before": web}
    Path(args.state).write_text(json.dumps(state))
    with open(os.environ["GITHUB_OUTPUT"], "a") as output:
        print(f"backend_url={item['url']}", file=output)
        print(f"web_url={web_url}", file=output)


def deploy_web(args):
    state = json.loads(Path(args.state).read_text())
    tag = state["tag"]
    if not re.search(r"@sha256:[0-9a-f]{64}$", args.image):
        raise ValueError("Web image must use an immutable digest")
    run("gcloud", "run", "deploy", WEB, "--image", args.image, "--no-traffic", "--tag", tag,
        "--min", "0", "--max", "2", "--min-instances", "0", "--max-instances", "1",
        "--project", PROJECT, "--region", REGION, "--quiet")
    state["web_image"] = args.image
    Path(args.state).write_text(json.dumps(state))


def finish(args):
    state = json.loads(Path(args.state).read_text())
    tag = state["tag"]
    backend, web = cloud("services", BACKEND), cloud("services", WEB)
    assert_cap(backend)
    assert_cap(web)
    backend_item = assert_unchanged(state["backend_before"], backend, tag)
    web_item = assert_unchanged(state["web_before"], web, tag)
    if backend_item["revisionName"] != state["backend_revision"] or backend_item["url"] != state["backend_url"]:
        raise ValueError("Backend connection revision changed")
    assert_backend(cloud("revisions", backend_item["revisionName"]), state["backend_image"],
                   state["secret_version"], state["origins"])
    web_revision = cloud("revisions", web_item["revisionName"])
    if web_revision["spec"]["containers"][0]["image"] != state["web_image"]:
        raise ValueError("Web image digest differs")
    if web_revision["metadata"]["annotations"].get("autoscaling.knative.dev/maxScale") != "1":
        raise ValueError("Web revision must allow one instance")
    if web_item["url"] != state["web_url"]:
        raise ValueError("Web URL differs")
    check_health(backend_item["url"])
    request = urllib.request.Request(backend_item["url"] + "/api/v1/marketplace/search",
                                     method="OPTIONS", headers={
                                         "Origin": web_item["url"],
                                         "Access-Control-Request-Method": "GET",
                                         "Access-Control-Request-Headers": "authorization"})
    with urllib.request.urlopen(request, timeout=10) as response:
        if response.status not in (200, 204) or response.headers.get("Access-Control-Allow-Origin") != web_item["url"]:
            raise ValueError("Map search CORS preflight did not allow the exact web origin")
    with urllib.request.urlopen(web_item["url"] + "/", timeout=10) as response:
        if response.status != 200:
            raise ValueError("Web connection URL is unhealthy")
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as summary:
        print(f"Connection test staged at 0%: web {web_item['url']} ({web_item['revisionName']}), "
              f"backend {backend_item['url']} ({backend_item['revisionName']}). No promotion was requested.", file=summary)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("phase", choices=["stage", "deploy-web", "finish"])
    parser.add_argument("--state", required=True)
    parser.add_argument("--sha")
    parser.add_argument("--image")
    args = parser.parse_args()
    if args.phase == "stage" and not re.fullmatch(r"[0-9a-f]{40}", args.sha or ""):
        parser.error("stage requires a full source SHA")
    if args.phase == "deploy-web" and not args.image:
        parser.error("deploy-web requires a web image digest")
    try:
        {"stage": stage, "deploy-web": deploy_web, "finish": finish}[args.phase](args)
    except (ValueError, KeyError, subprocess.CalledProcessError) as error:
        sys.exit(f"Connection test failed; inspect staged tags before retrying: {error}")


if __name__ == "__main__":
    main()

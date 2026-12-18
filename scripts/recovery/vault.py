"""B.O.S. private file backup. No production write or delete operations."""
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import uuid

BUCKETS = sorted("blueprint-media blueprints bos-measurements bos-reality-captures project-photos project-receipts record-attachments subcontractor-compliance".split())


def require(condition):
    if not condition:
        raise ValueError("recovery invariant failed")


def run(*args):
    proc = subprocess.run(["rclone", "--config", "/dev/null", "--retries", "2", "--timeout", "60s", *args],
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, check=True)
    return proc.stdout


def configure(source):
    env = os.environ
    endpoint = env["B2_ENDPOINT"]
    require(re.fullmatch(r"https://s3\.[a-z0-9-]+\.backblazeb2\.com", endpoint))
    bucket = env["B2_BUCKET"]
    require(re.fullmatch(r"[a-zA-Z0-9-]{6,63}", bucket))
    def remote(name, **options):
        for key, val in options.items():
            require(bool(val))
            env["RCLONE_CONFIG_" + name + "_" + key.upper()] = val
    remote("BOSDEST", type="s3", provider="Other", endpoint=endpoint,
           region=endpoint.split(".")[1], no_check_bucket="true",
           access_key_id=env["B2_KEY_ID"], secret_access_key=env["B2_APP_KEY"])
    remote("BOSVAULT", type="crypt", remote="bosdest:" + bucket + "/bos-v1",
           password=env["VAULT_PASSWORD"], password2=env["VAULT_SALT"])
    if source:
        region = env["SOURCE_REGION"]
        require(re.fullmatch(r"[a-z0-9-]+", region))
        remote("BOSSOURCE", type="s3", provider="Other", region=region,
               endpoint="https://rhhctwyaomvsplevfbnx.storage.supabase.co/storage/v1/s3",
               force_path_style="true", no_check_bucket="true",
               access_key_id=env["SOURCE_KEY_ID"], secret_access_key=env["SOURCE_SECRET"])


def safe(name):
    require(isinstance(name, str) and name and not name.startswith("/") and "\\" not in name)
    require(all(part not in ("", ".", "..") for part in name.split("/")))
    require(all(ord(ch) >= 32 for ch in name))
    return name


def digest(file):
    with file.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def inventory(root):
    buckets = sorted(x["Name"] for x in json.loads(run("lsjson", root, "--dirs-only")))
    require(buckets == BUCKETS)
    result = {}
    for bucket in buckets:
        for item in json.loads(run("lsjson", root + bucket, "--recursive", "--files-only", "--hash")):
            path = bucket + "/" + safe(item["Path"])
            require(path not in result and item["Size"] >= 0)
            result[path] = (item["Size"], item["ModTime"], item.get("Hashes"))
    require(result)
    return result


def restore(vault, key, target):
    require(re.fullmatch(r"\d{6}/snapshots/\d{8}T\d{6}Z-[0-9a-f]{32}\.json", key))
    require(not target.exists() and not target.is_symlink())
    manifest = json.loads(run("cat", vault + key))
    require(manifest["key"] == key and manifest["buckets"] == BUCKETS and manifest["version"] == 1)
    objects = manifest["objects"]
    require(objects and len(objects) == manifest["count"])
    target.mkdir(mode=0o700)
    for bucket in BUCKETS:
        (target / bucket).mkdir()
    month = vault + key.split("/")[0]
    with tempfile.TemporaryDirectory() as staging:
        cache = Path(staging)
        download(month, objects, cache)
        import shutil
        for path, row in objects.items():
            require(safe(path).split("/")[0] in BUCKETS and "/" in path)
            dest = target / path
            dest.parent.mkdir(parents=True, exist_ok=True)
            with (cache / row["sha256"]).open("rb") as src, dest.open("xb") as out:
                shutil.copyfileobj(src, out)
            require(dest.stat().st_size == row["bytes"] and digest(dest) == row["sha256"])
    return manifest


def download(month, objects, cache):
    hashes = sorted({row["sha256"] for row in objects.values()})
    require(all(re.fullmatch("[a-f0-9]{64}", h) for h in hashes))
    with tempfile.TemporaryDirectory() as temp:
        names = Path(temp) / "names"
        names.write_text("\n".join(hashes) + "\n")
        run("copy", month + "/objects", str(cache), "--files-from-raw", str(names))
    for row in objects.values():
        file = cache / row["sha256"]
        require(file.stat().st_size == row["bytes"] and digest(file) == row["sha256"])


def backup(source, vault, minimum):
    now = dt.datetime.now(dt.timezone.utc)
    key = now.strftime("%Y%m/snapshots/%Y%m%dT%H%M%SZ-") + uuid.uuid4().hex + ".json"
    month = vault + key.split("/")[0]
    before = inventory(source)
    require(len(before) >= minimum)
    with tempfile.TemporaryDirectory() as temp:
        root = Path(temp)
        raw, blobs = root / "raw", root / "blobs"
        blobs.mkdir()
        for bucket in BUCKETS:
            if any(p.startswith(bucket + "/") for p in before):
                run("copy", source + bucket, str(raw / bucket), "--no-traverse")
        require(before == inventory(source))
        objects = {}
        for file in raw.rglob("*"):
            if file.is_file():
                path = file.relative_to(raw).as_posix()
                size = file.stat().st_size
                require(size == before[path][0])
                sha = digest(file)
                objects[path] = {"bytes": size, "sha256": sha}
                file.replace(blobs / sha)
        require(objects.keys() == before.keys())
        run("copy", str(blobs), month + "/objects", "--ignore-existing", "--immutable")
        download(month, objects, root / "proof")
        manifest = dict(version=1, key=key, buckets=BUCKETS, count=len(objects),
                        bytes=sum(o["bytes"] for o in objects.values()), objects=objects)
        path = root / "snapshot.json"
        path.write_text(json.dumps(manifest, sort_keys=True))
        run("copyto", str(path), vault + key, "--immutable")
        require(json.loads(run("cat", vault + key)) == manifest)
        return manifest


if __name__ == "__main__":
    os.umask(0o077)
    try:
        mode = sys.argv[1]
        require(mode in ("backup", "restore", "drill"))
        configure(mode == "backup")
        vault = "bosvault:"
        if mode == "backup":
            result = backup("bossource:", vault, 59)
        elif mode == "restore":
            result = restore(vault, sys.argv[2], Path(sys.argv[3]))
        else:
            keys = sorted(x["Path"] for x in json.loads(run("lsjson", vault, "--recursive", "--files-only"))
                          if "/snapshots/" in x["Path"])
            with tempfile.TemporaryDirectory() as temp:
                result = restore(vault, keys[-1], Path(temp) / "restore")
            stamp = dt.datetime.strptime(result["key"].split("/")[2][:16], "%Y%m%dT%H%M%SZ").replace(tzinfo=dt.timezone.utc)
            require(dt.timedelta(0) <= dt.datetime.now(dt.timezone.utc) - stamp < dt.timedelta(hours=3))
        print(json.dumps({k: result[k] for k in ("key", "count", "bytes")}))
    except Exception as exc:
        sys.exit("Recovery verification failed: " + type(exc).__name__ + ". Treat any partial output as unverified.")

import os
from pathlib import Path
import secrets
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import vault


class Recovery(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.source = self.root / "source"
        self.store = self.root / "encrypted"
        for bucket in vault.BUCKETS:
            (self.source / bucket).mkdir(parents=True)
        env = dict(RCLONE_CONFIG_QA_TYPE="crypt", RCLONE_CONFIG_QA_REMOTE=str(self.store),
                   RCLONE_CONFIG_QA_PASSWORD=vault.run("obscure", "--", "-" + secrets.token_urlsafe(32)).decode().strip())
        ctx = patch.dict(os.environ, env)
        ctx.start()
        self.addCleanup(ctx.stop)
        self.file = self.source / "blueprints" / "private plan.pdf"
        self.file.write_bytes(b"private body")
        self.other = self.source / "project-photos" / "photo.png"
        self.other.write_bytes(b"private body")

    def snapshot(self):
        return vault.backup(str(self.source) + "/", "qa:", 2)

    def test_restore_history(self):
        first = self.snapshot()
        self.assertEqual(first["count"], 2)
        self.file.write_bytes(b"new contents")
        second = self.snapshot()
        self.other.unlink()
        with self.assertRaises(ValueError):
            self.snapshot()
        for i, item in enumerate([first, second]):
            target = self.root / str(i)
            vault.restore("qa:", item["key"], target)
            self.assertEqual((target / "blueprints/private plan.pdf").read_bytes(), [b"private body", b"new contents"][i])
            self.assertEqual((target / "project-photos/photo.png").read_bytes(), b"private body")
            with self.assertRaises(ValueError):
                vault.restore("qa:", item["key"], target)
        for path in self.store.rglob("*"):
            self.assertNotIn("private", path.name)
            if path.is_file():
                self.assertNotIn(b"private body", path.read_bytes())

    def test_corruption(self):
        first = self.snapshot()
        for file in self.store.rglob("*"):
            if file.is_file() and file.stat().st_size < 150:
                file.write_bytes(b"corrupt")
        with self.assertRaises((ValueError, OSError, subprocess.CalledProcessError)):
            vault.restore("qa:", first["key"], self.root / "bad")

    def test_path_and_bucket_change(self):
        for name in ("../x", "/absolute", "a/../b", "a//b", "a\\b", "a\nb"):
            with self.assertRaises(ValueError):
                vault.safe(name)
        (self.source / "new-bucket").mkdir()
        with self.assertRaises(ValueError):
            self.snapshot()


if __name__ == "__main__":
    unittest.main()

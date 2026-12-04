#!/usr/bin/env python3
"""Regenerate data/ and images/ from a fresh Main.dc.html (the Lepenica prototype).

Usage:
    python3 tools/export.py PATH/TO/Main.dc.html [--blobs DIR]

What it does:
  * Reads the data blocks embedded in the prototype's script (news, history,
    villages, photo of the day, Kragujevac photos, and the static lookups) and
    writes each one to data/*.json.
  * Rewrites every "/_blob/<id>" reference to "images/<id>.<ext>".
  * Makes sure every referenced image exists in images/. Images already there
    are kept. Missing ones are copied from --blobs DIR (files named <id>.<ext>,
    for example as saved by the artifact tools' read_asset). If any image is
    still missing, the script lists the ids and exits with status 2 without
    touching data/, so the site never points at an image it does not have.

Only the Python standard library is used.
"""

import argparse
import json
import os
import re
import shutil
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(ROOT, "data")
IMG_DIR = os.path.join(ROOT, "images")
BLOB_RE = re.compile(r"/_blob/([0-9a-f]{16,64})")
IMG_EXTS = (".jpg", ".jpeg", ".png", ".webp", ".gif", ".svg", ".avif")
COMMONS = "https://commons.wikimedia.org/wiki/File:"


# --------------------------------------------------------------------------
# A small parser for the JavaScript literals used in Main.dc.html:
# objects, arrays, strings, numbers, true/false/null/undefined, comments,
# trailing commas, plus the two calls the photo list uses: P(...) and
# Object.assign(...). Anything else raises a ParseError with a location.
# --------------------------------------------------------------------------

class ParseError(Exception):
    pass


class JSParser:
    def __init__(self, text, pos, calls=None):
        self.s = text
        self.i = pos
        self.calls = calls or {}

    def err(self, msg):
        line = self.s.count("\n", 0, self.i) + 1
        raise ParseError("%s at line %d: %r" % (msg, line, self.s[self.i:self.i + 60]))

    def ws(self):
        s = self.s
        while self.i < len(s):
            c = s[self.i]
            if c in " \t\r\n":
                self.i += 1
            elif s.startswith("//", self.i):
                j = s.find("\n", self.i)
                self.i = len(s) if j < 0 else j + 1
            elif s.startswith("/*", self.i):
                j = s.find("*/", self.i + 2)
                if j < 0:
                    self.err("unterminated comment")
                self.i = j + 2
            else:
                break

    def peek(self):
        self.ws()
        return self.s[self.i] if self.i < len(self.s) else ""

    def expect(self, ch):
        if self.peek() != ch:
            self.err("expected %r" % ch)
        self.i += 1

    def value(self):
        c = self.peek()
        if c == "{":
            return self.obj()
        if c == "[":
            return self.arr()
        if c in "'\"`":
            return self.string()
        if c == "-" or c.isdigit():
            return self.number()
        ident = self.ident()
        if ident == "true":
            return True
        if ident == "false":
            return False
        if ident in ("null", "undefined"):
            return None
        # dotted name for Object.assign
        while self.peek() == ".":
            self.i += 1
            ident += "." + self.ident()
        if self.peek() == "(":
            self.i += 1
            args = []
            while self.peek() != ")":
                args.append(self.value())
                if self.peek() == ",":
                    self.i += 1
            self.i += 1
            if ident == "Object.assign":
                out = {}
                for a in args:
                    out.update(a or {})
                return out
            if ident in self.calls:
                return self.calls[ident](*args)
            self.err("unknown function %s" % ident)
        self.err("unexpected identifier %s" % ident)

    def ident(self):
        self.ws()
        m = re.compile(r"[A-Za-z_$][A-Za-z0-9_$]*").match(self.s, self.i)
        if not m:
            self.err("unexpected character")
        self.i = m.end()
        return m.group(0)

    def number(self):
        self.ws()
        m = re.compile(r"-?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?").match(self.s, self.i)
        if not m:
            self.err("bad number")
        self.i = m.end()
        t = m.group(0)
        return float(t) if any(ch in t for ch in ".eE") else int(t)

    def string(self):
        q = self.s[self.i]
        self.i += 1
        out = []
        s = self.s
        while True:
            if self.i >= len(s):
                self.err("unterminated string")
            c = s[self.i]
            if c == q:
                self.i += 1
                return "".join(out)
            if c == "\\":
                n = s[self.i + 1]
                self.i += 2
                if n == "u":
                    if s[self.i] == "{":
                        j = s.index("}", self.i)
                        out.append(chr(int(s[self.i + 1:j], 16)))
                        self.i = j + 1
                    else:
                        code = int(s[self.i:self.i + 4], 16)
                        self.i += 4
                        # join surrogate pairs
                        if 0xD800 <= code < 0xDC00 and s.startswith("\\u", self.i):
                            low = int(s[self.i + 2:self.i + 6], 16)
                            if 0xDC00 <= low < 0xE000:
                                code = 0x10000 + ((code - 0xD800) << 10) + (low - 0xDC00)
                                self.i += 6
                        out.append(chr(code))
                elif n == "x":
                    out.append(chr(int(s[self.i:self.i + 2], 16)))
                    self.i += 2
                elif n == "\n":
                    pass
                else:
                    out.append({"n": "\n", "t": "\t", "r": "\r", "b": "\b", "f": "\f", "v": "\v", "0": "\0"}.get(n, n))
            else:
                if q == "`" and c == "$" and s.startswith("${", self.i):
                    self.err("template literal substitutions are not supported")
                out.append(c)
                self.i += 1

    def arr(self):
        self.expect("[")
        out = []
        while self.peek() != "]":
            out.append(self.value())
            if self.peek() == ",":
                self.i += 1
            elif self.peek() != "]":
                self.err("expected , or ]")
        self.i += 1
        return out

    def obj(self):
        self.expect("{")
        out = {}
        while self.peek() != "}":
            c = self.peek()
            if c in "'\"":
                key = self.string()
            elif c.isdigit():
                key = str(self.number())
            else:
                key = self.ident()
            self.expect(":")
            out[key] = self.value()
            if self.peek() == ",":
                self.i += 1
            elif self.peek() != "}":
                self.err("expected , or }")
        self.i += 1
        return out


def parse_after(text, anchor, calls=None, start=None):
    """Parse the first object/array literal that follows `anchor`."""
    at = text.find(anchor, start or 0)
    if at < 0:
        raise ParseError("marker not found: %s" % anchor)
    p = at + len(anchor)
    m = re.compile(r"[\[{]").search(text, p)
    if not m:
        raise ParseError("no literal after %s" % anchor)
    return JSParser(text, m.start(), calls).value()


def method_pos(script, name):
    m = re.search(r"\n\s*" + re.escape(name) + r"\s*\([^)]*\)\s*\{", script)
    if not m:
        raise ParseError("method not found: %s()" % name)
    return m.end()


def photo_of_day_fn(theme, src, author, license, file, desc=""):
    return {"kind": "photo", "theme": theme, "src": src, "author": author,
            "license": license, "file": file, "sourceUrl": COMMONS + file,
            "desc": desc or ""}


# --------------------------------------------------------------------------

def extract(html):
    m = re.search(r"<script[^>]*data-dc-script[^>]*>(.*?)</script>", html, re.S)
    if not m:
        raise ParseError("no data-dc-script block in the file")
    js = m.group(1)

    def cached(method, field):
        return parse_after(js, "this.%s =" % field, start=method_pos(js, method))

    def returned(method):
        return parse_after(js, "return", start=method_pos(js, method))

    return {
        # file name -> content
        "news.json": cached("liveData", "_live"),
        "history.json": cached("histData", "_hist"),
        "history-daily.json": returned("histDaily"),
        "articles.json": cached("bodiesData", "_bodies"),
        "villages.json": returned("villageDaily"),
        "photo-of-day.json": parse_after(js, "var SLIDES =", calls={"P": photo_of_day_fn},
                                         start=method_pos(js, "renderVals")),
        "kragujevac-photos.json": returned("kgPhotos"),
        "i18n.json": cached("i18n", "_i18n"),
        "feasts.json": cached("feastData", "_feasts"),
        "extras.json": cached("extraData", "_extra"),
        "static.json": cached("staticExtras", "_static"),
    }


def find_blob_ids(obj, found):
    if isinstance(obj, str):
        found.update(BLOB_RE.findall(obj))
    elif isinstance(obj, list):
        for x in obj:
            find_blob_ids(x, found)
    elif isinstance(obj, dict):
        for x in obj.values():
            find_blob_ids(x, found)


def rewrite(obj, names):
    if isinstance(obj, str):
        return BLOB_RE.sub(lambda m: "images/" + names[m.group(1)], obj)
    if isinstance(obj, list):
        return [rewrite(x, names) for x in obj]
    if isinstance(obj, dict):
        return {k: rewrite(v, names) for k, v in obj.items()}
    return obj


def existing(folder, blob_id):
    if not folder or not os.path.isdir(folder):
        return None
    for ext in IMG_EXTS:
        p = os.path.join(folder, blob_id + ext)
        if os.path.isfile(p) and os.path.getsize(p) > 0:
            return p
    p = os.path.join(folder, blob_id)
    if os.path.isfile(p) and os.path.getsize(p) > 0:
        return p
    return None


def sniff_ext(path):
    with open(path, "rb") as f:
        head = f.read(16)
    if head.startswith(b"\xff\xd8"):
        return ".jpg"
    if head.startswith(b"\x89PNG"):
        return ".png"
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return ".webp"
    if head[:3] == b"GIF":
        return ".gif"
    return ".jpg"


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("source", help="path to Main.dc.html")
    ap.add_argument("--blobs", help="folder holding downloaded /_blob/ images named <id>.<ext>")
    args = ap.parse_args()

    with open(args.source, encoding="utf-8") as f:
        html = f.read()
    try:
        data = extract(html)
    except ParseError as e:
        print("export.py: could not read Main.dc.html: %s" % e, file=sys.stderr)
        return 1

    # every image the page uses: data blocks plus the markup and script
    ids = set(BLOB_RE.findall(html))
    for v in data.values():
        find_blob_ids(v, ids)

    os.makedirs(IMG_DIR, exist_ok=True)
    names, missing, added = {}, [], []
    for blob_id in sorted(ids):
        have = existing(IMG_DIR, blob_id)
        if not have:
            src = existing(args.blobs, blob_id)
            if not src:
                missing.append(blob_id)
                continue
            have = os.path.join(IMG_DIR, blob_id + sniff_ext(src))
            shutil.copyfile(src, have)
            added.append(blob_id)
        names[blob_id] = os.path.basename(have)

    if missing:
        print("export.py: %d image(s) missing. Download each /_blob/<id> listed below into a folder "
              "(as <id>.jpg) and run again with --blobs FOLDER. Nothing was written to data/." % len(missing),
              file=sys.stderr)
        for blob_id in missing:
            print(blob_id)
        return 2

    os.makedirs(DATA_DIR, exist_ok=True)
    for fname, content in data.items():
        with open(os.path.join(DATA_DIR, fname), "w", encoding="utf-8") as f:
            json.dump(rewrite(content, names), f, ensure_ascii=False, indent=1)
            f.write("\n")

    # map of every image id -> local file, used by app.js for ids in its own code
    with open(os.path.join(DATA_DIR, "images.json"), "w", encoding="utf-8") as f:
        json.dump({k: "images/" + v for k, v in sorted(names.items())}, f, indent=1)
        f.write("\n")

    news = data["news.json"]
    print("export.py: wrote %d files to data/ (news updated %s, %d stories), %d images (%d new)."
          % (len(data) + 1, (news.get("updated") or {}).get("iso", "?"), len(news.get("stories", [])),
             len(names), len(added)))
    for blob_id in added:
        print("  + images/" + names[blob_id])
    return 0


if __name__ == "__main__":
    sys.exit(main())

#!/usr/bin/env python3
# slow-tests.py - PostToolUse(Bash|Read). When a tool result holds a finished
# test run, names the tests over SLOW_MS that sit in test files this branch
# changes. Reads vitest and node --test output, and the whole log of a `suite`
# run from the path it prints, so a background or cut run is judged when its
# output is read.
#
# Fails OPEN: advice, so a crash says nothing.
# Kill switch: touch ~/.claude/hooks/.no-slow-tests
import json
import os
import re
import subprocess
import sys

HOOKS = os.path.expanduser("~/.claude/hooks")
SLOW_MS = 2000
LIMIT = 5
SUITE_LOG = re.compile(r"(?m)^suite: log (.+\.log)$")
FINISHED = re.compile(r"(?m)^\s*(Test Files  |[ℹ#] tests \d)")
FILE = re.compile(r"^\s*\S\s+(?:\|?[\w-]+\|?\s+)?(\S+\.(?:test|spec)\.\w+) \(\d+ tests?")
TEST = re.compile(r"^\s*[✓✔√×✖]\s+(.*?)\s+\(?([\d.]+)ms\)?\s*$")
ADVICE = ("Slow tests in files this branch changes. One this branch wrote or edited: find what it waits on (a server "
          "closed without closeAllConnections, a real timer, a timeout sat out) and fix it. An older one: name it in "
          "the hand-off.\n")


def git(root, *argv):
    p = subprocess.run(["git", "-C", root, *argv], capture_output=True, text=True)
    return p.stdout.strip() if p.returncode == 0 else ""


def read(path):
    try:
        with open(path, encoding="utf-8", errors="replace") as f:
            return f.read()
    except OSError:
        return ""


def strings(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, (dict, list)):
        for v in value.values() if isinstance(value, dict) else value:
            yield from strings(v)


def plain(text):
    return re.sub(r"\x1b\[[0-9;]*m", "", text)


def slow_tests(text):
    found, file = {}, ""
    for line in text.split("\n"):
        m = FILE.match(line)
        if m:
            file = m.group(1)
            continue
        m = TEST.match(line)
        if m and float(m.group(2)) >= SLOW_MS:
            key = (file, m.group(1))
            found[key] = max(found.get(key, 0), float(m.group(2)))
    return found


def changed_tests(root):
    base = git(root, "merge-base", "HEAD", "origin/HEAD") or "HEAD"
    names = git(root, "diff", "--name-only", base) + "\n" + git(root, "ls-files", "-o", "--exclude-standard")
    return [n for n in names.split("\n") if re.search(r"\.(test|spec)\.\w+$", n)]


# vitest prints the file above its tests; node --test prints titles alone.
# shortcut: a node title built from a template is not found; parse a reporter that prints files if those matter.
def owner(file, title, changed, root):
    if file:
        return next((c for c in changed if ("/" + c).endswith("/" + file)), None)
    return next((c for c in changed if title in read(os.path.join(root, c))), None)


def main():
    if any(os.path.exists(os.path.join(HOOKS, f)) for f in (".disabled", ".no-slow-tests")):
        return
    data = json.load(sys.stdin)
    text = plain("\n".join(strings(data.get("tool_response"))))
    text += "".join("\n" + plain(read(p)) for p in SUITE_LOG.findall(text))
    found = slow_tests(text) if FINISHED.search(text) else {}
    root = git(data.get("cwd") or os.getcwd(), "rev-parse", "--show-toplevel") if found else ""
    if not root:
        return
    changed = changed_tests(root)
    hits = [(ms, owner(file, title, changed, root), title) for (file, title), ms in found.items()]
    hits = sorted((h for h in hits if h[1]), reverse=True)[:LIMIT]
    if hits:
        lines = "\n".join(f"SLOW {ms / 1000:.1f}s {path}: {title}" for ms, path, title in hits)
        print(json.dumps({"hookSpecificOutput": {"hookEventName": "PostToolUse", "additionalContext": ADVICE + lines}}))


if __name__ == "__main__":
    try:
        main()
    except Exception:
        pass

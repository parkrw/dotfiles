#!/usr/bin/env python3
"""review-docs.py <worktree> <base> <tip> — the docs a branch review must check.

Prints a Markdown list for review-branch.sh to put in the reviewer's prompt, or
nothing when the branch touches no doc and owns none. Three sources, in order:

  1. Docs the diff edits: each claim the edit makes must match the code.
  2. Docs an index says own a changed path, and the docs its rows for those
     and for the edited docs say to read beside them. The index is docs/README.md when it
     holds a table with a column whose header names the code it owns; the
     row's first link is the doc, backticked tokens in that column are the
     paths it owns, and an "Also read" column adds the docs to read beside it.
  3. Docs that name a changed file by its file name, which catches a doc the
     index does not tie to the code. The bare stem is not searched: "index"
     or "Support" matches prose in every doc.

The reviewer is told to read these instead of searching for them: a search
costs tool calls the review budget caps, so it is the step a lower-effort
reviewer drops first.
"""
import os
import re
import subprocess
import sys

DOC_EXT = (".md", ".mdx", ".rst", ".adoc", ".txt")
MAX_DOCS = 8
MAX_GREP_HITS = 6


def git(worktree, *args):
    return subprocess.run(["git", "-C", worktree, *args], check=True, capture_output=True, text=True).stdout


def is_doc(path):
    return path.endswith(DOC_EXT) or path.startswith("docs/")


def is_changelog(path):
    return path.startswith("changelog.d/") or os.path.basename(path).upper().startswith("CHANGELOG")


def split_row(line):
    cells = [c.strip() for c in line.strip().strip("|").split("|")]
    return cells


def token_matches(token, path):
    token = token.strip().lstrip("./")
    if not token or " " in token:
        return False
    if "*" in token:
        rx = re.escape(token).replace(r"\*", "[^/]*")
        return re.search(r"(^|/)" + rx + "$", path) is not None
    if token.endswith("/"):
        return path.startswith(token) or ("/" + token) in path
    return path == token or path.endswith("/" + token)


def link_target(cell, index_dir):
    m = re.search(r"\]\(([^)#\s]+)", cell)
    if not m or m.group(1).startswith(("http:", "https:")):
        return None
    return os.path.normpath(os.path.join(index_dir, m.group(1)))


def from_index(worktree, changed, edited):
    index = "docs/README.md"
    full = os.path.join(worktree, index)
    if not os.path.isfile(full):
        return None
    lines = open(full, encoding="utf-8", errors="replace").read().splitlines()
    owns_col = also_col = None
    owned = {}
    for i, line in enumerate(lines):
        if not line.lstrip().startswith("|"):
            continue
        cells = split_row(line)
        if owns_col is None:
            heads = [c.lower() for c in cells]
            owns = [k for k, h in enumerate(heads) if "own" in h or h.startswith("code")]
            if owns and i + 1 < len(lines) and set(lines[i + 1].replace("|", "").strip()) <= set("-: "):
                owns_col = owns[0]
                also = [k for k, h in enumerate(heads) if "also" in h]
                also_col = also[0] if also else None
            continue
        if owns_col >= len(cells) or set(line.replace("|", "").strip()) <= set("-: "):
            continue
        doc = link_target(cells[0], "docs")
        if not doc:
            continue
        tokens = re.findall(r"`([^`]+)`", cells[owns_col])
        hits = sorted({p for p in changed if any(token_matches(t, p) for t in tokens)})
        if not hits and doc not in edited:
            continue
        also = []
        if also_col is not None and also_col < len(cells):
            also = [t for t in (link_target(c, "docs") for c in re.findall(r"\[[^\]]*\]\([^)]*\)", cells[also_col])) if t]
        owned[doc] = (hits, also)
    if owns_col is None:
        return None
    return owned


def from_grep(worktree, changed, skip):
    found = {}
    for path in changed:
        name = os.path.basename(path)
        if name.startswith(("index.", "style.")):
            continue
        try:
            out = git(worktree, "grep", "-l", "-F", name, "--", "docs/", "*.md")
        except subprocess.CalledProcessError:
            continue
        for doc in out.split():
            if doc not in skip and not is_changelog(doc):
                found.setdefault(doc, set()).add(path)
    ranked = sorted(found.items(), key=lambda kv: (-len(kv[1]), kv[0]))[:MAX_GREP_HITS]
    return {doc: (sorted(paths), []) for doc, paths in ranked}


def main():
    worktree, base, tip = sys.argv[1:4]
    changed = [p for p in git(worktree, "diff", "--name-only", f"{base}...{tip}").splitlines() if p and not is_changelog(p)]
    code = [p for p in changed if not is_doc(p)]
    edited = [p for p in changed if is_doc(p) and os.path.isfile(os.path.join(worktree, p))]
    indexed = from_index(worktree, code, edited) or {}
    owned = {d: v for d, v in indexed.items() if v[0]}
    for doc, (paths, _) in from_grep(worktree, code, {"docs/README.md"}).items():
        if doc not in owned:
            owned[doc] = (paths, [])
    beside = []
    for doc, (_, also) in indexed.items():
        beside += [a for a in also if a not in beside]
    beside = [a for a in beside if a not in edited and a not in owned and os.path.isfile(os.path.join(worktree, a))]

    out = []
    if edited:
        out.append("Docs this diff edits. Check each claim an edited line makes against the code or doc it describes, and quote both:")
        out += [f"- {p}" for p in edited[:MAX_DOCS]]
    rest = [(d, v) for d, v in owned.items() if d not in edited][:MAX_DOCS]
    if rest:
        out.append("Docs that describe the changed code. Check every claim in them about behaviour this diff changes:")
        out += [f"- {doc}, for {', '.join(paths[:4])}{' and more' if len(paths) > 4 else ''}" for doc, (paths, _) in rest]
    if beside:
        out.append("Docs the index says to read beside those. Open one only where its subject is behaviour this diff changes:")
        out += [f"- {a}" for a in beside[:MAX_DOCS]]
    print("\n".join(out))


if __name__ == "__main__":
    main()

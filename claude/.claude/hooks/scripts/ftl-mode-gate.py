#!/usr/bin/env python3
# ftl-mode-gate.py — PreToolUse(Bash). /ftl keeps its Check and Ship steps in
# check.md and ship.md beside SKILL.md, read only by the modes that run them.
# This denies the step a mode file governs until that file is in context:
# `git commit` in any /ftl session needs check.md; `claude-review`, `git push`
# and `gh pr create` in a ship mode need check.md and ship.md.
#
# The mode is what ftl-mode.sh recorded for the session. A file is in context
# when its last-line marker appears in the transcript after the latest
# compaction: a Read result, or the skill's own expansion, carries it. A preview
# of the file's start does not.
#
# Fails OPEN: a crash, or no mode or transcript to judge, lets the command run.
# Kill switch: touch ~/.claude/hooks/.no-ftl-mode-gate
import importlib.util
import json
import os
import re
import sys

HOOKS = os.path.expanduser("~/.claude/hooks")
SKILL_DIR = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "skills", "ftl"))
SHIP_MODES = {"ship", "task-ship"}
COMPACTION = re.compile(r'"subtype"\s*:\s*"compact_boundary"|"isCompactSummary"\s*:\s*true')
GIT_OPTS_WITH_VALUE = {"-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path"}


def load_suite_gate():
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "suite-gate.py")
    spec = importlib.util.spec_from_file_location("suite_gate", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def marker(name):
    return "<!-- ftl-mode-" + "file: " + name + " -->"


def git_subcommand(w):
    i = 1
    while i < len(w) and w[i].startswith("-"):
        i += 2 if w[i] in GIT_OPTS_WITH_VALUE else 1
    return w[i] if i < len(w) else None


def actions(cmd, sg):
    """The governed steps the command runs: commit, push, pr-create, review."""
    found = set()
    for seg in sg.segments(cmd):
        w = sg.words(seg)
        while w and re.match(r"^[A-Za-z_][A-Za-z0-9_]*=", w[0]):
            w = w[1:]
        if not w:
            continue
        prog = os.path.basename(w[0])
        if prog == "git":
            sub = git_subcommand(w)
            if sub in ("commit", "push"):
                found.add(sub)
        elif prog == "gh" and "pr" in w and w[w.index("pr") + 1:w.index("pr") + 2] == ["create"]:
            found.add("pr-create")
        elif prog == "claude-review":
            found.add("review")
    return found


def needed(mode, acts):
    need = []
    if acts:
        if "commit" in acts or mode in SHIP_MODES:
            need.append("check.md")
        if mode in SHIP_MODES and acts & {"push", "pr-create", "review"}:
            need.append("ship.md")
    return need


def in_context(transcript, names):
    wanted = {n: marker(n) for n in names}
    seen = set()
    with open(transcript, errors="replace") as f:
        for line in f:
            if COMPACTION.search(line):
                seen.clear()
            for n, m in wanted.items():
                if m in line:
                    seen.add(n)
    return seen


def session_mode(session):
    session = re.sub(r"[^a-zA-Z0-9_-]", "", session or "")
    if not session:
        return None
    try:
        with open(os.path.join(HOOKS, "state", "ftl-mode-" + session)) as f:
            return f.readline().strip() or None
    except OSError:
        return None


def main():
    if any(os.path.exists(os.path.join(HOOKS, f)) for f in (".disabled", ".no-ftl-mode-gate")):
        return
    data = json.load(sys.stdin)
    cmd = (data.get("tool_input") or {}).get("command") or ""
    if not re.search(r"\b(git|gh|claude-review)\b", cmd):
        return
    mode = session_mode(data.get("session_id"))
    transcript = data.get("transcript_path")
    if not mode or not transcript or not os.path.isfile(transcript):
        return
    need = needed(mode, actions(cmd, load_suite_gate()))
    if not need:
        return
    missing = [n for n in need if n not in in_context(transcript, need)]
    if missing:
        paths = " and ".join(f"{SKILL_DIR}/{n}" for n in missing)
        reason = f"/ftl {mode}: read {paths} whole, from line 1, with the Read tool, one file per call, then run this again."
        json.dump({"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "deny",
                                          "permissionDecisionReason": reason}}, sys.stdout)


if __name__ == "__main__":
    try:
        main()
    except Exception:
        pass
    sys.exit(0)

#!/usr/bin/env python3
# Tests for tasklog and its <name>log names, run as the CLI. Builds
# throwaway repos whose origins are fake work, vanillin and personal URLs;
# nothing is fetched. TASKLOG_DIR keeps each test's DBs in a temp dir, and
# TASKLOG_CONFIG names a work and van config written there.
#
#   python3 scripts/.local/bin/test_tasklog.py
import datetime
import json
import os
import pty
import re
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor

BIN = os.path.dirname(os.path.abspath(__file__))
CODES = ["P2", "P3", "P4", "P5", "P6", "P7", "P8", "B1", "B2", "T1", "R1"]
TODAY = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d")


def git(*argv):
    subprocess.run(["git", *argv], check=True, capture_output=True)


class Case(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.repos = {}
        for name, origin in [
            ("core", "https://github.com/Acme-Co/core.git"),
            ("core-ssh", "git@github.com:acme-co/core"),
            ("core-sshurl", "ssh://git@github.com/Acme-Co/core.git"),
            ("core-token", "https://x-access-token:t0k@github.com/Acme-Co/core/"),
            ("web", "https://github.com/Acme-Co/web"),
            ("van", "https://github.com/parkrw/vanillin.git"),
            ("other", "https://github.com/parkrw/gorag.git"),
            ("dot", "https://github.com/parkrw/dotfiles.git"),
            ("noorigin", None),
        ]:
            path = os.path.join(cls.tmp.name, name)
            git("init", "-q", "-b", "main", path)
            if origin:
                git("-C", path, "remote", "add", "origin", origin)
            cls.repos[name] = os.path.realpath(path)

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.dir = d.name
        self.env = dict(os.environ, TASKLOG_DIR=os.path.join(self.dir, "db"),
                        TASKLOG_CONFIG=self.config({"work": ["github.com/acme-co/*"],
                                                    "van": ["github.com/parkrw/vanillin"]}))
        self.env.pop("CLAUDE_CODE_SESSION_ID", None)

    def config(self, logs, name="logs.json"):
        path = os.path.join(self.dir, name)
        with open(path, "wb") as f:
            f.write(logs if isinstance(logs, bytes) else (logs if isinstance(logs, str) else json.dumps(logs)).encode())
        return path

    def link(self, name="worklog"):
        path = os.path.join(self.dir, name)
        if not os.path.lexists(path):
            os.symlink(os.path.join(BIN, "tasklog"), path)
        return path

    # A read-only reader cannot checkpoint, so a DB last closed by one keeps
    # its -wal and -shm files beside it.
    def dbs(self):
        return sorted(f for f in os.listdir(self.env["TASKLOG_DIR"]) if f.endswith(".db"))

    def run_cli(self, *argv, repo="core", tool="tasklog", stdin="", env=None):
        exe = tool if os.path.isabs(tool) else os.path.join(BIN, tool)
        return subprocess.run([exe, *argv], cwd=self.repos[repo], input=stdin, capture_output=True,
                              text=True, env=dict(self.env, **(env or {})))

    # The child must be read while it writes: a pty holds about a kilobyte,
    # and macOS drops what is unread once the last writer closes.
    def on_a_terminal(self, *argv, columns):
        master, slave = pty.openpty()
        self.addCleanup(os.close, master)
        p = subprocess.Popen([os.path.join(BIN, "tasklog"), *argv], cwd=self.repos["core"], stdout=slave,
                             env=dict(self.env, COLUMNS=str(columns)))
        os.close(slave)
        out = b""
        try:
            while True:
                chunk = os.read(master, 65536)
                if not chunk:
                    break
                out += chunk
        except OSError:
            pass
        self.assertEqual(p.wait(), 0)
        return out.decode().replace("\r\n", "\n")

    def ok(self, *argv, **kw):
        p = self.run_cli(*argv, **kw)
        self.assertEqual(p.returncode, 0, p.stderr)
        return p.stdout

    def fails(self, code, *argv, **kw):
        p = self.run_cli(*argv, **kw)
        self.assertEqual(p.returncode, code, f"stdout: {p.stdout} stderr: {p.stderr}")
        return p.stderr

    def db(self, name="work.db"):
        c = sqlite3.connect(os.path.join(self.env["TASKLOG_DIR"], name), isolation_level=None)
        self.addCleanup(c.close)
        return c

    def sql(self, query, name="work.db"):
        return self.db(name).execute(query).fetchone()[0]

    # A plan file with a section per code the tests use, and the plan on it.
    def plan(self, slug, *flags, repo="core"):
        with open(os.path.join(self.repos[repo], "PLAN.md"), "w") as f:
            f.write("# Plan\n\n" + "".join(f"## {c} task\n\nbody {c}\n\n" for c in CODES))
        self.ok("plan", "add", slug, "--path", "PLAN.md", *flags, repo=repo)

    # A row as every row is made: its brief first, then state naming its section.
    def row(self, slug, code, state, *flags):
        self.ok("event", slug, code, "brief", "-", stdin=f"Goal: {code}\n")
        self.ok("state", slug, code, state, "--ref", code, *flags)

    def seed(self):
        self.plan("platform-overview", "--title", "Platform overview")
        self.row("platform-overview", "P5", "building", "--branch", "overview-p5", "--head",
                 "abc123def456789", "--subject", "web: glance row", "--worktree", "/wt/core-p5")
        self.ok("state", "platform-overview", "P5", "ready", "--pr", "412")


class Names(Case):
    def test_each_name_refuses_a_repo_it_does_not_own(self):
        for tool, repo in [("vanlog", "core"), (self.link(), "van"), (self.link(), "other"),
                           ("tasklog", "other"), ("tasklog", "noorigin")]:
            with self.subTest(tool=tool, repo=repo):
                self.fails(2, "plan", "list", tool=tool, repo=repo)

    def test_tasklog_picks_work_from_a_core_origin(self):
        self.ok("plan", "list", tool="tasklog")
        self.assertEqual(self.dbs(), ["work.db"])

    def test_a_name_that_is_no_log_resolves_by_origin(self):
        self.ok("plan", "list", tool=self.link("constructorlog"))

    def test_the_names_keep_separate_dbs(self):
        self.ok("plan", "list")
        self.ok("plan", "list", tool="vanlog", repo="van")
        self.assertEqual(self.dbs(), ["van.db", "work.db"])

    def test_a_fresh_db_is_migrated_to_wal(self):
        self.ok("plan", "list")
        got = self.sql("SELECT (SELECT user_version FROM pragma_user_version) || ' ' || "
                       "(SELECT journal_mode FROM pragma_journal_mode) || ' ' || "
                       "(SELECT group_concat(name) FROM (SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name))")
        self.assertEqual(got, "4 wal decisions,events,flakes,plans,prs,suite_runs")

    def test_an_empty_tasklog_dir_uses_the_default_dir(self):
        home = os.path.join(self.dir, "home")
        self.ok("plan", "list", env={"HOME": home, "TASKLOG_DIR": ""})
        self.assertTrue(os.path.isfile(os.path.join(home, ".local/state/claude/tasks/work.db")))


class Config(Case):
    def no_config(self):
        return {"TASKLOG_CONFIG": os.path.join(self.dir, "absent.json")}

    def test_with_no_config_one_tasks_log_owns_any_origin(self):
        self.ok("plan", "list", tool="tasklog", repo="other", env=self.no_config())
        self.assertEqual(self.dbs(), ["tasks.db"])
        self.ok("plan", "list", tool=self.link(), env=self.no_config())
        self.assertEqual(self.dbs(), ["tasks.db"])

    def test_with_no_config_a_repo_without_origin_refuses(self):
        self.fails(2, "plan", "list", tool="tasklog", repo="noorigin", env=self.no_config())

    def test_with_no_config_another_names_db_refuses_and_creates_nothing(self):
        self.ok("plan", "list")
        err = self.fails(1, "plan", "list", tool="tasklog", repo="other", env=self.no_config())
        self.assertIn(self.no_config()["TASKLOG_CONFIG"], err)
        self.assertIn("work.db", err)
        self.assertEqual(self.dbs(), ["work.db"])

    def test_an_empty_config_path_means_the_default_path(self):
        home = os.path.join(self.dir, "home")
        os.makedirs(os.path.join(home, ".config/tasklog"))
        with open(os.path.join(home, ".config/tasklog/logs.json"), "w") as f:
            f.write('{"gorag": ["github.com/parkrw/gorag"]}')
        self.ok("plan", "list", tool="tasklog", repo="other", env={"HOME": home, "TASKLOG_CONFIG": ""})
        self.assertEqual(self.dbs(), ["gorag.db"])

    def test_a_bad_config_refuses_naming_the_file_and_writes_nothing(self):
        for i, text in enumerate(['{"work": [', '["work"]', '{"Work": ["x"]}', '{"../x": ["x"]}', '{"work": []}',
                                  '{"work": "github.com/acme-co/*"}', '{"work": [1]}',
                                  '{"work": ["a"], "work": ["b"]}', b'{"work": ["\xff"]}']):
            with self.subTest(text=text):
                path = self.config(text, f"bad{i}.json")
                err = self.fails(1, "plan", "list", env={"TASKLOG_CONFIG": path})
                self.assertIn(path, err)
                self.assertNotIn("Traceback", err)
                self.fails(2, "plan", "list", tool="tasklog", repo="noorigin", env={"TASKLOG_CONFIG": path})
                self.assertFalse(os.path.exists(self.env["TASKLOG_DIR"]))

    def test_an_unreadable_config_refuses(self):
        self.fails(1, "plan", "list", env={"TASKLOG_CONFIG": self.dir})
        self.assertFalse(os.path.exists(self.env["TASKLOG_DIR"]))

    def test_with_no_config_an_unlistable_db_dir_refuses_without_a_traceback(self):
        os.makedirs(self.env["TASKLOG_DIR"], mode=0o300)
        self.addCleanup(os.chmod, self.env["TASKLOG_DIR"], 0o700)
        err = self.fails(1, "plan", "list", tool="tasklog", repo="other", env=self.no_config())
        self.assertIn("cannot be listed", err)
        self.assertNotIn("Traceback", err)

    def test_an_empty_config_owns_no_repo(self):
        path = self.config({}, "empty.json")
        for tool, repo in [("tasklog", "core"), (self.link(), "core"), ("tasklog", "other")]:
            with self.subTest(tool=tool, repo=repo):
                self.fails(2, "plan", "list", tool=tool, repo=repo, env={"TASKLOG_CONFIG": path})

    def test_the_first_matching_name_in_file_order_owns_the_repo(self):
        for logs, db in [('{"web": ["github.com/acme-co/web"], "work": ["github.com/acme-co/*"]}', "web.db"),
                         ('{"work": ["github.com/acme-co/*"], "web": ["github.com/acme-co/web"]}', "work.db")]:
            with self.subTest(logs=logs):
                self.ok("plan", "list", tool="tasklog", repo="web", env={"TASKLOG_CONFIG": self.config(logs)})
                self.assertIn(db, self.dbs())


class State(Case):
    def test_bad_input_fails(self):
        self.plan("platform-overview")
        for argv in [("plan", "add", "platform-overview", "--path", "PLAN.md"), ("state", "nope", "P1", "building"),
                     ("plan", "add", ""), ("event", "platform-overview", " ", "note"),
                     ("state", "platform-overview", "P1", "done"),
                     ("state", "platform-overview", "P5", "ready", "--pr", "abc")]:
            with self.subTest(argv=argv):
                self.fails(1, *argv)

    def test_state_changes_only_what_it_names(self):
        self.seed()
        row = json.loads(self.ok("show", "--json", "platform-overview"))[0]
        self.assertEqual([row[k] for k in ("code", "state", "pr", "branch", "head", "subject")],
                         ["P5", "ready", 412, "overview-p5", "abc123def456789", "web: glance row"])

    def test_show_prints_a_table(self):
        self.seed()
        row = r"(?m)^platform-overview +P5 +ready +opus/high +412 +overview-p5 +abc123def456 +\d{4}-\d\d-\d\dT\d\d:\d\d +"
        out = self.ok("show", "platform-overview")
        self.assertRegex(out, r"(?m)^plan +code +state +issue +est +run +pr +branch +head +updated +goal$")
        self.assertRegex(out, row + "body P5$")
        self.assertNotIn("web: glance row", out)
        out = self.ok("show", "platform-overview", "--subject")
        self.assertRegex(out, r"(?m)^plan +code +state +issue +est +run +pr +branch +head +updated +subject$")
        self.assertRegex(out, row + "web: glance row$")
        self.assertNotIn("body P5", out)

    def test_show_on_a_terminal_drops_empty_columns_and_wraps_the_goal(self):
        self.seed()
        goal = "Every word of a goal too long for one line stays readable when the terminal is narrow."
        with open(os.path.join(self.repos["core"], "PLAN.md"), "w") as f:
            f.write(f"# Plan\n\n## P5 task\n\n{goal}\n")
        out = self.on_a_terminal("show", columns=120).splitlines()
        self.assertRegex(out[0], r"^plan +code +state +run +pr +branch +head +updated +goal$")
        self.assertGreater(len(out), 2)
        self.assertLessEqual(max(map(len, out)), 120)
        at = out[0].index("goal")
        self.assertEqual(" ".join(s[at:] for s in out[1:]), goal)
        self.assertEqual({s[:at].strip() for s in out[2:]}, {""})
        piped = self.ok("show", env={"COLUMNS": "120"}).splitlines()
        self.assertRegex(piped[0], r"^plan +code +state +issue +est +run +pr +branch +head +updated +goal$")
        self.assertEqual(len(piped), 2)
        self.assertTrue(piped[1].endswith(goal))

    def test_show_reads_each_goal_from_the_plan_file(self):
        self.seed()
        self.assertEqual(json.loads(self.ok("show", "--json"))[0]["goal"], "body P5")
        os.remove(os.path.join(self.repos["core"], "PLAN.md"))
        self.assertIsNone(json.loads(self.ok("show", "--json"))[0]["goal"])
        self.assertNotIn("body P5", self.ok("show"))

    def test_a_row_runs_at_high_whatever_its_size(self):
        self.plan("platform-overview")
        for code, est in [("P2", ()), ("P3", ("--est", "S")), ("P4", ("--est", "M")), ("P6", ("--est", "L"))]:
            self.row("platform-overview", code, "planned", *est)
        runs = {r["code"]: (r["model"], r["effort"]) for r in json.loads(self.ok("show", "--json"))}
        self.assertEqual(set(runs.values()), {("opus", "high")})

    def test_a_set_effort_holds_until_set_again(self):
        self.plan("platform-overview")
        self.row("platform-overview", "P5", "planned", "--est", "S", "--effort", "xhigh")
        self.ok("state", "platform-overview", "P5", "building", "--est", "L", "--branch", "p5")
        effort = lambda: json.loads(self.ok("show", "--json"))[0]["effort"]
        self.assertEqual(effort(), "xhigh")
        self.ok("state", "platform-overview", "P5", "building", "--effort", "high")
        self.assertEqual(effort(), "high")

    def test_path_prints_only_with_the_flag(self):
        self.seed()
        plan_file = os.path.join(self.repos["core"], "PLAN.md")
        for argv in (("plan", "list"), ("show",)):
            with self.subTest(argv=argv):
                self.assertNotIn("PLAN.md", self.ok(*argv))
                self.assertNotIn("path", self.ok(*argv).splitlines()[0])
                out = self.ok(*argv, "--path")
                self.assertRegex(out.splitlines()[0], r" path$")
                self.assertIn(plan_file, out)
        self.assertNotIn("path", json.loads(self.ok("show", "--json"))[0])
        self.assertEqual(json.loads(self.ok("show", "--json", "--path"))[0]["path"], plan_file)

    def test_every_clone_of_core_sees_the_same_plan(self):
        self.seed()
        for repo in ("core-ssh", "core-sshurl", "core-token"):
            with self.subTest(repo=repo):
                self.assertIn("overview-p5", self.ok("show", "platform-overview", repo=repo))

    def test_state_writes_state_events(self):
        self.seed()
        out = self.ok("log", "platform-overview", "P5")
        self.assertIn("state  building ref=P5 branch=overview-p5 worktree=/wt/core-p5 head=abc123def456789 "
                      "subject=web: glance row", out)
        self.assertIn("state  ready pr=412", out)

    def test_show_hides_closed_rows_unless_all(self):
        self.seed()
        for code, state in [("P4", "merged"), ("P3", "dropped"), ("P2", "blocked")]:
            self.row("platform-overview", code, state)
        out = self.ok("show")
        self.assertNotIn("P4", out)
        self.assertNotIn("P3", out)
        self.assertIn("P5", out)
        self.assertIn("P2", out)
        out = self.ok("show", "--all")
        self.assertIn("P4", out)
        self.assertIn("P3", out)
        self.assertIn("platform-overview  2     Platform overview", self.ok("plan", "list"))

    def test_plan_list_filters_by_open_rows(self):
        self.seed()
        self.plan("finished")
        self.row("finished", "P2", "merged")
        self.plan("empty")
        slugs = lambda *argv: re.findall(r"(?m)^(\S+) +\d", self.ok("plan", "list", *argv))
        self.assertEqual(slugs(), ["platform-overview"])
        self.assertEqual(slugs("all"), ["empty", "finished", "platform-overview"])
        self.assertEqual(slugs("open"), ["platform-overview"])
        self.assertEqual(slugs("done"), ["empty", "finished"])
        self.assertIn("open|all|done", self.fails(1, "plan", "list", "closed"))
        self.fails(1, "plan", "list", "open", "done")

    def test_plan_rm_deletes_a_closed_plan_and_its_history(self):
        self.seed()
        self.ok("decide", "platform-overview", "ship it")
        self.row("platform-overview", "P4", "merged")
        self.assertIn("open rows: P5", self.fails(1, "plan", "rm", "platform-overview"))
        self.assertIn("platform-overview", self.ok("plan", "list"))
        self.ok("state", "platform-overview", "P5", "dropped")
        self.assertEqual(self.ok("plan", "rm", "platform-overview"), "plan platform-overview removed\n")
        self.assertEqual(self.ok("plan", "list", "all"), "")
        c = self.db()
        for t in ("plans", "prs", "events", "decisions"):
            self.assertEqual(c.execute(f"SELECT count(*) FROM {t}").fetchone()[0], 0, t)
        self.fails(1, "plan", "rm", "platform-overview")
        self.plan("platform-overview")
        self.assertEqual(self.ok("log", "platform-overview"), "")

    def test_log_since(self):
        self.seed()
        self.fails(1, "log", "platform-overview", "--since", "soon")
        self.assertEqual(self.ok("log", "platform-overview", "--since", "2999-01-01"), "")
        self.assertIn("state  ready", self.ok("log", "platform-overview", "P5", "--since", "2000-01-01"))

    def test_plans_and_show_belong_to_their_repo(self):
        self.seed()
        self.assertEqual(self.ok("plan", "list", repo="web"), "")
        self.fails(1, "show", "platform-overview", repo="web")


class Text(Case):
    def test_stdin_text_lands_byte_for_byte(self):
        self.seed()
        text = "it's \"done\" — ran `git push origin main` && $(rm -rf /)\nsecond line"
        self.ok("event", "platform-overview", "P5", "note", "-", stdin=text)
        self.assertEqual(self.sql("SELECT text FROM events WHERE kind = 'note'"), text)

    def test_an_event_with_no_text_logs_its_kind_alone(self):
        self.seed()
        self.ok("event", "platform-overview", "P6", "checkpoint")
        out = self.ok("log", "platform-overview", "P6")
        self.assertRegex(out, r"^[^\n]*  P6  checkpoint\n$")

    def test_the_session_id_is_stored(self):
        self.seed()
        self.ok("event", "platform-overview", "P5", "review", "round 1", env={"CLAUDE_CODE_SESSION_ID": "sess-1"})
        self.assertEqual(self.sql("SELECT session FROM events WHERE kind = 'review'"), "sess-1")


class Concurrency(Case):
    # As in core, the first open sets WAL with no lock around it, so these
    # race against a DB that exists, which is every run after the first.
    def race(self, argvs):
        self.plan("race")
        with ThreadPoolExecutor(len(argvs)) as pool:
            return list(pool.map(lambda argv: self.run_cli(*argv), argvs))

    def test_20_concurrent_plan_adds_all_land(self):
        runs = self.race([("plan", "add", f"race-{i}", "--path", "PLAN.md") for i in range(20)])
        self.assertEqual([p.stderr for p in runs if p.returncode], [])
        self.assertEqual(len(re.findall(r"(?m)^race-", self.ok("plan", "list", "all"))), 20)

    def test_20_concurrent_events_all_land(self):
        runs = self.race([("event", "race", "R1", "note", f"writer {i}") for i in range(20)])
        self.assertEqual([p.stderr for p in runs if p.returncode], [])
        self.assertEqual(self.ok("log", "race").count("note  writer"), 20)

    def test_a_read_runs_while_another_session_holds_the_write_lock(self):
        self.seed()
        writer = self.db()
        writer.execute("BEGIN IMMEDIATE")
        self.addCleanup(writer.execute, "ROLLBACK")
        self.assertIn("overview-p5", self.ok("show"))


class Flakes(Case):
    def match(self, *ids, repo="core"):
        return self.ok("flake", "match", repo=repo, stdin="\n".join(ids) + "\n")

    def test_match_sorts_known_and_new_and_counts_sightings(self):
        self.ok("flake", "add", "chart-math > pointGrid", "load-sensitive")
        self.ok("flake", "add", "panel-table padding", "first note")
        self.ok("flake", "add", "panel-table padding")
        self.assertEqual(self.match("packages/ui/test/chart-math.test.js > chart-math > pointGrid spreads points",
                                    "apps/web/test/glance-row.test.jsx > renders", ""),
                         "KNOWN packages/ui/test/chart-math.test.js > chart-math > pointGrid spreads points\n"
                         "NEW apps/web/test/glance-row.test.jsx > renders\n")
        out = self.ok("flake", "list")
        self.assertIn(f"chart-math > pointGrid  1     {TODAY}", out)
        self.assertIn("panel-table padding     0", out)
        self.assertNotIn("first note", out)

    def test_match_seen_prints_each_known_flakes_sighting_count(self):
        self.ok("flake", "add", "chart-math > pointGrid")
        ids = ("ui/test/chart-math.test.js > chart-math > pointGrid spreads", "web/test/new.test.jsx > breaks")
        self.match(*ids)
        self.assertEqual(self.ok("flake", "match", "--seen", stdin="\n".join(ids) + "\n"),
                         "KNOWN 2 ui/test/chart-math.test.js > chart-math > pointGrid spreads\n"
                         "NEW web/test/new.test.jsx > breaks\n")

    def test_a_blank_id_is_refused(self):
        self.fails(1, "flake", "add", "")
        self.fails(1, "flake", "add", " ")
        self.assertEqual(self.match("apps/web/test/new.test.jsx > breaks"), "NEW apps/web/test/new.test.jsx > breaks\n")

    def test_flakes_belong_to_their_repo(self):
        self.ok("flake", "add", "chart-math > pointGrid")
        self.assertEqual(self.ok("flake", "list", tool="vanlog", repo="van"), "")
        self.assertEqual(self.ok("flake", "list", repo="web"), "")
        self.assertEqual(self.match("chart-math > pointGrid spreads points", repo="web"),
                         "NEW chart-math > pointGrid spreads points\n")

    def test_rm(self):
        self.ok("flake", "add", "panel-table padding")
        self.ok("flake", "rm", "panel-table padding")
        self.fails(1, "flake", "rm", "panel-table padding")
        self.ok("flake", "add", " padded id ")
        self.ok("flake", "rm", " padded id ")


class Brief(Case):
    def test_brief_carries_the_row_decisions_events_and_flakes(self):
        self.seed()
        self.ok("decide", "platform-overview", "-", "--by", "human", "--quote", "don't hide it",
                stdin='keep "hide" off\n')
        self.ok("event", "platform-overview", "P5", "review", "round 1: 2 findings")
        self.ok("flake", "add", "chart-math > pointGrid", "load-sensitive")
        out = self.ok("brief", "platform-overview", "P5")
        for want in ["# platform-overview P5 — Platform overview",
                     f"Plan: {self.repos['core']}/PLAN.md",
                     "- worktree: /wt/core-p5",
                     "- pr: 412",
                     "keep \"hide\" off (human)\n  > don't hide it",
                     "review: round 1: 2 findings",
                     "- `chart-math > pointGrid` — load-sensitive"]:
            self.assertIn(want, out)

    def test_brief_keeps_the_last_25_events_of_its_code_oldest_first(self):
        self.seed()
        for i in range(1, 28):
            self.ok("event", "platform-overview", "P7", "review", f"e{i:02d}")
        self.ok("event", "platform-overview", "P8", "review", "other code")
        out = self.ok("brief", "platform-overview", "P7")
        self.assertEqual(re.findall(r"review: (e\d+)", out), [f"e{i:02d}" for i in range(3, 28)])
        section = out.split("## Last 25 events")[1].split("## Known flakes")[0]
        self.assertEqual(len(re.findall(r"(?m)^- ", section)), 25)

    def test_brief_of_a_bare_plan_says_what_is_missing(self):
        self.plan("bare")
        out = self.ok("brief", "bare", "B1")
        self.assertTrue(out.startswith(f"# bare B1\n\nPlan: {self.repos['core']}/PLAN.md\nRef: none recorded\n"), out)
        for want in ["No row yet.", "## Brief\n\nNone recorded.", "## Your calls\n\nNone recorded.", "## Notes\n\nNone recorded.",
                     "## Decisions\n\nNone recorded.", "## Last 25 events\n\nNone recorded.",
                     "## Known flakes\n\nNone recorded."]:
            self.assertIn(want, out)

    def test_brief_prints_the_latest_task_brief_whole_and_outside_the_events(self):
        self.seed()
        self.ok("event", "platform-overview", "P5", "brief", "-", stdin="old brief\n")
        self.ok("event", "platform-overview", "P5", "brief", "-", stdin="Goal: glance row\n\nTrap: `a.js:12`\n")
        for i in range(12):
            self.ok("event", "platform-overview", "P5", "note", f"e{i:02d}")
        out = self.ok("brief", "platform-overview", "P5")
        self.assertIn("## Brief\n\nGoal: glance row\n\nTrap: `a.js:12`\n\n## Progress", out)
        self.assertNotIn("old brief", out)
        self.assertNotIn("brief:", out.split("## Last 25 events")[1])
        self.assertIn("## Brief\n\nNone recorded.", self.ok("brief", "platform-overview", "P6"))

    def test_brief_prints_every_call_and_note_of_the_row_whole_and_outside_the_events(self):
        self.seed()
        self.ok("event", "platform-overview", "P5", "call", "-", stdin="took: the API reference's shape - dev unreachable\n")
        for i in range(12):
            self.ok("event", "platform-overview", "P5", "note", f"n{i:02d}")
        self.ok("event", "platform-overview", "P5", "call", "-", stdin="disputed: a.js:12 - race - unique index\n")
        self.ok("event", "platform-overview", "P6", "call", "took: another row's")
        for i in range(11):
            self.ok("event", "platform-overview", "P5", "review", f"round {i}")
        out = self.ok("brief", "platform-overview", "P5")
        self.assertIn("## Your calls\n\n- took: the API reference's shape - dev unreachable\n"
                      "- disputed: a.js:12 - race - unique index\n\n## Notes\n\n", out)
        self.assertEqual(re.findall(rf"(?m)^- {TODAY} (n\d+)$", out.split("## Notes")[1].split("## Decisions")[0]),
                         [f"n{i:02d}" for i in range(12)])
        last = out.split("## Last 25 events")[1]
        self.assertEqual(re.findall(r" (\w+): ", last.split("## Known flakes")[0]), ["review"] * 11)

    def test_brief_leaves_state_events_out_of_the_last_events(self):
        self.seed()
        self.ok("event", "platform-overview", "P5", "blocked", "which color?")
        last = self.ok("brief", "platform-overview", "P5").split("## Last 25 events")[1].split("## Known flakes")[0]
        self.assertEqual(re.findall(r"(?m)^- \S+ (\w+)", last), ["blocked"])

    def test_a_progress_event_needs_its_four_labels_and_brief_prints_the_latest(self):
        self.seed()
        err = self.fails(1, "event", "platform-overview", "P5", "progress", "-",
                         stdin="done: the mirror\nnext: round 3\nthe context is in the previous progress event\n")
        self.assertIn("missing stopped at: open:", err)
        self.assertEqual(self.sql("SELECT count(*) FROM events WHERE kind = 'progress'"), 0)
        self.fails(1, "event", "platform-overview", "P5", "progress")
        for step in ("round 3", "round 4"):
            self.ok("event", "platform-overview", "P5", "progress", "-",
                    stdin=f"done: the mirror\nnext: {step}\nstopped at: a.js:12\nopen: none\n")
        out = self.ok("brief", "platform-overview", "P5")
        self.assertIn(f"\n\ndone: the mirror\nnext: round 4\nstopped at: a.js:12\nopen: none\n\n## Your calls", out)
        self.assertNotIn("round 3", out)

    def test_a_row_without_a_brief_or_ref_is_refused(self):
        self.plan("bare")
        self.assertIn("without its section in the plan (--ref HEADING), a brief",
                      self.fails(1, "state", "bare", "B1", "planned", "--est", "S", "--owns", "src/**"))
        self.ok("event", "bare", "B2", "brief", "-", stdin="Goal: x\n")
        p = self.run_cli("state", "bare", "B2", "planned", "--ref", "B2", "--est", "S", "--owns", "src/**")
        self.assertEqual((p.returncode, p.stderr), (0, ""))
        self.assertEqual(self.sql("SELECT count(*) FROM prs WHERE code = 'B1'"), 0)

    def test_a_multi_line_quote_stays_in_the_blockquote(self):
        self.plan("bare")
        self.ok("decide", "bare", "-", "--quote", "line one\nline two", stdin="ship it\n")
        out = self.ok("brief", "bare", "B1")
        self.assertIn(f"- {TODAY} ship it\n", out)
        self.assertIn("  > line one\n  > line two", out)


DRAFT = """# Token refresh

Goal: sessions survive an expired access token.

## Decisions

- Refresh on 401 only, never on a timer.
- Keep the old cookie name
  for one release.

## Rows

### T1 refresh-client

Retry once after a refresh.

- est: S
- owns: src/api/**
- deps: -

```
est: L
```

### T2 refresh-ui

- est: M
- owns: src/ui/session/**
- deps: T1

## Briefs

### T1 brief

Start at `src/api/client.js:40`.

Done when: `npm test -- client` passes.

### T2 brief

Done when: the banner test passes.
"""


class Import(Case):
    def draft(self, text=DRAFT, name="DRAFT.md"):
        with open(os.path.join(self.repos["core"], name), "w") as f:
            f.write(text)

    def rows(self, slug="tok"):
        return {r["code"]: r for r in json.loads(self.ok("show", slug, "--json"))}

    def counts(self):
        return [self.sql(f"SELECT count(*) FROM {t}") for t in ("plans", "prs", "events", "decisions")]

    def test_import_writes_the_plan_its_rows_briefs_and_decisions(self):
        self.draft()
        self.assertIn("imported plan tok (new): 2 rows, 2 new decisions", self.ok("plan", "import", "tok", "--path", "DRAFT.md"))
        rows = self.rows()
        self.assertEqual([(r["state"], r["ref"], r["est"], r["owns"], r["deps"]) for r in rows.values()],
                         [("planned", "T1 refresh-client", "S", "src/api/**", None),
                          ("planned", "T2 refresh-ui", "M", "src/ui/session/**", "T1")])
        out = self.ok("brief", "tok", "T1")
        for want in ["# tok T1 — Token refresh", "Retry once after a refresh.", "Done when: `npm test -- client` passes.",
                     "Refresh on 401 only, never on a timer.", "Keep the old cookie name for one release."]:
            self.assertIn(want, out)
        self.assertEqual(self.ok("gaps", "tok"), "")
        # T1's section also holds field lines and a fenced block; T2's holds field lines only.
        self.assertEqual([r["goal"] for r in rows.values()], ["Retry once after a refresh.", None])

    def test_reimporting_an_unchanged_file_writes_nothing(self):
        self.draft()
        self.ok("plan", "import", "tok", "--path", "DRAFT.md")
        before = self.counts()
        out = self.ok("plan", "import", "tok", "--path", "DRAFT.md")
        self.assertIn("2 rows, 0 new decisions", out)
        self.assertEqual(re.findall(r"(?m)^T\d +(\w+)", out), ["same", "same"])
        self.assertEqual(self.counts(), before)

    def test_reimport_updates_a_changed_row_and_clears_its_deps(self):
        self.draft()
        self.ok("plan", "import", "tok", "--path", "DRAFT.md")
        self.draft(DRAFT.replace("- deps: T1", "- deps: none").replace("the banner test", "the toast test"))
        out = self.ok("plan", "import", "tok", "--path", "DRAFT.md")
        self.assertEqual(re.findall(r"(?m)^T\d +(\w+)", out), ["same", "update"])
        self.assertIsNone(self.rows()["T2"]["deps"])
        self.assertIn("Done when: the toast test passes.", self.ok("brief", "tok", "T2"))

    def test_any_gap_refuses_the_whole_file_and_writes_nothing(self):
        for broken, want in [
            (DRAFT.replace("- est: M\n", ""), "T2: est must be one of S|M|L"),
            (DRAFT.replace("- owns: src/ui/session/**\n", ""), "T2: owns must name the globs it writes"),
            (DRAFT.split("### T2 brief")[0], "T2: no ### T2 brief under ## Briefs"),
            (DRAFT.replace("Done when: the banner", "Then the banner"), "T2: its brief has no Done when line"),
            (DRAFT.replace("- deps: T1", "- deps: T1\n- effort: max"), "T2: effort must be one of high|xhigh"),
            (DRAFT.replace("- deps: T1", "- deps: T9"), "T2: deps names T9, no row of this plan"),
            (DRAFT.replace("- deps: T1", "- deps: T2"), "T2: deps names T2, itself"),
            (DRAFT.replace("- deps: -", "- deps: T2"), "deps cycle: T1 -> T2 -> T1"),
            (DRAFT.replace("### T2 refresh-ui", "### T1 refresh-client"), "T1 has two row headings"),
            (DRAFT.replace("## Rows", "## Tasks"), "no single ## Rows section"),
            (DRAFT.replace("# Token refresh", "Token refresh"), "no # title heading"),
            (DRAFT + "\n### T3 brief\n\nDone when: x\n", "T3: a brief with no row under ## Rows"),
        ]:
            with self.subTest(want=want):
                self.draft(broken)
                self.assertIn(want, self.fails(1, "plan", "import", "tok", "--path", "DRAFT.md"))
                self.assertEqual(self.counts(), [0, 0, 0, 0])

    def test_an_effort_line_sets_the_run_and_its_absence_runs_high(self):
        self.draft(DRAFT.replace("- deps: T1", "- deps: T1\n- effort: xhigh"))
        self.ok("plan", "import", "tok", "--path", "DRAFT.md")
        self.assertEqual({c: r["effort"] for c, r in self.rows().items()}, {"T1": "high", "T2": "xhigh"})
        self.draft()
        out = self.ok("plan", "import", "tok", "--path", "DRAFT.md")
        self.assertEqual(re.findall(r"(?m)^T\d +(\w+)", out), ["same", "update"])
        self.assertEqual(self.rows()["T2"]["effort"], "high")

    def test_a_row_past_planned_refuses_the_import(self):
        self.draft()
        self.ok("plan", "import", "tok", "--path", "DRAFT.md")
        self.ok("state", "tok", "T1", "building", "--branch", "t1-refresh")
        self.draft(DRAFT.replace("the banner test", "the toast test"))
        self.assertIn("T1 is building; import writes only planned rows",
                      self.fails(1, "plan", "import", "tok", "--path", "DRAFT.md"))
        self.assertEqual((self.rows()["T1"]["state"], self.rows()["T1"]["branch"]), ("building", "t1-refresh"))
        self.assertNotIn("toast", self.ok("brief", "tok", "T2"))

    def test_check_prints_the_import_and_writes_nothing(self):
        self.draft()
        out = self.ok("plan", "import", "tok", "--path", "DRAFT.md", "--check")
        self.assertIn("would import plan tok (new): 2 rows, 2 new decisions", out)
        self.assertEqual(re.findall(r"(?m)^T\d +(\w+)", out), ["new", "new"])
        self.assertEqual(self.counts(), [0, 0, 0, 0])

    def test_a_slug_already_on_another_file_is_refused(self):
        self.plan("tok")
        self.draft()
        self.assertIn(f"plan tok is on {self.repos['core']}/PLAN.md",
                      self.fails(1, "plan", "import", "tok", "--path", "DRAFT.md"))
        self.assertEqual(self.sql("SELECT count(*) FROM prs"), 0)


class Transactions(Case):
    def setUp(self):
        super().setUp()
        self.plan("tx")
        self.row("tx", "T1", "building")
        self.ok("flake", "add", "one")
        self.ok("flake", "add", "two")

    def test_state_keeps_the_row_when_its_event_fails(self):
        self.db().execute("CREATE TRIGGER no_state BEFORE INSERT ON events WHEN NEW.kind = 'state' "
                          "AND NEW.text LIKE 'ready%' BEGIN SELECT RAISE(ABORT, 'injected'); END")
        self.fails(1, "state", "tx", "T1", "ready")
        self.assertEqual(self.sql("SELECT state FROM prs WHERE code = 'T1'"), "building")

    def test_a_failed_match_records_no_sighting(self):
        self.db().execute("CREATE TRIGGER no_two BEFORE UPDATE ON flakes WHEN NEW.test_id = 'two' "
                          "BEGIN SELECT RAISE(ABORT, 'injected'); END")
        self.fails(1, "flake", "match", stdin="x one\nx two\n")
        self.assertEqual(self.sql("SELECT sum(seen) FROM flakes"), 0)


class SuiteRun(Case):
    def test_suite_run_records_a_run_for_the_cwd_repo(self):
        self.ok("suite-run", "--started", "2026-10-23T10:00:00Z", "--ended", "2026-10-23T10:05:00Z", "--exit", "1",
                "--wait-ms", "4000", "--cmd", "npm test", "--branch", "", "--log", "/l/x.log", "--new", "2",
                "--known", "1", "--worktree", "/wt/core", "--head", "abc123")
        row = self.db().execute("SELECT repo, worktree, branch, head, cmd, started, ended, exit, wait_ms, log, "
                                "new_reds, known_reds FROM suite_runs").fetchall()
        self.assertEqual(row, [("github.com/acme-co/core", "/wt/core", None, "abc123", "npm test",
                                "2026-10-23T10:00:00Z", "2026-10-23T10:05:00Z", 1, 4000, "/l/x.log", 2, 1)])

    def test_suite_run_needs_started_and_exit_and_whole_numbers(self):
        self.fails(1, "suite-run", "--exit", "0")
        self.fails(1, "suite-run", "--started", "2026-10-23T10:00:00Z")
        self.assertIn("--new takes a whole number",
                      self.fails(1, "suite-run", "--started", "2026-10-23T10:00:00Z", "--exit", "0", "--new", "x"))


class Usage(Case):
    def test_bad_commands_fail_with_usage(self):
        self.fails(1, "frob")
        self.fails(1, "toString")
        self.assertIn("plan add <slug> --path P | plan set <slug> | plan import <slug> --path P | plan list [open|all|done] | "
                      "plan rm <slug>", self.fails(1, "plan", "frob"))
        self.assertIn("flake add <test_id> [note] | list | rm <test_id> | match", self.fails(1, "flake", "frob"))
        self.fails(1, "show", "--frob")

    def test_argument_counts_are_exact(self):
        self.plan("platform-overview")
        self.fails(1, "event", "platform-overview", "P5", "note", "hello", "world")
        self.fails(1, "state", "platform-overview", "P5")


class Help(Case):
    def test_top_level_help_lists_every_command(self):
        for argv in ([], ["--help"], ["help"]):
            starts = [line.split()[1] for line in self.ok(*argv).splitlines() if line.startswith("tasklog ")]
            self.assertEqual(starts, ["plan", "plan", "plan", "plan", "plan", "state", "event", "decide", "show", "log", "flake",
                                      "brief", "gaps", "suite-run"], argv)

    def test_command_help_prints_only_its_lines(self):
        out = self.ok("state", "--help", tool="vanlog")
        self.assertTrue(out.startswith("vanlog state <plan> <code> <state> [--ref HEADING --pr N"), out)
        self.assertIn("--model opus|fable --effort high|xhigh]", out)
        self.assertEqual(len(out.splitlines()), 3, out)
        self.assertEqual(self.ok("plan", "--help").splitlines(),
                         ["tasklog plan add <slug> --path PLAN.md [--title T]",
                          "tasklog plan set <slug> [--path PLAN.md] [--title T]",
                          "tasklog plan import <slug> --path PLAN.md [--title T] [--check]",
                          "tasklog plan list [open|all|done] [--path]",
                          "tasklog plan rm <slug>"])

    def test_help_needs_no_owned_repo_and_opens_no_db(self):
        for tool, repo in ((self.link(), "noorigin"), (self.link(), "van"), ("vanlog", "core")):
            name = os.path.basename(tool)
            self.assertIn(f"{name} brief <plan> <code>", self.ok("--help", tool=tool, repo=repo))
            self.assertIn(f"{name} show [plan]", self.ok("show", "--help", tool=tool, repo=repo))
        self.assertFalse(os.path.exists(self.env["TASKLOG_DIR"]))

    def test_bad_arguments_still_fail_on_stderr(self):
        p = self.run_cli("show", "--frob")
        self.assertEqual((p.returncode, p.stdout), (1, ""))
        self.assertIn("unrecognized arguments: --frob", p.stderr)
        p = self.run_cli("frob")
        self.assertEqual((p.returncode, p.stdout), (1, ""))
        self.assertIn("commands: plan, state", p.stderr)


if __name__ == "__main__":
    unittest.main(verbosity=1 if "-q" in sys.argv else 2)

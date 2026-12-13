#!/usr/bin/env python3
# Tests for bootstrap. HOME is a temp dir, PATH holds only stub tools and a
# recording stow, and GIT_CONFIG_GLOBAL points git at a temp config.
#
#   python3 test_bootstrap.py
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest

REPO = os.path.dirname(os.path.realpath(__file__))
BOOTSTRAP = os.path.join(REPO, "bootstrap")
TOOLS = ["jq", "tmux", "nvim", "zsh", "claude", "codex", "gh", "node"]
REAL_GIT = shutil.which("git")


class Case(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        root = os.path.realpath(d.name)
        self.home = os.path.join(root, "home")
        self.bin = os.path.join(root, "bin")
        self.record = os.path.join(root, "stow-calls")
        self.gitconfig = os.path.join(root, "gitconfig")
        os.makedirs(self.home)
        os.makedirs(self.bin)
        open(self.gitconfig, "w").close()
        os.symlink(REAL_GIT, os.path.join(self.bin, "git"))
        self.stub("python3", "echo 3.9")
        self.stub("stow", f'echo "$(pwd -P) $*" >> {self.record}\nexit "${{STOW_EXIT:-0}}"')
        for name in TOOLS:
            self.stub(name)

    def stub(self, name, body="exit 0"):
        path = os.path.join(self.bin, name)
        with open(path, "w") as f:
            f.write("#!/bin/sh\n" + body + "\n")
        os.chmod(path, os.stat(path).st_mode | stat.S_IXUSR)

    def remove(self, name):
        os.remove(os.path.join(self.bin, name))

    def mkdirs(self, *rels):
        for rel in rels:
            os.makedirs(os.path.join(self.home, rel), exist_ok=True)

    def ready(self):
        self.mkdirs(".claude/hooks", ".codex/rules", ".oh-my-zsh", ".config/git", ".local")
        with open(os.path.join(self.home, ".config/git/ignore"), "w") as f:
            f.write(".DS_Store\n.claude-remote-off\n.claude-merge-off\n.claude-ftl\n")
        subprocess.run([REAL_GIT, "config", "--file", self.gitconfig, "core.hooksPath",
                        os.path.join(self.home, ".config/git/hooks")], check=True)

    def run_cli(self, *argv, **env):
        full = {"HOME": self.home, "PATH": self.bin, "GIT_CONFIG_GLOBAL": self.gitconfig,
                "GIT_CONFIG_NOSYSTEM": "1", **env}
        p = subprocess.run([sys.executable, "-I", BOOTSTRAP, *argv], capture_output=True, text=True, env=full,
                           cwd=self.home)
        return p.returncode, p.stdout.splitlines(), p.stderr

    def stow_calls(self):
        try:
            with open(self.record) as f:
                return f.read().splitlines()
        except FileNotFoundError:
            return []

    def line(self, lines, subject):
        hits = [ln for ln in lines if ln.split(None, 1)[1].startswith(subject)]
        self.assertEqual(len(hits), 1, lines)
        return hits[0]


class CheckTest(Case):
    def test_everything_present_prints_one_ok_line_per_check_and_exits_0(self):
        self.ready()
        code, lines, _ = self.run_cli("--check")
        self.assertEqual(code, 0, lines)
        self.assertTrue(all(ln.startswith("ok ") for ln in lines), lines)
        subjects = [ln.split(None, 1)[1] for ln in lines]
        self.assertEqual(len(subjects), len(set(subjects)))
        for name in ["stow", "git", "jq", *TOOLS]:
            self.assertIn(name, subjects)
        for rel in [".claude", ".claude/hooks", ".codex", ".codex/rules", ".oh-my-zsh", ".config", ".config/git",
                    ".local"]:
            self.assertIn(f"~/{rel} is a real directory", subjects)
        self.assertIn("python3 >= 3.9 (3.9)", subjects)
        self.assertEqual(self.stow_calls(), [])

    def test_each_missing_command_names_its_install_line_and_exits_1(self):
        self.ready()
        fixes = {"stow": "brew install stow", "jq": "brew install jq", "tmux": "brew install tmux",
                 "nvim": "brew install neovim", "zsh": "brew install zsh",
                 "claude": "brew install --cask claude-code", "codex": "brew install --cask codex",
                 "gh": "brew install gh", "node": "brew install node"}
        for name, fix in fixes.items():
            self.remove(name)
        code, lines, _ = self.run_cli("--check")
        self.assertEqual(code, 1)
        for name, fix in fixes.items():
            self.assertEqual(self.line(lines, name), f"missing {name} - {fix}")

    def test_a_missing_git_is_named_and_the_hooks_path_check_says_it_needs_git(self):
        self.ready()
        self.remove("git")
        code, lines, _ = self.run_cli("--check", "git")
        self.assertEqual(code, 1)
        self.assertEqual(self.line(lines, "git"), "missing git - brew install git")
        self.assertIn("install git first", self.line(lines, "core.hooksPath"))

    def test_python3_below_3_9_is_missing_with_the_version_found(self):
        self.ready()
        self.stub("python3", "echo 3.8")
        code, lines, _ = self.run_cli("--check", "zsh")
        self.assertEqual(code, 1)
        self.assertEqual(self.line(lines, "python3"), "missing python3 >= 3.9 - found 3.8; brew install python")

    def test_no_python3_on_path_is_missing(self):
        self.ready()
        self.remove("python3")
        code, lines, _ = self.run_cli("--check", "zsh")
        self.assertEqual(code, 1)
        self.assertEqual(self.line(lines, "python3"), "missing python3 >= 3.9 - brew install python")

    def test_python3_3_10_compares_as_a_number(self):
        self.ready()
        self.stub("python3", "echo 3.10")
        code, lines, _ = self.run_cli("--check", "zsh")
        self.assertEqual(code, 0, lines)

    def test_check_with_a_package_limits_the_package_checks_to_it(self):
        self.ready()
        code, lines, _ = self.run_cli("--check", "claude")
        self.assertEqual(code, 0, lines)
        subjects = [ln.split(None, 1)[1] for ln in lines]
        self.assertEqual(subjects, ["stow", "git", "jq", "python3 >= 3.9 (3.9)", "claude", "gh", "node",
                                    "~/.claude is a real directory", "~/.claude/hooks is a real directory"])

    def test_a_state_dir_that_is_absent_or_a_symlink_is_wrong(self):
        self.ready()
        for rel, fix in [(".claude", "run claude once to create it"), (".codex", "run codex once to create it"),
                         (".oh-my-zsh", "ohmyzsh/master/tools/install.sh")]:
            with self.subTest(rel=rel, state="absent"):
                shutil.rmtree(os.path.join(self.home, rel))
                code, lines, _ = self.run_cli("--check")
                self.assertEqual(code, 1)
                ln = self.line(lines, f"~/{rel} is a real directory")
                self.assertTrue(ln.startswith("wrong ") and "it is absent" in ln and fix in ln, ln)
            with self.subTest(rel=rel, state="symlink"):
                elsewhere = os.path.join(self.home, "elsewhere" + rel)
                os.mkdir(elsewhere)
                os.symlink(elsewhere, os.path.join(self.home, rel))
                code, lines, _ = self.run_cli("--check")
                self.assertEqual(code, 1)
                self.assertIn(f"it is a symlink: rm ~/{rel}", self.line(lines, f"~/{rel} is a real directory"))
                os.remove(os.path.join(self.home, rel))
                os.mkdir(os.path.join(self.home, rel))

    def test_an_absent_hooks_or_rules_dir_inside_a_real_state_dir_is_wrong(self):
        self.ready()
        for pkg, rel in [("claude", ".claude/hooks"), ("codex", ".codex/rules")]:
            with self.subTest(rel=rel):
                os.rmdir(os.path.join(self.home, rel))
                code, lines, _ = self.run_cli("--check", pkg)
                self.assertEqual(code, 1)
                self.assertEqual(self.line(lines, f"~/{rel} is a real directory"),
                                 f"wrong   ~/{rel} is a real directory - it is absent: mkdir ~/{rel}")

    def test_a_file_where_a_state_dir_belongs_is_wrong(self):
        self.ready()
        os.rmdir(os.path.join(self.home, ".local"))
        open(os.path.join(self.home, ".local"), "w").close()
        code, lines, _ = self.run_cli("--check", "scripts")
        self.assertEqual(code, 1)
        self.assertIn("it is a file", self.line(lines, "~/.local is a real directory"))

    def test_hooks_path_unset_or_elsewhere_fails_check_with_the_config_line(self):
        self.ready()
        fix = "git config --global core.hooksPath ~/.config/git/hooks"
        subprocess.run([REAL_GIT, "config", "--file", self.gitconfig, "core.hooksPath", "/tmp/hooks"], check=True)
        code, lines, _ = self.run_cli("--check", "git")
        self.assertEqual(code, 1)
        self.assertEqual(self.line(lines, "core.hooksPath"),
                         f"wrong   core.hooksPath is ~/.config/git/hooks - it is /tmp/hooks: {fix}")
        open(self.gitconfig, "w").close()
        code, lines, _ = self.run_cli("--check", "git")
        self.assertEqual(code, 1)
        self.assertEqual(self.line(lines, "core.hooksPath"), f"missing core.hooksPath is ~/.config/git/hooks - {fix}")

    def test_hooks_path_written_with_a_tilde_or_a_trailing_slash_is_ok(self):
        self.ready()
        for value in ["~/.config/git/hooks", os.path.join(self.home, ".config/git/hooks/")]:
            with self.subTest(value=value):
                subprocess.run([REAL_GIT, "config", "--file", self.gitconfig, "core.hooksPath", value], check=True)
                code, lines, _ = self.run_cli("--check", "git")
                self.assertEqual(code, 0, lines)

    def test_ignore_lacking_marker_lines_names_the_lacking_ones(self):
        self.ready()
        with open(os.path.join(self.home, ".config/git/ignore"), "w") as f:
            f.write(".claude-ftl\n")
        code, lines, _ = self.run_cli("--check", "git")
        self.assertEqual(code, 1)
        self.assertTrue(self.line(lines, "~/.config/git/ignore").endswith(
            "printf '%s\\n' .claude-remote-off .claude-merge-off >> ~/.config/git/ignore"), lines)
        os.remove(os.path.join(self.home, ".config/git/ignore"))
        code, lines, _ = self.run_cli("--check", "git")
        self.assertIn(".claude-remote-off .claude-merge-off .claude-ftl >>", self.line(lines, "~/.config/git/ignore"))


class StowTest(Case):
    def test_guards_passing_runs_stow_from_the_repo_with_home_as_target(self):
        self.ready()
        code, _, _ = self.run_cli("nvim", "tmux")
        self.assertEqual(code, 0)
        self.assertEqual(self.stow_calls(), [f"{REPO} -t {self.home} nvim tmux"])

    def test_the_exit_code_is_stows(self):
        self.ready()
        code, _, _ = self.run_cli("zsh", STOW_EXIT="3")
        self.assertEqual(code, 3)

    def test_a_package_named_twice_is_stowed_once(self):
        self.ready()
        self.run_cli("zsh", "zsh")
        self.assertEqual(self.stow_calls(), [f"{REPO} -t {self.home} zsh"])

    def test_a_wrong_state_dir_refuses_its_package_and_leaves_home_untouched(self):
        for pkg in ["claude", "codex", "omz"]:
            with self.subTest(pkg=pkg):
                code, lines, err = self.run_cli(pkg)
                self.assertEqual(code, 1)
                self.assertIn("not stowing", err)
                self.assertEqual(self.stow_calls(), [])
                self.assertEqual(os.listdir(self.home), [])

    def test_a_dangling_state_dir_link_refuses_the_stow(self):
        self.ready()
        shutil.rmtree(os.path.join(self.home, ".claude"))
        os.symlink(os.path.join(self.home, "gone"), os.path.join(self.home, ".claude"))
        code, lines, _ = self.run_cli("claude")
        self.assertEqual(code, 1)
        self.assertIn("it is a symlink: rm ~/.claude", self.line(lines, "~/.claude is a real directory"))
        self.assertEqual(self.stow_calls(), [])

    def test_claude_without_a_hooks_dir_is_refused_so_stow_never_links_it_into_the_repo(self):
        self.ready()
        os.rmdir(os.path.join(self.home, ".claude/hooks"))
        code, _, _ = self.run_cli("claude")
        self.assertEqual(code, 1)
        self.assertEqual(self.stow_calls(), [])
        self.assertEqual(os.listdir(os.path.join(self.home, ".claude")), [])

    def test_one_refused_package_refuses_the_whole_run(self):
        self.mkdirs(".config")
        code, _, _ = self.run_cli("nvim", "claude")
        self.assertEqual(code, 1)
        self.assertEqual(self.stow_calls(), [])

    def test_an_absent_config_dir_refuses_a_package_that_would_fold_it(self):
        for pkg in ["nvim", "tmux", "git", "karabiner"]:
            with self.subTest(pkg=pkg):
                code, lines, _ = self.run_cli(pkg)
                self.assertEqual(code, 1)
                self.assertIn("mkdir ~/.config", self.line(lines, "~/.config is a real directory"))
        self.assertEqual(self.stow_calls(), [])

    def test_karabiner_refuses_a_real_config_karabiner_directory(self):
        self.ready()
        self.mkdirs(".config/karabiner")
        code, lines, _ = self.run_cli("karabiner")
        self.assertEqual(code, 1)
        self.assertEqual(self.line(lines, "~/.config/karabiner"),
                         "wrong   ~/.config/karabiner is absent or this repo's link - it is a real directory: "
                         "mv ~/.config/karabiner ~/.config/karabiner.bak")
        self.assertEqual(self.stow_calls(), [])

    def test_karabiner_refuses_a_file_and_calls_it_a_file(self):
        self.ready()
        open(os.path.join(self.home, ".config/karabiner"), "w").close()
        code, lines, _ = self.run_cli("karabiner")
        self.assertEqual(code, 1)
        self.assertIn("it is a file: mv ~/.config/karabiner", self.line(lines, "~/.config/karabiner"))
        self.assertEqual(self.stow_calls(), [])

    def test_karabiner_refuses_a_link_to_another_checkout(self):
        self.ready()
        other = os.path.join(self.home, "other")
        os.mkdir(other)
        os.symlink(other, os.path.join(self.home, ".config/karabiner"))
        code, lines, _ = self.run_cli("karabiner")
        self.assertEqual(code, 1)
        self.assertIn(f"it links to {other}", self.line(lines, "~/.config/karabiner"))
        self.assertEqual(self.stow_calls(), [])

    def test_karabiner_absent_stows(self):
        self.ready()
        code, _, _ = self.run_cli("karabiner")
        self.assertEqual(code, 0)
        self.assertEqual(self.stow_calls(), [f"{REPO} -t {self.home} karabiner"])

    def test_git_findings_fail_check_but_do_not_block_the_stow(self):
        self.ready()
        open(self.gitconfig, "w").close()
        os.remove(os.path.join(self.home, ".config/git/ignore"))
        code, lines, _ = self.run_cli("git")
        self.assertEqual(code, 0)
        self.assertTrue(self.line(lines, "core.hooksPath").startswith("missing "))
        self.assertEqual(self.stow_calls(), [f"{REPO} -t {self.home} git"])

    def test_a_missing_package_tool_does_not_block_the_stow(self):
        self.ready()
        self.remove("nvim")
        code, _, _ = self.run_cli("nvim")
        self.assertEqual(code, 0)
        self.assertEqual(len(self.stow_calls()), 1)

    def test_no_stow_on_path_exits_1(self):
        self.ready()
        self.remove("stow")
        code, lines, _ = self.run_cli("zsh")
        self.assertEqual(code, 1)
        self.assertEqual(self.line(lines, "stow"), "missing stow - brew install stow")

    def test_an_unknown_package_exits_2_with_the_list_and_never_stows(self):
        self.ready()
        for argv in [("docs",), ("plugins",), (".claude-plugin",), ("nvim", "docs"), ("--check", "docs"),
                     ("--force", "zsh"), ("zsh", "--help")]:
            with self.subTest(argv=argv):
                code, lines, err = self.run_cli(*argv)
                self.assertEqual(code, 2)
                self.assertIn("claude codex git karabiner markdownlint nvim omz scripts tmux zsh", err)
                self.assertEqual(lines, [])
        self.assertEqual(self.stow_calls(), [])

    def test_help_first_prints_usage_to_stdout_and_exits_0(self):
        for flag in ["-h", "--help"]:
            with self.subTest(flag=flag):
                code, lines, err = self.run_cli(flag)
                self.assertEqual(code, 0)
                self.assertTrue(lines[0].startswith("usage: bootstrap --check"), lines)
                self.assertEqual(err, "")
        self.assertEqual(self.stow_calls(), [])

    def test_no_arguments_exits_2_with_usage(self):
        code, lines, err = self.run_cli()
        self.assertEqual(code, 2)
        self.assertIn("usage:", err)


class RealStowTest(Case):
    def setUp(self):
        super().setUp()
        os.remove(os.path.join(self.bin, "stow"))
        os.symlink(shutil.which("stow"), os.path.join(self.bin, "stow"))
        os.symlink(shutil.which("perl"), os.path.join(self.bin, "perl"))

    def test_a_second_run_after_a_stow_gives_the_same_result(self):
        self.ready()
        pkgs = ["claude", "codex", "karabiner", "nvim", "tmux", "zsh"]
        first = self.run_cli(*pkgs)
        self.assertEqual(first[0], 0, first)
        self.assertEqual(os.path.realpath(os.path.join(self.home, ".config/karabiner")),
                         os.path.join(REPO, "karabiner/.config/karabiner"))
        for rel in [".claude", ".claude/hooks", ".codex", ".codex/rules"]:
            self.assertFalse(os.path.islink(os.path.join(self.home, rel)), rel)
        second = self.run_cli(*pkgs)
        self.assertEqual(second[:2], first[:2])
        code, lines, _ = self.run_cli("--check", *pkgs)
        self.assertEqual(code, 0, lines)


if __name__ == "__main__":
    unittest.main()

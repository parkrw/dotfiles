#!/usr/bin/env python3
# Tests for tmux-session-pick's tmux-style to ANSI conversion.
#
#   python3 scripts/.local/bin/test_tmux_session_pick.py
import importlib.machinery
import importlib.util
import os
import unittest

BIN = os.path.dirname(os.path.abspath(__file__))
loader = importlib.machinery.SourceFileLoader(
    "tmux_session_pick", os.path.join(BIN, "tmux-session-pick")
)
pick = importlib.util.module_from_spec(importlib.util.spec_from_loader(loader.name, loader))
loader.exec_module(pick)


class Ansi(unittest.TestCase):
    def test_counts_become_ansi(self):
        self.assertEqual(
            pick.ansi("#[fg=#ff6b5b]#[bold]◆2#[nobold] "),
            "\x1b[38;2;255;107;91m\x1b[1m◆2\x1b[22m \x1b[0m",
        )

    def test_unknown_style_is_dropped(self):
        self.assertEqual(pick.ansi("#[align=centre]x"), "x\x1b[0m")

    def test_no_counts(self):
        self.assertEqual(pick.ansi(""), "\x1b[0m")


if __name__ == "__main__":
    unittest.main()

"""Check that documentation edits cannot silently change published study results."""

import json
import re
import unittest

from scripts.check_documented_results import FIGURES, ROOT, check


class DocumentedResultsTests(unittest.TestCase):
    def setUp(self):
        self.home = (ROOT / "README.md").read_text(encoding="utf-8")
        self.guide = (ROOT / "ml/README.md").read_text(encoding="utf-8")
        self.figures = json.loads(FIGURES.read_text(encoding="utf-8"))

    def test_formatting_does_not_change_results(self):
        guide = self.guide.replace("**", "").replace("|\n", "|  \n")
        check(self.home.replace("**", ""), guide, self.figures)

    def test_readme_drift(self):
        for field in ("macroF1", "transferMacroF1", "melanomas", "classifierMB"):
            with self.subTest(field=field), self.assertRaisesRegex(ValueError, "^README.md "):
                check(self.home.replace(str(self.figures[field]), "999"), self.guide, self.figures)

    def test_study_drift(self):
        fields = ("phoneOther", "accuracyPercent", "squamousCorrect", "growths", "classifierMs")
        for field in fields:
            changed = {**self.figures, field: self.figures[field] + 1}
            with self.subTest(field=field), self.assertRaisesRegex(ValueError, "^ml/README.md"):
                check(self.home, self.guide, changed)

    def test_shared_baseline_and_source_counts(self):
        for value in ("166.5 ms", "2,298", "0.60"):
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, "^README.md "):
                check(self.home.replace(value, "999"), self.guide, self.figures)

    def test_an_incorrect_diagnosis_count_changes_the_totals(self):
        edited = re.sub(
            r"\| Actinic keratosis \| \d+ \|", "| Actinic keratosis | 999 |", self.guide
        )
        with self.assertRaisesRegex(ValueError, "Total"):
            check(self.home, edited, self.figures)

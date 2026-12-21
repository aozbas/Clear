"""Compare the two READMEs with the figures shown in About, without running a model."""

import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FIGURES = ROOT / "mobile/src/lib/model-results.json"


def check(readme: str, guide: str, f: dict) -> None:
    manifest = json.loads((ROOT / "ml/model.json").read_text(encoding="utf-8"))
    threshold = manifest["min_display_score"]

    def require(source: str, text: str, *claims: str) -> None:
        plain = " ".join(text.replace("**", "").split())
        for claim in claims:
            if not re.search(r"(?<!\w)" + re.escape(claim) + r"(?!\w)", plain):
                raise ValueError(f"{source} should include {claim!r} to match {FIGURES.name}")

    def count(value: int) -> str:
        words = "zero one two three four five six seven eight nine".split()
        return words[value] if 0 <= value < len(words) else str(value)

    # Key each numeric row by its label and column count. Both tables use “Total”.
    rows = {}
    for line in guide.splitlines():
        line = line.strip()
        if line.startswith("|"):
            label, *cells = (cell.strip().replace("**", "") for cell in line.strip("|").split("|"))
            rows[label, len(cells)] = cells

    def cells_for(label: str, size: int = 1) -> list[str]:
        if (label, size) not in rows:
            raise ValueError(f"ml/README.md: missing {label} row with {size} values")
        return rows[label, size]

    def row(label: str, *expected: int | str) -> None:
        actual = cells_for(label, len(expected))
        values = [f"{v:,}" if isinstance(v, int) else v for v in expected]
        if actual != values:
            raise ValueError(f"ml/README.md: {label} has {actual}, expected {values}")

    photos, answered = f["photos"], f["answered"]
    row("Melanoma", f["phoneMatched"], f["phoneOther"], f["phoneDeclined"])
    row("Total", f["matched"], f["other"], f["declined"])
    diagnoses = ("Melanoma", "Actinic keratosis", "Basal cell carcinoma", "Squamous cell carcinoma")
    columns = zip(*(cells_for(name, 3) for name in diagnoses), strict=True)
    row("Total", *(sum(map(int, column)) for column in columns))
    row("Total", photos)
    row("No answer", photos - answered)
    correct = int(cells_for("Correct label")[0].replace(",", ""))
    row("Incorrect label", answered - correct)
    if round(100 * correct / answered, 1) != f["accuracyPercent"]:
        raise ValueError("ml/README.md: correct labels disagree with the app’s accuracy")
    row("DermLIP teacher, five folds", f"{f['teacherMacroF1']:.3f}")
    row("EfficientNet-B0, five folds", f"{f['macroF1']:.3f}")
    row("EfficientNet-B0, cross-source mean", f"{f['transferMacroF1']:.3f}")
    row("DDI and derm7pt lesions combined", f"{f['acceptedPercent']}%")
    row("SCIN phone photos grouped as growths", f"{f['growthsAccepted']} / {f['growths']}")
    row("Everyday photos from Open Images", f"{f['everydayAccepted']} / {f['everyday']:,}")

    # Only the combined photo count appears in the app.
    sources = re.search(
        r"([\d,]+) PAD-UFES-20 photos and ([\d,]+) HIBA photos", " ".join(guide.split())
    )
    if not sources or sum(int(n.replace(",", "")) for n in sources.groups()) != photos:
        raise ValueError("ml/README.md: source counts should add up to the app’s photo count")
    pad, hiba = sources.groups()

    # The app rounds the classifier timing to milliseconds. The guides keep a decimal.
    timing = cells_for("EfficientNet-B0 (FP32)")[0]
    if not timing.endswith(" ms") or round(float(timing.removesuffix(" ms"))) != f["classifierMs"]:
        raise ValueError("ml/README.md: classifier timing disagrees with the app")
    if f["candidateMelanomas"] != 0 or f["candidatePassed"]:
        raise ValueError("ml/README.md: review the separate two-group study conclusions")
    require(
        "README.md",
        readme,
        f"score reaches {threshold:.2f}",
        f"{photos:,} clinical photos",
        f"PAD-UFES-20 contributed {pad} and HIBA contributed {hiba}",
        f"{f['melanomas']} photos showed melanoma",
        f"five-fold macro-F1 was {f['macroF1']:.3f}",
        f"mean across both directions was {f['transferMacroF1']:.3f}",
        f"{f['classifierMB']} MB classifier",
        f"classifier alone took {timing}",
        f"{cells_for('ConvNeXt-Tiny baseline')[0]} for the ConvNeXt-Tiny baseline",
    )
    require(
        "ml/README.md",
        guide,
        f"scores {manifest['input_gate']['threshold']:.2f} or higher",
        f"score falls below {threshold:.2f}",
        f"{f['melanomas']} of the {photos:,} images showed melanoma",
        f"trained on all {photos:,} photos",
        f"Clear missed all {count(f['phoneMelanomas'])} melanomas",
        f"{count(f['phoneOther']).capitalize()} received a nevus",
        f"{count(f['phoneDeclined']).capitalize()} received no answer",
        f"{f['lesions']} lesions from {f['people']} people",
        f"All {f['checkGroup']} lesions",
        f"matched {f['candidateMatched']} of the {f['checkGroup']} cases "
        f"and missed all {count(f['phoneMelanomas'])} melanomas. It failed",
        f"{answered:,} of {photos:,} photos ({answered / photos:.1%})",
        f"Accuracy among those answers was {f['accuracyPercent']}%",
        f"{f['melanomasCorrect']} of {f['melanomas']} melanomas",
        f"{f['squamousCorrect']} of {f['squamous']} squamous cell carcinomas",
        f"photo filter ({f['gateMB']} MB) and classifier ({f['classifierMB']} MB)",
    )


if __name__ == "__main__":
    check(
        (ROOT / "README.md").read_text(encoding="utf-8"),
        (ROOT / "ml/README.md").read_text(encoding="utf-8"),
        json.loads(FIGURES.read_text(encoding="utf-8")),
    )
    print("Documented results match the app.")

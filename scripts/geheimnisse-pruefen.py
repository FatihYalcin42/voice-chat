#!/usr/bin/env python3
"""Durchsucht alle Dateien und den ganzen Git-Verlauf nach Schlüsseln und privaten Angaben.

Aufruf: python3 scripts/geheimnisse-pruefen.py [weiterer Suchbegriff ...]
Eigene Begriffe (z. B. die eigene E-Mail-Adresse) als Argument angeben, nicht hier eintragen.
Endet mit Fehlercode 1, wenn etwas gefunden wurde.
"""
import re
import subprocess
import sys
from pathlib import Path

MUSTER = {
    "Google-API-Schlüssel": r"AIza[0-9A-Za-z_\-]{30,}|AQ\.[0-9A-Za-z_\-]{20,}",
    "OpenAI/Anthropic-Schlüssel": r"\bsk-[A-Za-z0-9_\-]{16,}",
    "Supabase-Schlüssel": r"\bsb[ps]?_[A-Za-z0-9_]{20,}",
    "GitHub-Token": r"\bgh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}",
    "JWT": r"\beyJ[\w\-]{10,}\.[\w\-]{10,}",
    "Privater Schlüssel": r"-----BEGIN [A-Z ]*PRIVATE KEY",
    "Datenbank-Adresse mit Passwort": r"postgres(?:ql)?://[^\s:/]+:[^\s@]+@",
    "Supabase-Projektadresse": r"\b[a-z]{20}\.supabase\.co|\brag_app\.[a-z]{20}\b",
    "n8n-Cloud-Adresse": r"\b[\w\-]+\.app\.n8n\.cloud",
    "E-Mail-Adresse": r"\b[\w.+\-]+@(?!users\.noreply\.github\.com\b|anthropic\.com\b)[\w\-]+\.[A-Za-z]{2,}",
    "Lokaler Pfad": r"/(?:Users|home)/(?!node\b)[\w.\-]+",
}


def git(*args: str) -> str:
    return subprocess.run(["git", *args], capture_output=True, text=True, errors="replace", check=True).stdout


def lesbar(roh: bytes) -> str:
    """Bei Bildern und Schriften nur die lesbaren Textstücke, jedes in eigener Zeile."""
    if b"\0" in roh:
        return "\n".join(t.decode("ascii") for t in re.findall(rb"[ -~]{6,}", roh))
    return roh.decode("utf-8", errors="replace")


def main() -> int:
    muster = dict(MUSTER)
    for i, begriff in enumerate(sys.argv[1:], 1):
        muster[f"Eigener Begriff {i}"] = re.escape(begriff)
    regeln = {name: re.compile(m, re.I if name.startswith("Eigener") else 0) for name, m in muster.items()}

    texte = {}
    for datei in git("ls-files", "--cached", "--others", "--exclude-standard").splitlines():
        texte[f"Datei {datei}"] = lesbar(Path(datei).read_bytes())
    commits = git("rev-list", "--all").split()
    for c in commits:
        texte[f"Commit {c[:8]}"] = git("show", "--format=%an <%ae>%n%cn <%ce>%n%B", c)

    treffer = 0
    for ort, text in texte.items():
        for nr, zeile in enumerate(text.splitlines(), 1):
            for name, regel in regeln.items():
                if regel.search(zeile):
                    treffer += 1
                    # Den Fund selbst nicht ausgeben, sonst landet er im Protokoll.
                    print(f"FUND  {ort}, Zeile {nr}: {name}")
    print(f"{len(texte) - len(commits)} Dateien und {len(commits)} Commits geprüft, {treffer} Funde")
    return 1 if treffer else 0


if __name__ == "__main__":
    sys.exit(main())

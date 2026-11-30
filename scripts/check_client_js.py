#!/usr/bin/env python3
"""Check all classic scripts and ES modules with Node's matching parse mode."""
from pathlib import Path
import subprocess

if __package__:
    from .build_file_app import DATA_SCRIPTS, FILE_APP, MODULE_FILES
else:
    from build_file_app import DATA_SCRIPTS, FILE_APP, MODULE_FILES


def main():
    root = Path(__file__).resolve().parents[1]
    for name in (*DATA_SCRIPTS, 'sw.js', FILE_APP):
        print(f'Checking {name}', flush=True)
        subprocess.run(['node', '--check', name], cwd=root, check=True)
    for name in MODULE_FILES:
        print(f'Checking {name}', flush=True)
        subprocess.run(
            ['node', '--input-type=module', '--check'],
            cwd=root, input=(root / name).read_bytes(), check=True,
        )


if __name__ == '__main__':
    main()

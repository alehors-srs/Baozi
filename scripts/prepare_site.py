#!/usr/bin/env python3
"""Build only public website assets and version the complete site bundle."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil

if __package__:
    from .build_file_app import DATA_SCRIPTS, FILE_APP, HSK_REFERENCE, MODULE_FILES, render_file_app
else:
    from build_file_app import DATA_SCRIPTS, FILE_APP, HSK_REFERENCE, MODULE_FILES, render_file_app

JAVASCRIPT = (*DATA_SCRIPTS, *MODULE_FILES, FILE_APP)
VERSIONED_ASSETS = ('app.css', 'manifest.json')
BUNDLE_FILES = (*JAVASCRIPT, HSK_REFERENCE)
PUBLIC_FILES = ('index.html', *VERSIONED_ASSETS, 'sw.js', *BUNDLE_FILES)
MEDIA_FOLDERS = ('images', 'fonts')
EXTRA_FILES = ('CNAME', 'robots.txt', '404.html')
BUILD_MARKER = '__SITE_BUILD__'
JS_MARKER = '/* __SITE_JAVASCRIPT__ */ []'


def require_replacement(source, old, new):
    if source.count(old) != 1:
        raise ValueError(f'Expected exactly one occurrence of {old}')
    return source.replace(old, new)


def prepare(root, output):
    root, output = Path(root).resolve(), Path(output).resolve()
    if output == root or root.is_relative_to(output):
        raise ValueError('Output must not contain the source directory')
    if output.exists():
        raise ValueError('Output already exists; choose a new output directory')
    for folder in (*MEDIA_FOLDERS, 'js'):
        path = root / folder
        if not path.is_dir() or path.is_symlink():
            raise ValueError(f'Missing directory or symbolic link: {folder}')
    extras = [name for name in EXTRA_FILES if (root / name).exists() or (root / name).is_symlink()]
    assets = sorted([root / name for name in (*PUBLIC_FILES, *extras)] +
                    [p for folder in MEDIA_FOLDERS for p in (root / folder).rglob('*')
                     if p.is_file() or p.is_symlink()])
    digest = hashlib.sha256(Path(__file__).read_bytes())
    for path in assets:
        if not path.is_file() or path.is_symlink() or not path.resolve().is_relative_to(root):
            raise ValueError(f'Missing asset or unsafe path: {path.relative_to(root)}')
        digest.update(path.relative_to(root).as_posix().encode() + b'\0' + path.read_bytes() + b'\0')
    if (root / FILE_APP).read_text(encoding='utf-8') != render_file_app(root):
        raise ValueError(f'{FILE_APP} is out of date. Run python scripts/build_file_app.py.')
    version = digest.hexdigest()[:20]
    bundle_prefix = f'assets/{version}/'

    html = require_replacement((root / 'index.html').read_text(encoding='utf-8'), BUILD_MARKER, version)
    for name in DATA_SCRIPTS:
        html = require_replacement(html, f'src="{name}"', f'src="{bundle_prefix}{name}"')
    for name in ('app.js', FILE_APP):
        html = require_replacement(html, f"'{name}'", f"'{bundle_prefix}{name}'")
    html = require_replacement(html, f'data-reference="{HSK_REFERENCE}"',
                               f'data-reference="{bundle_prefix}{HSK_REFERENCE}"')
    for name in VERSIONED_ASSETS:
        html = require_replacement(html, f'href="{name}"', f'href="{name}?v={version}"')

    worker = require_replacement((root / 'sw.js').read_text(encoding='utf-8'), BUILD_MARKER, version)
    worker = require_replacement(worker, JS_MARKER, json.dumps([
        bundle_prefix + name for name in (*DATA_SCRIPTS, *MODULE_FILES)
    ]))
    worker = require_replacement(worker, f"'{HSK_REFERENCE}'", f"'{bundle_prefix}{HSK_REFERENCE}'")

    output.mkdir(parents=True)
    for name in (*VERSIONED_ASSETS, *extras):
        shutil.copyfile(root / name, output / name)
    for name in BUNDLE_FILES:
        destination = output / (bundle_prefix + name)
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(root / name, destination)
    for folder in MEDIA_FOLDERS:
        shutil.copytree(root / folder, output / folder)
    (output / 'index.html').write_text(html, encoding='utf-8', newline='\n')
    (output / 'sw.js').write_text(worker, encoding='utf-8', newline='\n')
    (output / '.nojekyll').touch()
    print(f'Prepared {output.name}; bundle {version}')
    return version


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument('--output-dir', type=Path, default=Path('_site'))
    args = parser.parse_args()
    prepare(args.root, args.output_dir)


if __name__ == '__main__':
    main()

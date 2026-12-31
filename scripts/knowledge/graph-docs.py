#!/usr/bin/env python3
"""Extract canonical Markdown with installed Graphify; verify section/wiki coverage."""
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'graphify-out'
STAMP = OUT / '.handbook-docs.json'


def sources():
    manifest = json.loads((ROOT / '.agents/knowledge/sources.json').read_text())
    return [ROOT / row['path'] for row in manifest['sources'] if row['path'].endswith('.md')]


def headings(path):
    # Use Graphify's own CommonMark heading parser, including fence/frontmatter handling.
    from graphify.sections import _headings
    return _headings(path.read_text().splitlines())


def fingerprint(paths):
    return {str(p.relative_to(ROOT)): hashlib.sha256(p.read_bytes()).hexdigest() for p in paths}


def run(*args):
    result = subprocess.run(['graphify', *args], cwd=ROOT, text=True, capture_output=True)
    if result.returncode:
        raise RuntimeError(f'graphify {args[0]} failed: {result.stderr.strip() or result.stdout.strip()}')
    return result.stdout


def verify(paths):
    count = 0
    for p in paths:
        for line, _, title in headings(p):
            text = run('section', f'{p.relative_to(ROOT)}::{title}', '--max-chars', '100000')
            if f'{p.relative_to(ROOT)}:L{line}' not in text or title not in text:
                raise RuntimeError(f'Section did not resolve correctly: {p.relative_to(ROOT)}#{title}')
            count += 1
    wiki = OUT / 'wiki'
    if not (wiki / 'index.md').exists():
        raise RuntimeError('Missing graphify-out/wiki/index.md; run graph:docs.')
    links = 0
    for p in wiki.rglob('*.md'):
        for target in re.findall(r'(?<!!)\[[^\]]*\]\(([^)]+)\)', p.read_text()):
            url = urlsplit(target.strip('<>'))
            if url.scheme or not url.path:
                continue
            if not (p.parent / unquote(url.path)).exists():
                raise RuntimeError(f'Broken wiki link in {p.relative_to(ROOT)}: {target}')
            links += 1
    # Every canonical page must be represented in wiki navigation/source links.
    text = '\n'.join(p.read_text() for p in wiki.rglob('*.md'))
    for p in paths:
        if str(p.relative_to(ROOT)) not in text:
            raise RuntimeError(f'Canonical page missing from wiki: {p.relative_to(ROOT)}')
    print(f'Verified {count} canonical headings and {links} local wiki links.')


def main():
    paths = sources()
    current = fingerprint(paths)
    if '--check' in sys.argv:
        if not STAMP.exists() or json.loads(STAMP.read_text()) != current:
            raise RuntimeError('Markdown graph missing/stale; read canonical headings directly and run npm run graph:docs.')
        verify(paths)
        return
    from graphify.extract import extract
    from graphify.build import build_merge
    from graphify.paths import write_json_atomic
    from networkx.readwrite import json_graph
    graph = OUT / 'graph.json'
    if not graph.exists():
        raise RuntimeError('Code graph missing; run npm run graph:update:history first.')
    existing = json.loads(graph.read_text())
    fragment = extract(paths, root=ROOT, cache_root=ROOT, parallel=False)
    # Replace all handbook sources, including formerly indexed headings deleted in this edit.
    merged = build_merge([fragment], graph_path=graph, root=ROOT,
                         directed=bool(existing.get('directed', False)))
    # Assign handbook nodes a community so the wiki exporter includes them.
    community = max((d.get('community', -1) for _, d in merged.nodes(data=True) if isinstance(d.get('community'), int)), default=-1) + 1
    canonical = {str(p.relative_to(ROOT)) for p in paths}
    for _, data in merged.nodes(data=True):
        if data.get('source_file') in canonical:
            data['community'] = community
    write_json_atomic(graph, json_graph.node_link_data(merged, edges='links'))
    run('export', 'wiki')
    verify(paths)
    STAMP.write_text(json.dumps(current, indent=2) + '\n')
    print('Refreshed structural Markdown coverage and wiki; no semantic model invoked.')


if __name__ == '__main__':
    try:
        main()
    except (ImportError, RuntimeError, OSError, ValueError) as error:
        print(f'Document graph: {error}', file=sys.stderr)
        sys.exit(1)

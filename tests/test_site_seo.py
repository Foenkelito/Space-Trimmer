#!/usr/bin/env python3
"""Check the static Pages site at its public project URL prefix."""

import json
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urljoin, urlsplit
from xml.etree import ElementTree


ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / 'site'
BASE = 'https://foenkelito.github.io/Space-Trimmer/'
HOME_TITLE = 'Bulk Delete ChatGPT Files on Safari | Space Trimmer'


class Page(HTMLParser):
    def __init__(self, path):
        super().__init__()
        self.metadata = {}
        self.references = []
        self.ids = set()
        self.title = ''
        self.canonical = None
        self.json_ld = []
        self.h1_count = 0
        self.text_target = None
        self.feed(path.read_text(encoding='utf-8'))
        self.close()

    def handle_starttag(self, tag, attributes):
        attrs = dict(attributes)
        if 'id' in attrs:
            assert attrs['id'] not in self.ids, attrs['id']
            self.ids.add(attrs['id'])
        if tag == 'h1':
            self.h1_count += 1
        if tag == 'title':
            self.text_target = 'title'
        if tag == 'script':
            assert attrs.get('type') == 'application/ld+json' and 'src' not in attrs
            self.text_target = 'json_ld'
        if tag == 'meta':
            key = attrs.get('property') or attrs.get('name')
            if key:
                assert key not in self.metadata, key
                self.metadata[key] = attrs['content']
        if tag == 'link' and attrs.get('rel') == 'canonical':
            assert self.canonical is None
            self.canonical = attrs['href']
        if tag in ('a', 'link') and 'href' in attrs:
            self.references.append((attrs['href'], tag == 'a'))
        if tag == 'img':
            assert 'alt' in attrs
            self.references.append((attrs['src'], False))
        if tag == 'source' and 'srcset' in attrs:
            self.references.extend((entry.split()[0], False) for entry in attrs['srcset'].split(','))

    def handle_endtag(self, tag):
        if tag in ('title', 'script'):
            self.text_target = None

    def handle_data(self, data):
        if self.text_target == 'title':
            self.title += data
        if self.text_target == 'json_ld':
            self.json_ld.append(json.loads(data))


pages = {}
for path in SITE.rglob('index.html'):
    relative = path.parent.relative_to(SITE).as_posix()
    url = BASE if relative == '.' else urljoin(BASE, relative + '/')
    pages[url] = Page(path)

titles = set()
descriptions = set()
for url, page in pages.items():
    assert page.canonical == page.metadata['og:url'] == url
    assert page.h1_count == 1, url
    assert page.title.strip() and page.title not in titles, url
    titles.add(page.title)
    description = page.metadata['description']
    assert description.strip() and description not in descriptions, url
    descriptions.add(description)
    assert all(page.metadata.get(prop) for prop in ('og:title', 'og:description', 'og:image', 'og:image:alt', 'twitter:card'))
    assert 'noindex' not in page.metadata.get('robots', '').lower()
    assert page.metadata['og:image'].startswith(BASE)
    for reference, external_allowed in page.references + [(page.metadata['og:image'], False)]:
        target = urlsplit(urljoin(url, reference))
        if target.netloc != urlsplit(BASE).netloc:
            assert external_allowed and target.scheme == 'https', (url, reference)
            continue
        assert target.geturl().startswith(BASE), (url, reference)
        target_url = target._replace(query='', fragment='').geturl()
        if target_url in pages:
            assert not target.fragment or unquote(target.fragment) in pages[target_url].ids, (url, reference)
        else:
            assert (SITE / unquote(target.path.removeprefix(urlsplit(BASE).path))).is_file(), (url, reference)

sitemap = ElementTree.parse(SITE / 'sitemap.xml')
ns = {'sm': 'http://www.sitemaps.org/schemas/sitemap/0.9'}
urls = [node.text for node in sitemap.findall('sm:url/sm:loc', ns)]
assert len(urls) == len(set(urls)) == 5 and set(urls) == pages.keys()
assert not (SITE / 'robots.txt').exists()

home = pages[BASE]
assert home.title == HOME_TITLE
home_links = {urljoin(BASE, link) for link, _ in home.references}
assert pages.keys() - {BASE} <= home_links
agent_url = urljoin(BASE, 'guides/for-ai-agents/')
assert agent_url in pages and agent_url in home_links
assert not any('github.com' in link and 'AGENT_GUIDE.md' in link for link, _ in home.references)
agent = pages[agent_url]
assert {'scope', 'retention', 'safari', 'panel-controls', 'downloads'} <= agent.ids
app, = home.json_ld
assert app['@context'] == 'https://schema.org' and app['@type'] == 'SoftwareApplication'
assert app['url'] == BASE and app['name'] == 'Space Trimmer'
assert app['softwareVersion'] == json.loads((ROOT / 'extension/manifest.json').read_text())['version']
assert app['operatingSystem'] == 'macOS' and 'Safari' in app['softwareRequirements']
assert app['author']['name'] == 'Foenkelito' and app['license'].endswith('/blob/main/LICENSE')
assert app['offers']['price'] == 0
assert not {'review', 'aggregateRating', 'interactionStatistic'} & app.keys()
print('PASS: Pages sitemap, canonical URLs, search metadata, free app schema and internal links')

# Space Trimmer website

Static website for Space Trimmer, with an overview and four file-cleanup guides.
The planned address is https://foenkelito.github.io/Space-Trimmer/. Images and
styles are served locally. The pages need no build step or executable JavaScript.
The Ko-fi link opens an external page; contributions are optional.

## Preview

From the repository root:

```sh
python3 -m http.server 8768 --bind 127.0.0.1 --directory site
```

Open http://127.0.0.1:8768/. Internal links also work under `/Space-Trimmer/` when
the web server maps that prefix to `site/`.

## Safari ZIP availability

The repository is private and no public Safari ZIP is available yet. Keep the
unavailable notice and the GitHub Releases link until the owner approves
publication and the actual release asset has been checked.

After approval:

1. Publish the extension-only package as `Space-Trimmer-0.6.4-Safari.zip`.
2. Download the published asset without signing in. Compare its SHA-256 with both
   the recorded SHA-256 of the verified local package and the published release
   checksum. Confirm that `manifest.json` is at the ZIP root.
3. Check Safari installation against that exact package.
4. Copy the asset's actual download URL into the install button. Only then remove
   the unavailable notice.

GitHub's generated **Source code (zip)** is the full source archive, not the
Safari install package. Until a verified package is available, a trusted local
checkout can supply the `extension/` folder.

## Publish the website after approval

Changing repository visibility, publishing a release and enabling Pages each
require the owner's approval.

The separate **Publish website (manual)** workflow uploads only `site/`. It
does not run on pushes, pull requests or release creation. Its build job requires
`main`, a public repository and the repository variable
`SPACE_TRIMMER_PAGES_APPROVED` set to `true`. A private repository or an unset
approval variable leaves deployment skipped.

After approval, a maintainer can:

1. Make the approved visibility change and configure Pages to use GitHub Actions.
   The workflow does not enable Pages automatically.
2. Set `SPACE_TRIMMER_PAGES_APPROVED=true` in the repository's Actions variables.
3. Open **Actions → Publish website (manual) → Run workflow**, select `main`,
   and dispatch the approved publication. Any `github-pages` environment review
   rules still apply.
4. Check the deployment result and public URL, then reset the approval variable
   to `false` until another publication is approved.

The package check rejects links, hidden paths other than `.nojekyll`, and
unexpected file types. Keep private reports, screenshots, builds and signing
material outside `site/`. See [GitHub's custom workflow guide](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages).

Before deployment, check the homepage, all four guides, images and links under
the project prefix. Keep canonical URLs, sharing URLs and the sitemap aligned
with the actual public address. Documentation links currently target `main`;
a published release tag can provide version-specific links later.

After deployment, open the homepage, each guide, the sitemap and image URLs
without signing in. Check that the navigation stays under `/Space-Trimmer/`, the
page titles and canonical URLs match, and no private source or reports
are reachable through the website artifact. Release publication and a verified
Safari ZIP remain separate checks.

## Google Search Console after publication

### Verify the site

Add this **URL-prefix** property in
[Google Search Console](https://search.google.com/search-console/):

```text
https://foenkelito.github.io/Space-Trimmer/
```

A URL-prefix property covers the project path. A Domain property requires DNS
verification and cannot be limited to this subdirectory.
See [Google's property setup instructions](https://support.google.com/webmasters/answer/34592?hl=en).

Use a verification method Search Console offers:

- **HTML file:** place Google's verification file unchanged in `site/`, deploy
  it and check that its required public URL works without signing in.
- **HTML tag:** put Google's supplied `google-site-verification` tag in the
  homepage `<head>`, deploy it and check the page source.

Select **Verify** and keep the file or tag in later deployments. Use the actual
value from Search Console. See
[Google's verification instructions](https://support.google.com/webmasters/answer/9008080?hl=en).

### Submit the sitemap

After deployment, check:

```text
https://foenkelito.github.io/Space-Trimmer/sitemap.xml
```

The sitemap lists the homepage and four guides, using their canonical URLs with
trailing slashes. Keep it synchronized when pages change. In Search Console,
open **Sitemaps**, submit that URL and review any errors. Submission does not
guarantee indexing. See [Google's sitemap guide](https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap).

Use **URL Inspection** to check the live homepage and guides, then request
indexing if appropriate. Review the Page indexing report later. See
[Google's URL Inspection instructions](https://support.google.com/webmasters/answer/9012289?hl=en).

### Check search metadata

Check the homepage’s `SoftwareApplication` details with the [Schema.org validator](https://validator.schema.org/).
Google's software-app rich result requires a genuine rating or review; ordinary
markup validation alone does not establish eligibility. See
[Google's software-app requirements](https://developers.google.com/search/docs/appearance/structured-data/software-app).

Keep `/Space-Trimmer/` in submitted URLs. Robots rules belong at the host root,
not inside this project subdirectory; check host-level rules if crawling fails.
See [Google's robots.txt guidance](https://developers.google.com/crawling/docs/robots-txt/create-robots-txt).

## Guides and images

The [AI-agent guide](guides/for-ai-agents/) covers settings, plan review,
confirmation and reports. The other guides explain bulk selection, storage
limits and last recorded activity. Keep their control names and examples aligned
with the shipped interface.

Product images use synthetic files. The homepage selects WebP when supported,
with JPEG as a fallback; the JPEG also supplies sharing previews. The example
uses keep 50, seven days of age protection and one batch of five files. It does
not show a live account or prove that a cleanup completed.

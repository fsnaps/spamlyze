# Outreach prospects

Finds young affiliate sites that publish many pages fast, and writes one plain text email per site.
Nothing is sent: emails are sent by hand, one per day for the test.

## Run

```bash
# From a list of domains (one per line)
npm run prospects -- --domains domains.txt

# Or from DataForSEO: domains registered in the last 12 months that already rank on 200+ queries
DATAFORSEO_LOGIN=... DATAFORSEO_PASSWORD=... npm run prospects -- --dataforseo 200 --tld com
```

Options: `--out prospects` (folder, git-ignored), `--max-age-months 12`, `--min-pages 300`, `--concurrency 4`.

The script must run where the network reaches any website (your computer), not from a restricted sandbox.

## What it checks

1. Registration date (RDAP, rdap.org).
2. Page count from the sitemaps (category, tag, author and media sitemaps excluded), and pages per day since registration.
3. Affiliate signals on the homepage, 3 articles and the contact/about/privacy pages: Amazon `tag=`, affiliate disclosure, `/go/` links, `rel="sponsored"`, affiliate networks.
4. An email address published on the site (mailto, text, Cloudflare-protected). Generic addresses on the site's domain first.
5. Germany and Austria (`.de`, `.at`, German pages) are skipped: B2B cold email needs prior consent there.

## Output

- `prospects-YYYY-MM-DD.csv`: every domain, kept or not, with the reason.
- `mails-YYYY-MM-DD.txt`: the ready email for each kept site.
- `contacted.txt` (you keep it): one domain per line. These are never proposed again.

`npm run test:prospects` runs the script offline against fake sites.

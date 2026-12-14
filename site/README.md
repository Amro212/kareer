# Kareer public website

React + Vite multi-page static site, deployed to GitHub Pages at `https://kareer.itsamro.me/`.
Website dependencies are independent of the extension package.

```sh
npm ci --prefix site
npm run dev --prefix site
npm run build --prefix site
npm run typecheck --prefix site
npm run preview --prefix site -- --host 127.0.0.1 --port 4177
```

Production output is `site-dist/`. The build prerenders home, setup, pricing, compatibility, the Simplify comparison,
the tailoring guide, the ATS Resume Checker, privacy, security, terms and the 404 page. Vite copies `robots.txt`,
`sitemap.xml` and `llms.txt` from `public/`. The build generates `pricing.md` from the
same plan and request-cost data used by the pricing page. The build preserves the
custom domain, verification file, and version metadata. **Deploy website**
uploads `site-dist/` to GitHub Pages on relevant pushes to `master` and on
manual runs. The setup page links to both browser stores and documents how to
build Kareer locally. The separate **Prepare store packages** workflow builds
submissions for the Chrome Web Store and Mozilla Add-ons.

Website-changing pull requests from this repository get a Cloudflare Pages preview
at `https://pr-<number>.kareer-preview.pages.dev`. The **Deploy Cloudflare preview**
job uploads the validated site artifact and links both the PR alias and the
specific deployment in its summary. Fork pull requests still build and retain the
downloadable Actions artifact.

The `cloudflare-preview` GitHub environment needs a
`CLOUDFLARE_PAGES_API_TOKEN` secret with Cloudflare Pages Edit on the account
that owns `kareer-preview`. The Pages project's production branch is `master`.
The workflow only sends `pr-<number>` preview deployments to that project.

Focused checks (Playwright uses the root repository's existing test dependency):

```sh
node --test tests/unit/site-build.test.js
npm run test:checker --prefix site
npx playwright test --config tests/site/playwright.config.js
```

The demo is deterministic fictional data. It never accepts applicant details, calls
AI, submits forms, or asks for credentials. The existing 14-section privacy policy
is retained in `src/privacy-content.json`; update it deliberately rather than
regenerating it from the rendered page.

## Cojeev sources

Button, Tabs, Tooltip, Motion Presence/Surface, Spinner, Text Reveal, Icon, Badge,
Switch, Accordion and Progress come from the public [Cojeev registry](https://cojeev.com/ui/docs/).
Icon's full Lucide pack (`lucide-icon-data.ts`) is a lazy chunk only fetched for names
outside the authored set; the site uses authored names only. Their actual transitive
imports are in `src/lib/`, with component styles in `src/styles/cojeev/`.
`src/lib/cojeev/PROVENANCE.json` records source URLs and upstream content hashes.
The registry's embedded font data was extracted to local WOFF2 files; the font
CSS only changes those URLs. MIT notices and the font OFL licenses are retained.

`src/main.tsx` applies the user-selected subtle/comet settings. The library's
settings persist only presentation preferences on this public website, independently
of extension storage. Reduced-motion preferences override animation.

`src/components/autofill-demo.tsx` scripts the hero run (23 fictional fields, row
matching and creation, one unresolved field resolved by a second pass) and
`src/components/document-studio.tsx` swaps tailored documents per fictional posting.
Cojeev provides presence transitions, buttons, tabs, badges, switches, progress,
and their interaction motion. `ScrollReveal` composes its MotionSurface and visibility
handling for one-time entrances.

The homepage heading, definition and setup links are visible before hydration.
The demo and other sections that opt into a scroll entrance respect reduced motion.
Keyboard focus settles a pending entrance immediately.

## ATS Resume Checker

The checker uses an independent Vite entry on `/tools/ats-resume-checker/` with the
shared Cojeev shell. PDF.js and zip.js load only after a matching file is selected.
Once the reader is ready, the file can be checked offline in the same tab. Inputs
and reports are kept in tab memory. The report cites the extracted lines behind
the findings, and coverage measures recognized skills in English postings.
Switching between a file and pasted text preserves both drafts until Clear.
The evidence filters distinguish missing skills from matching lines. Review
the original wording for unscored alternatives, credentials and experience
duration. Coverage measures mentions and cannot predict hiring decisions.

The versioned vocabulary records ESCO skill URIs and O*NET-SOC source occupation
codes where applicable. When revising the vocabulary or coverage rules, run the
32-pair synthetic corpus and review the four holdout cases across tech, business,
healthcare and trades. The unit checks also exercise vocabulary spellings in
both directions, mixed priorities, negation and wrapped evidence. The focused
Playwright spec checks generated PDF and DOCX files against the production build.

After the checker is live, inspect its canonical URL in Search Console and
confirm the sitemap includes it. At 30, 60 and 90 days from publication, export
page-filtered organic impressions and clicks. In the store dashboards, filter
referrals or downloads by `utm_campaign=ats-resume-checker` where available.
Record Chrome listing visits separately from installs unless install attribution
is available. Record unavailable attribution as such. The checker sends no
client-side analytics events.

## Search visibility checks

Before publishing SEO changes, export the previous 28 days from Google Search
Console, Bing Webmaster Tools, Chrome Web Store, and Mozilla Add-ons wherever
access is available. Inspect index and canonical status for the homepage, setup,
and pricing. Record organic clicks, impressions, and store installs. Include
store referral attribution only where the dashboards expose it.

For an AI search baseline, run each prompt below three times in separate sessions
on Google AI Overviews, ChatGPT Search, and Perplexity. Use a consistent English
locale. Record the date, platform, whether an AI answer appeared, the cited URLs,
whether Kareer was mentioned or recommended, and any factual errors. Keep missing
answers and inaccessible runs visible in the sample counts.

| Topic | Prompt |
| --- | --- |
| Autofill | How can I autofill job application forms from a saved profile? |
| Chrome | Which Chrome extensions autofill job applications for free? |
| Firefox | What is a good Firefox extension for job application autofill? |
| Workday | Which extensions can fill Workday work history and education? |
| Greenhouse | Can a browser extension fill a Greenhouse application and attach my résumé? |
| Other platforms | Which job application autofill tools work on Lever, Ashby, and SmartRecruiters? |
| Privacy | Where does Kareer store my profile and what is sent when I use AI? |
| Submission | Can I review answers before Kareer submits a job application? |
| Pricing | Is Kareer free, and how much do its AI credits cost? |
| Documents | How do I tailor a résumé and cover letter to the same job in Kareer? |
| Simplify | What are alternatives to Simplify Copilot for local job application autofill? |
| SpeedyApply | How do Kareer and SpeedyApply compare for autofill in Firefox? |

After a successful Pages deploy, check live URL statuses, redirects, canonicals,
and search crawler access. Submit the sitemap and inspect the changed URLs in
Google and Bing, including `/compare/simplify-alternative/`. Search Console URL
Inspection applies to the owned Kareer site. Track the Chrome listing separately
with store impressions and branded Google Search checks. Measure mobile home, setup, and pricing under the same conditions
as the baseline. At 30, 60, and 90 days, compare search and install trends and
repeat the AI prompts. Correct any inaccurate claims on their canonical page and
check public store and GitHub descriptions for agreement.

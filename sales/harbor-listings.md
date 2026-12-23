# Extra Harbor listings

Harbor seller profile: https://harbormarket.ai/seller/google:118062936635269155207

## Live listings

| Listing | Price | Delivery | Link |
| --- | --- | --- | --- |
| Test automation setup for APIs and web apps | €180 | 5 days | https://harbormarket.ai/listing/266200b6-045b-4624-8945-b7617fd061e1 |
| Jira and Zephyr reporting setup for your test runs | €120 | 3 days | https://harbormarket.ai/listing/7fa0b243-9e6e-4c43-b417-071b8a24e22a |
| ProbePilot starter: ready-to-run API and web test templates | €20 | 1 day | https://harbormarket.ai/listing/10256950-9f60-477e-8a5b-ae3a43ca4bba |

The copy below is kept so you can edit the listings later.

Harbor takes 2.5% from the seller on settled deals. Delivery days and price are on the listing form. Seller type: private. Category: development.

## Listing 2 – Jira and Zephyr reporting setup (live)

- **Title:** Jira and Zephyr reporting setup for your test runs
- **Kind:** Service
- **Category:** development
- **Price:** €120
- **Delivery:** 3 days

**Description**

Your tests run, but the results live in a log file. I will connect them to Jira and Zephyr Scale so your team sees pass/fail status in the tools it already uses.

What you get:

- A small runner or script for your existing test results (or new API checks with ProbePilot, my open-source tool).
- Jira Cloud: one bug for each new failure, with test steps, expected result and observed result. A second failure of the same test adds a comment to the open bug instead of a new ticket.
- Zephyr Scale Cloud: a test cycle for each run, with Pass, Fail and Not Executed results.
- A dry run first, so you can check the payloads before anything is sent.
- A short handover note with the environment variables and how to run it.

How it works:

1. You give me a Jira Cloud project key, a Zephyr project key, and a test service account for each (or a token with the smallest permissions).
2. I run a dry run with your sample results and send you the exact bug and cycle payloads.
3. You approve. I turn on the live run and send you the first test cycle link.

Good to know:

- Supports Jira Cloud and Zephyr Scale Cloud only. Not Jira Data Center or Zephyr Squad.
- I test only systems you own or have permission to use.
- Tokens go in your secret store or CI secrets, never in the code.

## Listing 3 – ProbePilot starter templates (live)

- **Title:** ProbePilot starter: ready-to-run API and web test templates
- **Kind:** Service
- **Category:** development
- **Price:** €20
- **Delivery:** 1 day

**Description**

A small starter pack for your own test automation, built on ProbePilot (my open-source MIT tool).

What you get:

- A working config file with 3 sample suites: smoke, regression, nightly.
- 5 API test templates (health check, login success, login failure, protected list, search).
- 2 Playwright web templates (login flow, search and screenshot).
- One SQL check template with parameterised query.
- A GitHub Actions workflow that runs the suite and uploads reports.
- Notes to point the config at your own staging URL.

Good for: small teams and solo developers who want a tested starting point in under a day instead of reading docs for a week.

Good to know:

- You need Node.js 22.13 or newer.
- Works with staging URLs you own or may test.
- The same starter is in the public repo under examples/. This offer adds setup notes and help to adapt it to your site. Ask first if you want the free version.

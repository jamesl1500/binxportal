# Getting the first ten studios

**Goal:** ten studios that have each had a real client approve something.
Signups on their own don't count. Track it at `/admin/funnel`, in the row
"Had a client approve something".

**Who:** design and branding studios of two to ten people who show clients
options (logos, packaging, websites) and have a project running now.

## Every weekday, about an hour

1. Find ten studios. Good places: Dribbble and Behance teams, Clutch's
   branding lists for one city, LinkedIn, local design associations.
2. Look at one recent project each. If nothing catches your eye, skip them.
3. Send ten messages from your own account. Don't use a bulk sender.
4. Answer yesterday's replies first. Offer a 15-minute call or the demo.
5. Log each one: studio, person, date, reply, next step.

Expect most people not to answer. After 50 messages, look at the replies: if
almost nobody responds, change the message before sending more.

### Rules for cold email

In the US, a sales email needs a truthful subject line, your postal address
and a way to opt out that you honour. The UK, EU and Canada are stricter,
and often want consent first. Check the rules before emailing people there.

## Messages

Change the parts in brackets. Send them only when the first line is true.

**First message**

> Subject: how [Studio] gets sign-off
>
> Hi [Name],
>
> I liked the [project] work, especially [one specific thing].
>
> I'm building Binx, a tool that gets design studios a clear yes from
> clients. You send a link, they approve or ask for changes without an
> account, and the answer stays tied to the version they saw.
>
> How do your clients approve work today? If it's mostly email, I'd love
> your opinion on this one-minute demo, no signup:
> https://www.binxportal.com/demo?utm_source=outreach
>
> [Your name]
> [Postal address]. Reply "no thanks" and I won't write again.

**Short version, for LinkedIn or Instagram**

> Hi [Name], the [project] identity is lovely, especially [one thing]. Quick
> question from someone building a tool for studios: how do your clients
> approve work today? Email, calls, something else?

**One follow-up, four or five days later. Then stop.**

> Hi [Name], one more try and then I'll leave you be. I'm looking for ten
> studios to use Binx on a real project, free for six months, and I'll set it
> up with you. Worth a look?
> https://www.binxportal.com/founding-studios?utm_source=outreach

**When they say yes**

> Great. Which project is next in front of a client? If you send me the
> client's name and the two or three options you're showing, we can have it
> ready to send in a 15-minute call. When suits you this week?

**After their first client approval**

> I saw [client] approved [item]. What was the most annoying part of getting
> there?

**Asking for a testimonial, only once it has helped**

> Would you write a sentence or two about using Binx, good and bad? I'd put it
> on the site with your name, and say you had the plan free. If you'd rather
> not, that's completely fine.

## Granting the founding offer

1. The studio signs up on the Free plan.
2. In the admin console, open their agency and grant a **Starter** trial of
   **183 days**, with the reason "Founding studio".
3. It needs no card, and drops back to Free when it ends.
4. Once all ten places are taken, set `open` to `false` in
   `apps/binx-web/src/lib/founding.ts`. The page, homepage band, footer link
   and sitemap entry all go.

## Listings

Add Binx to G2, Capterra, GetApp and Product Hunt. Never offer anything in
return for a good review.

- **One line:** Client approvals, portal, proposals and invoices for small
  design studios.
- **Short:** Binx gets design studios a clear yes from clients. Send designs
  for approval by link, with no client account needed, and keep every answer
  tied to the version they saw. It also covers a branded client portal,
  e-signed proposals and invoices paid online.
- **Categories to look for:** online proofing, client portal, proposal.
- **Price:** free plan, then $49, $149 and $399 a month. 14-day trial, no card.
- **Pictures:** `apps/binx-web/public/marketing/`, starting with
  `approvals.webp`.

Then write to the authors of articles such as "best design approval tools"
and offer the demo. Ask to be considered, and don't pay for placement
without a disclosure.

## Search

1. In Google Search Console, check that the site is verified and submit
   `https://www.binxportal.com/sitemap.xml`.
2. After each launch, use URL inspection to ask for indexing of `/`, `/demo`,
   `/client-approvals`, the three `/templates/` pages and the three new
   `/alternatives/` pages.
3. Once a month, see which searches show the site and improve those pages
   first. New pages usually take months to rank, so outreach comes first.
4. Every three months, re-read the competitors' pricing pages and update
   `apps/binx-web/src/lib/comparisons.ts`, including the `checked` date.

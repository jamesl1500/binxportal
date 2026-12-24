# Journeys

End-to-end specs that follow one person through a whole job, across pages,
emails and the client portal. The other specs in `e2e/` check single features.

## Staff journeys

| Spec | Journey |
| --- | --- |
| `client-onboarding.spec.ts` | Create a client, brand the portal, invite the contact, who signs up and enters the portal. Edit, archive and restore the client. |
| `invoicing.spec.ts` | Draft, edit, issue, part-pay and settle an invoice, checking the staff and portal sides. Void one, delete a draft. Run, pause and delete a monthly retainer. |
| `project-lifecycle.spec.ts` | Start a project from the client page, work the board, log time, bill it, upload a file. The client sees progress but no rates. |
| `team-and-permissions.spec.ts` | Invite a teammate, who joins from onboarding as an admin. A member does daily work but is not offered what the API refuses. |
| `plan-upgrade.spec.ts` | Pay for a Binx plan through Stripe: back out, a declined card, two tabs, the trial discount, cancelling. Opt-in, see below. |

## Client journeys

These follow the client's contact through the portal. The agency's side
appears only to set things up or to check what the client did.

| Spec | Journey |
| --- | --- |
| `client-first-visit.spec.ts` | Take the portal tour and work through the getting-started checklist. Meet the team. Sign out, reset a forgotten password and sign back in. |
| `client-proposals.spec.ts` | Review a proposal, sign it and get the signed record by email, on a certificate page and as a PDF. Decline a second proposal with a reason the agency sees. |
| `client-project.spec.ts` | Answer a kickoff questionnaire. On the project canvas, request changes with a note, comment on a card, approve the revised card and add an idea. |
| `client-keeping-in-touch.spec.ts` | Book a meeting and cancel it, then have the agency cancel one (the client is emailed). Reply to a message from the agency. Send feedback about the portal to Binx. |
| `client-access.spec.ts` | Share accounts the agency asked for by following the steps in the portal, without a password. One is sent back and tried again. Remove access when asked. |
| `client-files.spec.ts` | Send a large video, a photo and a document to a project, moving around the portal while they upload and through a dropped connection. The team is told once and plays the video. Remove one again. |

## Auth journeys

Getting in, staying in, getting back in and being kept out, for each side.
Unlike the others these change passwords and end sessions, so every test uses
a new account of its own and never signs out a shared seeded login.
`lapseAccessToken` in `helpers.ts` drops the 30-minute access token, so the
next page load shows whether the session behind it is still alive.

| Spec | Journeys |
| --- | --- |
| `staff-auth.spec.ts` | Sign up, verify (with a resend) and open an agency. "Remember me", silent renewal and sign-out. Reset a forgotten password. Change password and email, then delete the account. Join a second agency by invite. |
| `client-auth.spec.ts` | Sign up from an invite after losing the verification email. Switch accounts on someone else's invite. Sessions, sign-out and resets across devices. Change their password and email from the portal. Be removed by the agency and invited back. |

Staff sign-ups open agencies named "Larkspur Studio …", which the seed removes
on the next run.

They run in their own seeded agency, **Cedar Works** (Scale plan; see
`DEMO.journeys` in `../fixtures.ts`). Each run seeds it again, so data the
specs create there is removed next time.

## Running

1. Start the API with `RATE_LIMIT_ENABLED=false` (the specs sign up several
   people), `SES_FROM_EMAIL=` (so nothing is really emailed) and
   `EMAIL_OUTBOX_DIR` set to a folder.
2. Start the web app against that API.
3. From `apps/binx-web`, with the same `EMAIL_OUTBOX_DIR`:

   ```sh
   npx playwright test e2e/journeys --project=desktop-chromium
   ```

For servers on other ports, set `E2E_BASE_URL` and `E2E_API_URL`, and point the
API's `FRONTEND_URL` at the web app so emailed links work.

## Paying by card

The invoicing journey pays through Stripe Checkout only if Cedar Works has a
Stripe test account that can take charges. Otherwise it records the payment by
hand and adds an annotation to the test report.

To turn card payment on, set `E2E_STRIPE_CONNECT_ACCOUNT_ID` (in the
environment or `apps/binx-api/.env`) to a connected test account that has
finished Stripe's hosted onboarding. A person has to complete that onboarding:
it includes a CAPTCHA and accepting Stripe's terms. Use test mode only.

## Paying for a plan

`plan-upgrade.spec.ts` pays through real Stripe Checkout in test mode, so it's
skipped unless `E2E_STRIPE_PLANS=1`. It also needs:

- the API running with Binx's Stripe **test** key and plan price ids
- webhooks forwarded to that API, with the secret `stripe listen` prints set as
  the API's `STRIPE_WEBHOOK_SECRET`:

  ```sh
  stripe listen --api-key "$STRIPE_SECRET_KEY" \
    --events checkout.session.completed,customer.subscription.updated,customer.subscription.deleted,invoice.payment_failed \
    --forward-to localhost:8000/webhooks/stripe/platform
  ```

Pass the key explicitly: the CLI may be signed in to a different account. Each
run leaves test customers and subscriptions called "Larkspur Studio …" behind.

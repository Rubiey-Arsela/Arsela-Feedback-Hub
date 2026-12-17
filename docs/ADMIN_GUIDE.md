# Admin guide

Admins (at launch: Rubiey Suhaimi and Keith Symondson) can see and manage every ticket in every company and application, and can configure everything below. Open **Admin** in the top bar.

## Applications

- **Primary owner**: receives new tickets for triage and is emailed when one arrives.
- **Secondary owner**: receives a ticket when a coordinator or admin uses **Hand off to secondary**. New tickets also go to the secondary automatically if the primary is deactivated or has no access to that company.
- If neither owner can receive a ticket, it appears in **Unassigned triage** (a dashboard tile and queue view only admins see).
- Owners must be two different people. Owners also need an access grant for each company they handle; ownership alone does not give access.
- Ownership never limits an admin's access.
- **Deactivate** stops new reports for an app. Existing tickets and history are kept.
- **GitHub repository**: connect one approved repository per app, test it, or disconnect it. Disconnecting keeps the links already stored on tickets.

## Companies

Add, rename or deactivate companies. The matrix sets which applications each company uses. Unticking a box stops new reports for that combination; existing tickets are kept.

## Users and access

1. **Invite**: enter the work email. No email is sent; tell the person to sign in with their work account. The account is activated on their first sign-in, and only if the provider confirms the exact email as verified.
2. **Grant access**: tick companies, applications and roles, then **Grant access**. One row is created for every combination.

| Role | Can do (within the granted company + app) |
| --- | --- |
| Reporter | Log feedback; comment on and add screenshots to their own reports |
| Developer | Be assigned; start work; submit for testing |
| Tester | Record test results on tickets where they are the nominated tester |
| Coordinator | Triage (priority, developer, tester, target date), close, reopen, hand off, GitHub create/link |
| Viewer | Read only |

One person can hold several roles. A shared support person gets grants for several companies.

- **Make admin / Remove admin**: you cannot remove your own admin access.
- **Deactivate**: signs the person out at once and blocks sign-in. Their tickets and history are kept.
- **Reset sign-in link**: use when someone's identity changes (e.g. a new email address at the provider). They re-verify on their next sign-in.

## Tickets

Admins can **archive** a ticket entered in error, with a reason. Archived tickets disappear from queues, counts and other users' direct links. Admins can still open them.

## Settings

App name, logos, favicon, screenshot limit (proposed default 10) and maximum size (provisional 2 MB). Short video is pending approval and not enabled.

## Email log and audit

- **Email log** shows every notification: recipient, status, attempts and errors.
- **Audit** shows every admin change.

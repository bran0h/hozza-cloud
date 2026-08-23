# Email templates

Paste these into **Supabase → Authentication → Emails**, one per template type:

| File                  | Supabase template |
| --------------------- | ----------------- |
| `confirm-signup.html` | Confirm signup    |
| `reset-password.html` | Reset password    |
| `magic-link.html`     | Magic Link        |
| `invite.html`         | Invite user       |

## Before they work

**Add the redirect URLs.** Authentication → URL Configuration → Redirect URLs:

```
https://cloud.hozza.dev/confirm
https://cloud.hozza.dev/reset-password
http://localhost:3000/confirm
http://localhost:3000/reset-password
```

`{{ .ConfirmationURL }}` is rejected if its destination is not on that list, and
the reset link silently fails rather than erroring visibly.

**Point Supabase at your own SMTP.** Its built-in sender is rate limited to a
handful of emails per hour and comes from a shared domain that lands in spam.
Project Settings → Auth → SMTP, with the same Namecheap mailbox the app uses:

```
Host      mail.privateemail.com
Port      465        (or 587 — Supabase asks for the port, pick one and match it)
Username  the full mailbox address
Password  that mailbox's password
Sender    the same address; hosted SMTP refuses a From it did not authenticate
```

The app's own share notifications use `NUXT_SMTP_*` and are configured
separately — Supabase only ever sends auth email.

## Variables

`{{ .ConfirmationURL }}` · `{{ .Token }}` (6-digit OTP) · `{{ .TokenHash }}` ·
`{{ .SiteURL }}` · `{{ .Email }}` · `{{ .RedirectTo }}`

## Why they look the way they do

Tables and inline styles throughout. Outlook ignores flex and grid, and Gmail
strips `<style>` blocks from the head — anything not inlined is a suggestion
rather than a rule. The hidden `<span>` at the top is the preheader: the grey
text an inbox shows beside the subject line, which otherwise gets filled with
whatever markup comes first.

Each one states plainly what to do if you did not request it. That is the line
people actually look for when an unexpected auth email arrives.

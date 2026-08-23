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

**Check the sender.** Supabase's built-in SMTP is rate limited to a handful of
emails per hour and sends from a shared domain that lands in spam. Configure
your own SMTP under Project Settings → Auth before relying on any of this.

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

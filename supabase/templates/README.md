# XS Gym auth emails

Copied from XS Salon (abzops/xs-saloon, 22 Dec 2026) and changed for XS Gym.
These files are the source of truth; paste each one into
Supabase > Authentication > Emails > Templates (project xs-gym).

| Supabase template | File | Subject |
|---|---|---|
| Confirm sign up | confirm-signup.html | Confirm your XS Gym email |
| Invite user | invite.html | You’re invited to XS Gym |
| Magic link | magic-link.html | Your XS Gym sign-in link |
| Change email address | change-email.html | Confirm your new XS Gym email |
| Reset password | reset-password.html | Reset your XS Gym password |

SMTP (Supabase > Authentication > Emails > SMTP Settings): sender noreply@xelorsoft.com,
name XS Gym, host smtp.resend.com, port 465, username resend. The password is a Resend
API key (Sending access, xelorsoft.com only) that Abhinand creates and pastes straight
into Supabase. Never put it in chat, docs or files. All Xelorsoft products share the
Resend free limit (100 emails a day, 3,000 a month).

# Security policy

ID-EBP holds member accounts and the contact details of people who manage listings, so security reports are taken seriously. Thank you for helping to keep the directory safe.

## Reporting a vulnerability

**Please do not open a public issue for a security problem.** A public issue tells everyone about the problem before it can be fixed.

Report it privately instead, in either of these ways:

1. On GitHub, open the **Security** tab of this repository and choose **Report a vulnerability**.
2. Email **hello@thinkingaboutpolicing.org** with "ID-EBP security" in the subject line.

Please include:

- what the problem is and where it is (a page address, an API route or a file);
- the steps needed to reproduce it;
- what an attacker could do with it;
- how you would like to be credited, if at all.

Do not send passwords, personal data or a copy of anything you were able to reach. A description is enough.

## What to expect

ID-EBP is run by one person in their spare time, so replies are not instant, but every report is read.

- You should normally receive an acknowledgement within a week.
- You will be told whether the report is accepted and what will be done about it.
- Once a fix is live you will be told, and credited if you wish.

Please give reasonable time for a fix before you publish any details.

## What is in scope

- The website at `www.id-ebp.org` and its API.
- The code in this repository, including the database migrations and the Edge Functions.

## Testing rules

Good-faith research is welcome. Please keep to these rules:

- Use only accounts and listings that you created yourself.
- Do not read, change or delete other people's data. If you gain access to it by accident, stop and report it.
- Do not run denial-of-service tests, automated scans that send heavy traffic, or tests that send large numbers of emails.
- Do not use social engineering or phishing against the editor, members or listed organisations.
- Do not test other people's services that ID-EBP links to or relies on.

Research that keeps to these rules is welcome and will be treated as done in good faith.

## Not security problems

These are welcome as ordinary issues or by email, but they are not vulnerabilities:

- an incorrect or out-of-date listing;
- a broken link to an external source;
- a request to claim, correct or remove a listing.

## Supported versions

Only the live website and the `main` branch are supported. There are no older releases to patch.

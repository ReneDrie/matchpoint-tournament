# Tasks

## 1. Retention job

- [ ] 1.1 `bin/retention.php` with dry-run, participant anonymisation and audit; verify integration tests at 89 and 91 days and public bracket intact
- [ ] 1.2 Related-record anonymisation (waitlist, email log, invitations, audit IPs/emails); verify tests
- [ ] 1.3 Credential purge; verify test with expired rows
- [ ] 1.4 Retention status line in settings; verify browser check
- [ ] 1.5 Document cron entries in `docs/DEPLOYMENT_TRANSIP.md`; update `IMPLEMENTATION_STATUS.md` section 5 "Privacyretentie"

## 2. Audit IPs

- [ ] 2.1 Rolling 90-day IP removal in the retention job; verify a test with a 91-day-old and an 89-day-old entry

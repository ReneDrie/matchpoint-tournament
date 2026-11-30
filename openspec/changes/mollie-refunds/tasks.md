# Tasks

## 1. Refunds

- [ ] 1.1 Migration (next free number) `refunds` table; mirror in `schema.sql`; verify migration test
- [ ] 1.2 Gateway refund support incl. fake provider; verify unit test
- [ ] 1.3 Refund endpoint, webhook handling, email and audit; verify integration tests incl. Host 403 and over-refund 422
- [ ] 1.4 CRM refund dialog and `refund_required` list; remove free `refunded` status option; verify browser check
- [ ] 1.5 Update `docs/IMPLEMENTATION_STATUS.md` section 2

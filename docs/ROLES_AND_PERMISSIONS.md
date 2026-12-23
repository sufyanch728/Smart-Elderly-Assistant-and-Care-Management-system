# User Roles & Permissions Matrix

All permissions are enforced **server-side** in Express (`auth` → `roles(...)` → ownership helpers in `backend/src/shared.js`). UI hiding is strictly for user experience.

| Capability | Elderly | Family | Caregiver | Coordinator | Admin |
|---|:---:|:---:|:---:|:---:|:---:|
| Manage own elderly profile | ✓ | Linked only | ✗ | ✓ | ✓ |
| Create assistance requests | ✓ | Linked only | ✗ | ✓ | ✓ |
| Assign/reassign requests & emergencies | ✗ | ✗ | ✗ | ✓ | ✓ |
| Accept/decline assigned tasks & emergencies | ✗ | ✗ | Assigned only | ✓ | ✓ |
| Record medication taken/skipped | ✓ | Linked only | Assigned only | ✓ | ✓ |
| Press SOS Emergency | ✓ | Linked only | ✗ | ✓ | ✓ |
| Acknowledge / escalate / close emergencies | ✗ | ✗ | ✗ | ✓ | ✓ |
| Resolve emergencies | ✗ | Linked only | Assigned only | ✓ | ✓ |
| Submit & track complaints | ✓ | Linked only | ✗ | ✓ | ✓ |
| View internal complaint investigation notes | ✗ | ✗ | ✗ | ✓ | ✓ |
| Run reminder scheduler / escalation checks | ✗ | ✗ | ✗ | ✓ | ✓ |
| Manage escalation rules | ✗ | ✗ | ✗ | Read only | ✓ |
| Retry failed notification emails | ✗ | ✗ | ✗ | ✓ | ✓ |
| View operational analytics & reports | ✗ | ✗ | ✗ | ✓ | ✓ |
| Export `care_operations`, `emergencies`, `complaints`, `caregiver_performance`, `monthly_summary` | ✗ | ✗ | ✗ | ✓ | ✓ |
| Export `users` directory (PII) | ✗ | ✗ | ✗ | ✗ | ✓ |
| Manage users, roles, approvals & settings | ✗ | ✗ | ✗ | Read users | ✓ |
| View audit logs | ✗ | ✗ | ✗ | ✓ | ✓ |

## Security Notes
- Caregivers never see unrelated elderly profiles, unassigned emergencies, or any complaints.
- Family members must be explicitly linked via `family_members.user_id`.
- Internal complaint investigation notes are stripped server-side for non-staff roles and excluded from complaint exports.
- Administrators cannot demote or suspend themselves, and the last active admin cannot be removed.

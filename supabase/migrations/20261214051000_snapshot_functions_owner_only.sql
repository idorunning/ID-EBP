-- Follow-up to 20261214043000: private helper functions are not callable by client roles, including
-- service_role (project convention, checked by tests/database/access.test.mjs). Snapshots are taken by
-- the database owner (SQL editor, migrations, Claude sessions).
revoke execute on function private.snapshot_before_change(text[], text, text, integer) from service_role;
revoke execute on function private.verify_snapshot(bigint) from service_role;

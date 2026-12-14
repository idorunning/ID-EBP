#!/usr/bin/env python3
"""Load a decrypted ID-EBP backup (JSON Lines) into a Postgres database and check the row counts.

Usage:
  python3 restore-backup.py backup.jsonl --db postgresql://user:pass@host:5432/dbname [options]

Options:
  --schema-file out.sql   write the backup's database code (DDL) to a file
  --apply-schema          run that DDL first (best effort; errors are listed, not fatal). Use this to
                          rebuild a fresh Supabase project. Without it, each table is created from the
                          column types stored in the backup (types the target lacks become text), which
                          is enough to inspect or copy data back.
  --tables a.b,c.d        only these tables
  --into-schema-prefix p  load table x.y into schema p_x (keeps restored copies apart from live tables)

Needs psql on PATH. Never point this at the live database without --into-schema-prefix: it inserts rows.
"""
import argparse, json, os, subprocess, sys, tempfile


def psql(db, sql, check=True):
    r = subprocess.run(['psql', db, '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-At', '-c', sql],
                       capture_output=True, text=True)
    if check and r.returncode != 0:
        raise RuntimeError(r.stderr.strip())
    return r


def qi(s):
    return '"' + s.replace('"', '""') + '"'


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('jsonl')
    ap.add_argument('--db', required=True)
    ap.add_argument('--schema-file')
    ap.add_argument('--apply-schema', action='store_true')
    ap.add_argument('--tables')
    ap.add_argument('--into-schema-prefix')
    a = ap.parse_args()
    only = set(a.tables.split(',')) if a.tables else None

    tmp = tempfile.mkdtemp(prefix='idebp-restore-')
    loaded, footer, schema_errors, fallback = {}, None, [], {}
    cur = None  # (fq, target, columns, file handle, path, n)

    def target_name(fq):
        s, t = fq.split('.', 1)
        if a.into_schema_prefix:
            s = f'{a.into_schema_prefix}_{s}'
        return s, t

    def finish():
        nonlocal cur
        if not cur:
            return
        fq, (s, t), cols, fh, path, n = cur
        fh.close()
        collist = ', '.join(qi(c['name']) for c in cols)
        # \copy needs psql's meta-command parser, so feed a script on stdin.
        # replica mode skips triggers and foreign-key checks while loading table by table (needs a
        # superuser or Supabase's postgres role); if refused, the load still runs with them on.
        script = (f'\\set ON_ERROR_STOP 0\nset session_replication_role = replica;\n\\set ON_ERROR_STOP 1\n'
                  f'create temp table _rows (r jsonb);\n'
                  f"\\copy _rows from '{path}'\n"
                  f'insert into {qi(s)}.{qi(t)} ({collist}) overriding system value '
                  f'select {collist} from _rows, jsonb_populate_record(null::{qi(s)}.{qi(t)}, r);\n')
        r = subprocess.run(['psql', a.db, '-X', '-q', '-v', 'ON_ERROR_STOP=1'], input=script, capture_output=True, text=True)
        if r.returncode != 0:
            raise RuntimeError(f'{fq}: {r.stderr.strip()}')
        got = int(psql(a.db, f'select count(*) from {qi(s)}.{qi(t)}').stdout.strip())
        loaded[fq] = (n, got)
        os.remove(path)
        cur = None

    with open(a.jsonl, encoding='utf-8') as f:
        for line in f:
            if not line.strip():
                continue
            if line.startswith('{"kind":"row"'):
                if cur:
                    obj = json.loads(line)
                    cur[3].write(json.dumps(obj['r'], ensure_ascii=False).replace('\\', '\\\\') + '\n')
                    cur = cur[:5] + (cur[5] + 1,)
                continue
            obj = json.loads(line)
            k = obj.get('kind')
            if k == 'header':
                print(f"backup {obj.get('format')} created {obj.get('created_at')}")
            elif k == 'schema':
                ddl = obj.get('ddl', '')
                if a.schema_file:
                    open(a.schema_file, 'w').write(ddl)
                if a.apply_schema:
                    # Statement by statement is not possible for function bodies, so run it whole
                    # without ON_ERROR_STOP and collect the errors.
                    r = subprocess.run(['psql', a.db, '-X', '-q'], input=ddl, capture_output=True, text=True)
                    schema_errors = [l for l in r.stderr.splitlines() if 'ERROR' in l]
            elif k == 'table':
                finish()
                fq = obj['table']
                if only and fq not in only:
                    continue
                s, t = target_name(fq)
                cols = obj['columns']
                psql(a.db, f'create schema if not exists {qi(s)}')
                exists = psql(a.db, f"select to_regclass('{qi(s)}.{qi(t)}') is not null").stdout.strip() == 't'
                if not exists:
                    defs = ', '.join(f"{qi(c['name'])} {c.get('type') or 'text'}" for c in cols)
                    r = psql(a.db, f'create table {qi(s)}.{qi(t)} ({defs})', check=False)
                    if r.returncode != 0:
                        # A type the target lacks (e.g. vector): fall back to text for non-core types.
                        def safe(c):
                            ty = c.get('type') or 'text'
                            ok = psql(a.db, f"select to_regtype('{ty.replace(chr(39), '')}') is not null", check=False).stdout.strip() == 't'
                            if not ok:
                                fallback.setdefault(fq, []).append(f"{c['name']} {ty}")
                            return f"{qi(c['name'])} {ty if ok else 'text'}"
                        psql(a.db, f"create table {qi(s)}.{qi(t)} ({', '.join(safe(c) for c in cols)})")
                path = os.path.join(tmp, f'{len(loaded)}.copy')
                cur = (fq, (s, t), cols, open(path, 'w', encoding='utf-8'), path, 0)
            elif k == 'footer':
                finish()
                footer = obj
    finish()

    # Move identity and serial sequences past the restored ids.
    psql(a.db, """do $$ declare r record; m bigint; begin
      for r in select n.nspname, c.relname, a.attname,
                      pg_get_serial_sequence(format('%I.%I', n.nspname, c.relname), a.attname) seq
               from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
               where c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
                 and n.nspname not in ('pg_catalog', 'information_schema') loop
        if r.seq is not null then
          execute format('select max(%I)::bigint from %I.%I', r.attname, r.nspname, r.relname) into m;
          if m is not null then perform setval(r.seq, m); end if;
        end if;
      end loop; end $$""", check=False)

    if footer is None:
        sys.exit('backup has no footer: it is incomplete')
    bad = []
    for fq, want in footer['counts'].items():
        if only and fq not in only:
            continue
        n, got = loaded.get(fq, (0, 0))
        if not (want == n == got):
            bad.append(f'{fq}: footer {want}, read {n}, in database {got}')
    total = sum(g for _, g in loaded.values())
    print(f'restored {len(loaded)} tables, {total:,} rows')
    for fq, cols in fallback.items():
        print(f'  stored as text (type missing in target): {fq}: {", ".join(cols)}')
    if a.apply_schema:
        print(f'schema: {len(schema_errors)} statement errors')
        for e in schema_errors[:30]:
            print('  ' + e)
    if bad:
        print('COUNT MISMATCHES:')
        for b in bad:
            print('  ' + b)
        sys.exit(1)
    print('all row counts match the backup footer')


if __name__ == '__main__':
    main()

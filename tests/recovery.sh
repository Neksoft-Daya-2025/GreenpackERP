#!/bin/bash
# Synthetic cluster only. No external traffic or live credential reads.
set -euo pipefail
umask 077
root="$HOME/.greenpack"
export GP_HOME=$(mktemp -d /tmp/gp-recovery.XXXXXXXX)
ln -s "${GP_TEST_BIN:-$root/bin}" "$GP_HOME/bin"
ln -s "$root/postgres" "$GP_HOME/postgres"
source "$root/bin/runtime"
trap 'pg_ctl -D "$GP_HOME/data" -m fast -w stop >/dev/null 2>&1 || true; if [[ "$GP_HOME" == /tmp/gp-recovery.???????? ]];then rm -rf "$GP_HOME";fi' EXIT
bin/cluster >/dev/null
pg_ctl -D "$GP_HOME/data" -l logs/db -w start >/dev/null
bin/bootstrap >/dev/null
/usr/bin/python3 - <<'PY'
import os,sys,json,time
sys.path.insert(0,'bin')
import recovery as dr
assert not dr.PRODUCTION
q=lambda s:dr.sql('greenpack',s)
count=lambda:q('SELECT count(*) FROM branches')
dr.work('backup')
assert dr.read(dr.STATUS/'offsite.json')['status']=='Disabled'
item=dr.catalog(dr.LOCAL)[0]
q("INSERT INTO branches(name,location) VALUES('Later','Test')")
dr.work('restore')
assert count()=='2'
folder=dr.HOME/'dummy'
folder.mkdir()
(folder/'.greenpack-target').touch()
dr.write(dr.CONFIG,json.dumps({'mode':'folder','folder':str(folder)}))
dr.work('copy')
dr.work('restore','offsite')
assert dr.read(dr.STATUS/'tested-offsite')['valid']
print('Verified secondary encrypted archive, restore drill and live data isolation',flush=True)
dr.check('offsite',item,True)
assert count()=='1'
prior=dr.read(dr.STATUS/'last-cutover')['previous']
assert dr.sql(prior,'SELECT count(*) FROM branches')=='2'
print('Verified successful cutover and prior database preservation',flush=True)
q("INSERT INTO branches(name,location) VALUES('Keep','Test')")
outcomes=iter([False,True])
dr.ready=lambda:next(outcomes)
try:dr.check('local',item,True)
except RuntimeError as e:assert 'Readiness' in str(e)
else:raise AssertionError('Readiness failure was ignored')
assert count()=='2' and not (dr.STATUS/'cutover').exists()
print('Verified automatic rollback after a failed readiness probe',flush=True)
archive=next(folder.rglob('*.gpbackup'))
archive.write_bytes(b'corrupt')
try:dr.check('offsite',item,True)
except dr.tarfile.TarError:pass
else:raise AssertionError('Corrupt snapshot accepted')
assert count()=='2'
log=dr.HOME/'logs/auth-events.log'
dr.write(log,(str(dr.now())+' failed\n')*5)
dr.security_scan()
assert any('sign-in' in msg for msg in dr.read(dr.STATUS/'security.json')['alerts'])
print('Verified corruption rejection and authentication alert')
PY

"""Greenpack disaster recovery. Run only through bin/dr in the private runtime."""
import contextlib
import datetime
import fcntl
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time

HOME = Path(os.environ['GP_HOME']).resolve()
STATUS = HOME/'status'
CONFIG = HOME/'secrets/offsite.json'
KEY = HOME/'secrets/backup-key'
LOCAL = HOME/'repository'
LIVE = 'greenpack'
LABEL = 'gui/%d/ro.greenpack.app' % os.getuid()
PRODUCTION = HOME == (Path.home()/'.greenpack').resolve()
CHECKS = """
SELECT json_build_object('branches',(SELECT count(*) FROM branches),
 'loads',(SELECT count(*) FROM loads),'documents',(SELECT count(*) FROM documents),
 'schema',(SELECT max(version) FROM migrations),
 'admins',(SELECT count(*) FROM users WHERE admin AND enabled),
 'users',(SELECT count(*) FROM users),
 'valid',EXISTS(SELECT FROM migrations WHERE version=11)
 AND EXISTS(SELECT FROM branches) AND NOT EXISTS(SELECT FROM sessions)
 AND NOT EXISTS(SELECT FROM portal_sessions) AND NOT EXISTS(SELECT FROM attempts)
 AND NOT EXISTS(SELECT branch FROM finance_journal GROUP BY branch HAVING sum(amount)<>0)
 AND NOT EXISTS(SELECT FROM loads WHERE stage>=4 AND (gross<=tare OR received IS NULL))
 AND NOT EXISTS(SELECT FROM crm_requests r JOIN loads l ON r.load_id=l.id
 JOIN crm_clients c ON r.party=c.party WHERE c.branch<>l.branch))"""
def now():
    return int(time.time())

def run(*args, capture=False, **kw):
    return subprocess.run([str(x) for x in args], check=True, stdin=subprocess.DEVNULL,
                          stdout=subprocess.PIPE if capture else subprocess.DEVNULL,
                          timeout=kw.pop('timeout',3600), **kw).stdout

def output(*args, **kw):
    return run(*args,capture=True,**kw).decode().strip()

def write(file, text):
    tmp=file.with_name(file.name+'.'+secrets.token_hex(6))
    with tmp.open('x') as f:
        f.write(text)
        f.flush()
        os.fsync(f.fileno())
    tmp.replace(file)

def read(file,default=None):
    return json.loads(file.read_text()) if file.exists() else default

def event(kind,message):
    record={'at':now(),'type':kind,'message':message}
    with (HOME/'logs/recovery.jsonl').open('a') as file:
        file.write(json.dumps(record)+'\n')
    if PRODUCTION and kind=='Recovery':
        with contextlib.suppress(OSError,subprocess.TimeoutExpired):
            subprocess.run(['/usr/bin/osascript','-e',
          'on run argv\ndisplay notification (item 1 of argv) with title "Greenpack"\nend run',
          message],timeout=10,check=False)

def sql(db,query,admin=False):
    return output('psql','-XwqAt','-v','ON_ERROR_STOP=1','-U','postgres' if admin else 'gp_owner',
                  '-d',db,'-c',query,timeout=60)

def rest(repo,*args):
    return output('restic','--retry-lock','2m','--repo',repo,'--password-file',KEY,*args)

def catalog(repo):
    records=json.loads(rest(repo,'snapshots','--json','--tag','postgres'))
    return sorted([{'id':r['id'],'time':int(datetime.datetime.fromisoformat(
        r['time'].replace('Z','+00:00')).timestamp()),'size':r.get('summary',{}).get('total_bytes_processed',0)}
        for r in records if r['paths']==['/greenpack.dump']],key=lambda r:r['time'],reverse=True)

def config():
    if not CONFIG.exists(): return {}
    if CONFIG.stat().st_mode & 0o077: raise ValueError('Protect offsite settings')
    return read(CONFIG)

def cloud_path(cfg):
    if cfg['mode']=='icloud':
        root=Path.home()/'Library/Mobile Documents/com~apple~CloudDocs'
        if not root.is_dir(): raise RuntimeError('iCloud Drive unavailable')
        return root/'Greenpack Encrypted Backups'
    if cfg['mode']=='folder':
        root=Path(cfg['folder'])
        if not root.is_absolute() or not root.is_dir() or not (root/'.greenpack-target').is_file():
            raise RuntimeError('Backup target offline')
        if PRODUCTION and root.stat().st_dev==HOME.stat().st_dev:
            raise ValueError('Use a different volume')
        return root/'Greenpack Encrypted Backups'
    raise ValueError('Unknown destination')

def cloud_state(cfg,file):
    if cfg['mode']=='icloud':
        return output(HOME/'bin/cloud-status',file,timeout=20)
    return 'copied'

def archive_name(item):
    return str(item['time'])+'-'+item['id']+'.gpbackup'

def archive_list(cfg):
    path=cloud_path(cfg)
    if not path.exists():return []
    records=[]
    for f in path.glob('*.gpbackup'):
        m=re.fullmatch(r'(\d{10})-([0-9a-f]{64})\.gpbackup',f.name)
        if m and f.is_file() and not f.is_symlink():
            records.append({'id':m[2],'time':int(m[1]),'size':f.stat().st_size})
    return sorted(records,key=lambda r:r['time'],reverse=True)

def replicate(cfg,items):
    if not cfg:return []
    dest=cloud_path(cfg)
    dest.mkdir(exist_ok=True,mode=0o700)
    if dest.is_symlink(): raise RuntimeError('Invalid destination')
    # One immutable encrypted repository per backup. A cloud sync cannot split a live repository.
    for item in items:
        target=dest/archive_name(item)
        if target.exists():continue
        with tempfile.TemporaryDirectory(dir=HOME/'run') as tmp:
            repo=Path(tmp)/'repo'
            rest(repo,'init')
            rest(repo,'copy','--from-repo',LOCAL,'--from-password-file',KEY,item['id'])
            rest(repo,'check','--read-data')
            if len(catalog(repo))!=1: raise RuntimeError('Unexpected copy count')
            bundle=Path(tmp)/'bundle'
            with tarfile.open(bundle,'w') as out:
                for f in repo.rglob('*'):
                    if f.is_file():out.add(f,arcname=str(f.relative_to(repo)),recursive=False)
            staging=dest/('.'+secrets.token_hex(12)+'.partial')
            try:
                with staging.open('xb') as out, bundle.open('rb') as src:
                    shutil.copyfileobj(src,out)
                    out.flush()
                    os.fsync(out.fileno())
                staging.replace(target)
            finally:
                staging.unlink(missing_ok=True)
    return archive_list(cfg)

@contextlib.contextmanager
def opened(source,item):
    if source=='local':
        yield LOCAL,item['id']
        return
    cfg=config()
    file=cloud_path(cfg)/archive_name(item)
    if file.is_symlink(): raise ValueError('Invalid archive')
    with tempfile.TemporaryDirectory(dir=HOME/'run') as tmp:
        repo=Path(tmp)
        with tarfile.open(file,'r:') as archive:
            for member in archive:
                if not member.isfile() or not re.fullmatch(
                    r'config|(?:keys|snapshots|index)/[0-9a-f]{64}|data/[0-9a-f]{2}/[0-9a-f]{64}',member.name):
                    raise ValueError('Invalid repository member')
                f=repo/member.name
                f.parent.mkdir(exist_ok=True,parents=True)
                with f.open('xb') as dest, archive.extractfile(member) as src:
                    shutil.copyfileobj(src,dest)
        records=catalog(repo)
        if len(records)!=1 or records[0]['time']!=item['time']:
            raise ValueError('Snapshot identity mismatch')
        yield repo,records[0]['id']

def stage(source,item,db):
    # A failed dump must never be treated as a successful restore.
    with opened(source,item) as (repo,snapshot):
        rest(repo,'check','--read-data')
        with subprocess.Popen(['restic','--repo',str(repo),'--password-file',str(KEY),
                'dump',snapshot,'/greenpack.dump'],stdout=subprocess.PIPE) as dump:
            try:
                subprocess.run(['pg_restore','-w','--single-transaction','--no-owner',
                    '--no-privileges','-d',db],stdin=dump.stdout,check=True,timeout=3600)
            finally:
                dump.stdout.close()
            if dump.wait(timeout=60):raise RuntimeError('Incomplete stream')
    if sql(db,'SELECT max(version) FROM migrations')=='11':
        sql(db,(HOME/'bin/012.sql').read_text())
    if sql(db,'SELECT max(version) FROM migrations')=='12':
        sql(db,(HOME/'bin/013.sql').read_text())
    if sql(db,'SELECT max(version) FROM migrations')=='13':
        sql(db,(HOME/'bin/014.sql').read_text())
    if sql(db,'SELECT max(version) FROM migrations')=='14':
        sql(db,(HOME/'bin/015.sql').read_text())
    if sql(db,'SELECT max(version) FROM migrations')=='15':
        sql(db,(HOME/'bin/016.sql').read_text())
    if sql(db,'SELECT max(version) FROM migrations')=='16':
        sql(db,(HOME/'bin/017.sql').read_text())
    if sql(db,'SELECT max(version) FROM migrations')=='17':
        sql(db,(HOME/'bin/018.sql').read_text())
    if sql(db,'SELECT max(version) FROM migrations')=='18':
        sql(db,(HOME/'bin/019.sql').read_text())
    if sql(db,'SELECT max(version) FROM migrations')=='19':
        sql(db,(HOME/'bin/020.sql').read_text())
    if sql(db,'SELECT max(version) FROM migrations')=='20':
        sql(db,(HOME/'bin/021.sql').read_text())
    if sql(db,'SELECT max(version) FROM migrations')=='21':
        sql(db,(HOME/'bin/022.sql').read_text())
    if sql(db,'SELECT max(version) FROM migrations')=='22':
        sql(db,(HOME/'bin/023.sql').read_text())
    if sql(db,'SELECT max(version) FROM migrations')=='23':
        sql(db,(HOME/'bin/024.sql').read_text())
    if sql(db,'SELECT max(version) FROM migrations')=='24':
        sql(db,(HOME/'bin/025.sql').read_text())
    if sql(db,'SELECT max(version) FROM migrations')=='25':
        sql(db,(HOME/'bin/026.sql').read_text())
    if sql(db,'SELECT max(version) FROM migrations')=='26':
        sql(db,(HOME/'bin/027.sql').read_text())
    if sql(db,'SELECT max(version) FROM migrations')=='27':
        sql(db,(HOME/'bin/028.sql').read_text())
    if sql(db,'SELECT max(version) FROM migrations')=='28':
        sql(db,(HOME/'bin/029.sql').read_text())
    if sql(db,'SELECT max(version) FROM migrations')=='29':
        sql(db,(HOME/'bin/030.sql').read_text())
    if sql(db,'SELECT max(version) FROM migrations')=='30':
        sql(db,(HOME/'bin/031.sql').read_text())
    sql(db,"DELETE FROM scale_arms")
    sql(db,"UPDATE field_devices SET digest=NULL,expires=now() WHERE digest IS NOT NULL; UPDATE field_jobs SET cancelled=true WHERE completed IS NULL")
    result=json.loads(sql(db,CHECKS))
    if not result['valid'] or result['schema']!=31 or (result['users'] and not result['admins']):
        raise RuntimeError('Failed recovery invariants')
    sql(db,'GRANT USAGE ON SCHEMA public TO gp_runtime; GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO gp_runtime; GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO gp_runtime; REVOKE UPDATE,INSERT,DELETE ON migrations FROM gp_runtime;')
    sql('postgres','REVOKE ALL ON DATABASE '+db+' FROM PUBLIC; GRANT CONNECT ON DATABASE '+db+' TO gp_runtime;',True)
    return result

def check(source,item,promote=False):
    started=now()
    db='gp_check_'+secrets.token_hex(8)
    run('createdb','-w','-U','postgres','-O','gp_owner',db)
    try:
        result=stage(source,item,db)
        stamp={'at':now(),'seconds':now()-started,'source':source,'id':item['id'],**result}
        write(STATUS/('tested-'+source),json.dumps(stamp))
        if source=='local':write(STATUS/'restore',str(now()))
        event('Test',source+' recovery verified for '+item['id'][:12]+', '+str(result['loads'])+' loads')
        if promote:activate(db,item,result)
    finally:
        # Once renamed, the candidate no longer has this random name.
        run('dropdb','-w','--if-exists','-U','postgres',db)

def app(start):
    if not PRODUCTION:return
    if start:
        run('launchctl','bootstrap','gui/'+str(os.getuid()),Path.home()/'Library/LaunchAgents/ro.greenpack.app.plist',timeout=30)
    elif subprocess.run(['launchctl','print',LABEL],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode==0:
        run('launchctl','bootout',LABEL,timeout=60)

def ready():
    for _ in range(30):
        try:
            if sql(LIVE,'SELECT max(version) FROM migrations')!='31':return False
            if not PRODUCTION or output('curl','--noproxy','*','-fsS','--max-time','3','--unix-socket',HOME/'run/api.sock','http://localhost:8443/readyz')=='{"status":"ready"}':
                return True
        except subprocess.SubprocessError:pass
        time.sleep(1)
    return False

def swap(previous,new):
    # Both renames commit together. Never overwrite or drop the former database.
    if previous:
        sql('postgres',"SELECT pg_terminate_backend(pid,5000) FROM pg_stat_activity WHERE datname='greenpack' AND pid<>pg_backend_pid()",True)
    before=('ALTER DATABASE greenpack RENAME TO '+previous+';') if previous else ''
    sql('postgres','BEGIN; '+before+' ALTER DATABASE '+new+' RENAME TO greenpack; COMMIT;',True)

def activate(db,item,result):
    old='gp_previous_'+secrets.token_hex(6)
    exists=sql('postgres',"SELECT count(*) FROM pg_database WHERE datname='greenpack'",True)=='1'
    if not exists:old=''
    code=HOME/'secrets/setup-code'
    prior=code.read_text() if code.exists() else None
    switched=False
    write(STATUS/'cutover',json.dumps({'at':now(),'prior':old,'candidate':db}))
    try:
        app(False)
        if exists:
            # Require a safety snapshot if the original database still exists.
            run(HOME/'bin/maintenance','safety')
        swap(old,db)
        switched=True
        if not result['users']:
            write(code,secrets.token_hex(32)+'\n')
        else:code.unlink(missing_ok=True)
        app(True)
        if not ready():raise RuntimeError('Readiness probe failed')
    except BaseException:
        if switched and old:
            app(False)
            swap('gp_failed_'+secrets.token_hex(6),old)
            if prior is None:code.unlink(missing_ok=True)
            else:write(code,prior)
            event('Alert','Readiness failed. The prior database was reinstated.')
        if exists:
            app(True)
            if ready():(STATUS/'cutover').unlink(missing_ok=True)
        raise
    (STATUS/'cutover').unlink(missing_ok=True)
    write(STATUS/'last-cutover',json.dumps({'at':now(),'previous':old,'snapshot':item['id']}))
    event('Recovery','Recovered '+item['id'][:12]+'. Prior database retained. Review restored accounts.')

def choice(items,sid):
    if not items:raise RuntimeError('No snapshots available')
    if sid=='latest':return items[0]
    return next(i for i in items if i['id']==sid)

def confirm(item,source):
    date=datetime.datetime.fromtimestamp(item['time']).astimezone().strftime('%Y-%m-%d %H:%M %Z')
    msg=('Recover Greenpack from '+source+' backup '+date+' ('+item['id'][:12]+')? '
         'This replaces every branch and account with the backup version. Newer changes remain only in the previous database. Users will be signed out.')
    answer=output('/usr/bin/osascript','-e',
        'on run argv\nreturn button returned of (display dialog (item 1 of argv) buttons {"Keep current","Recover"} default button "Keep current" with icon caution giving up after 120)\nend run',msg,timeout=135)
    return answer=='Recover'

def update_catalog():
    items=catalog(LOCAL)
    write(STATUS/'snapshots.json',json.dumps(items[:80]))
    return items

def offsite(items):
    cfg=config()
    if not cfg:
        write(STATUS/'offsite.json',json.dumps({'status':'Disabled','items':[]}))
        return
    items=replicate(cfg,items)
    if not items:raise RuntimeError('No replicated backups')
    delivery=cloud_state(cfg,cloud_path(cfg)/archive_name(items[0]))
    write(STATUS/'offsite.json',json.dumps({'status':delivery,'items':items[:80],'checked':now()}))
    if delivery in ('error','unavailable'):raise RuntimeError('Destination unavailable')

def perform(job,source='local',sid='latest'):
    if job not in ('backup','restore','copy','recover','catalog','weekly') or source not in ('local','offsite'):
        raise ValueError('Unknown operation')
    if (STATUS/'cutover').exists():raise RuntimeError('Unfinished cutover needs operator review')
    if job=='backup':
        run(HOME/'bin/maintenance','snapshot')
        items=update_catalog()
        event('Backup','Created encrypted snapshot '+items[0]['id'][:12])
        offsite(items)
    elif job=='copy':offsite(update_catalog())
    elif job=='catalog':update_catalog()
    elif job=='weekly':
        check('local',choice(update_catalog(),'latest'))
        if config():check('offsite',choice(archive_list(config()),'latest'))
    else:
        records=update_catalog() if source=='local' else archive_list(config())
        item=choice(records,sid)
        if job=='recover':
            if not confirm(item,source):
                event('Cancelled','Recovery cancelled on Mac')
                return
            event('Recovery','Local operator approved recovery of '+item['id'][:12])
        check(source,item,job=='recover')
        if job=='recover' and LOCAL.exists():update_catalog()

def work(job,source='local',sid='latest'):
    with (HOME/'run/recovery.lock').open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX)
        if job=='queue':
            queue=STATUS/'pending.json'
            if not queue.exists():return
            request=read(queue)
            queue.unlink()
            job,source,sid=request['job'],request['source'],request['id']
            if abs(now()-request['at'])>300:
                event('Alert','Expired administrator request discarded')
                return
            event('Request','Administrator '+str(request['actor'])+' requested '+job)
        write(STATUS/'job.json',json.dumps({'job':job,'at':now(),'state':'running'}))
        try:
            perform(job,source,sid)
        except Exception as e:
            write(STATUS/'job.json',json.dumps({'job':job,'at':now(),'state':'failed'}))
            (STATUS/(job+'.failed')).touch()
            event('Alert',job+' failed ('+type(e).__name__+'). Inspect the local recovery logs.')
            raise
        (STATUS/(job+'.failed')).unlink(missing_ok=True)
        write(STATUS/'job.json',json.dumps({'job':job,'at':now(),'state':'finished'}))

def security_scan():
    alarms=[]
    stats=read(STATUS/'job.json',{})
    if stats.get('state')=='running' and now()-stats['at']>3600:
        alarms.append('Recovery job has been running for over an hour')
    if (STATUS/'cutover').exists():alarms.append('Recovery cutover in progress or interrupted')
    for marker in STATUS.glob('*.failed'):alarms.append(marker.stem+' requires attention')
    if config():
        info=read(STATUS/'offsite.json',{})
        if info.get('status') not in ('uploaded','copied') or not info.get('items') or now()-info['items'][0]['time']>28800:
            alarms.append('Secondary backup overdue or unconfirmed')
        if now()-read(STATUS/'tested-offsite',{}).get('at',0)>777600:
            alarms.append('Secondary restore drill overdue')
    authlog=HOME/'logs/auth-events.log'
    counts={}
    if authlog.exists():
        with authlog.open('rb') as f:
            f.seek(max(0,authlog.stat().st_size-200000))
            for entry in f.read().decode(errors='ignore').splitlines():
                parts=entry.split()
                if len(parts)==2 and parts[0].isdigit() and now()-int(parts[0])<=900:
                    counts[parts[1]]=counts.get(parts[1],0)+1
    if counts.get('failed',0)>=5 or counts.get('limited',0)>0:
        alarms.append('Repeated sign-in failures or a login rate limit in the last 15 minutes')
    if counts.get('forbidden',0)>=5:
        alarms.append('Repeated forbidden requests in the last 15 minutes')
    for key in [KEY,HOME/'secrets/pgpass',HOME/'secrets/gp_runtime',HOME/'tls/localhost.key']:
        if not key.is_file() or key.is_symlink() or key.stat().st_mode&0o077:
            alarms.append('Check private file permissions: '+key.name)
    previously=read(STATUS/'security.json',{}).get('alerts',[])
    for reason in set(alarms)-set(previously):event('Alert',reason)
    for reason in set(previously)-set(alarms):event('Resolved',reason)
    write(STATUS/'security.json',json.dumps({'at':now(),'alerts':alarms,'counts':counts}))

if __name__=='__main__':
    if sys.argv[1]=='scan':security_scan()
    else:work(*sys.argv[1:])

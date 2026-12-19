#!/bin/bash
# Exercise the installed release with an entirely separate cluster, code and credentials.
set -euo pipefail
umask 077
root="$HOME/.greenpack"
export GP_HOME=$(mktemp -d /tmp/gp-secure.XXXXXXXX)
ln -s "$root/bin" "$GP_HOME/bin"
ln -s "$root/postgres" "$GP_HOME/postgres"
source "$root/bin/runtime"
trap 'if [[ -n "${pid:-}" ]];then kill "$pid" 2>/dev/null || true;fi; pg_ctl -D "$GP_HOME/data" -m fast -w stop >/dev/null 2>&1 || true; if [[ "$GP_HOME" == /tmp/gp-secure.???????? ]];then rm -rf "$GP_HOME";fi' EXIT
bin/cluster >/dev/null
pg_ctl -D "$GP_HOME/data" -l logs/db -w start >/dev/null
bin/bootstrap >/dev/null
greenpack &
pid=$!
for i in {1..30};do [[ -S run/api.sock ]] && break;sleep 1;done
/usr/local/bin/node - <<'JS'
const http=require('node:http'),fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto')
const origin='https://localhost:8443'
const call=(path,body,code,cookie='',source=origin)=>new Promise((resolve,reject)=>{
const r=http.request({socketPath:process.cwd()+'/run/api.sock',path,method:body?'POST':'GET',headers:{Host:'localhost:8443',Origin:source,Cookie:cookie,'Content-Type':'application/json'}},res=>{
 let s='';res.on('data',buf=>s+=buf);res.on('end',()=>{
 assert.equal(res.statusCode,code,path+' '+res.statusCode)
 assert.equal(res.headers['cache-control'],'no-store')
 resolve({s,token:res.headers['set-cookie']?.[0]})
 })});r.on('error',reject);r.end(body?JSON.stringify(body):undefined)
})
;(async()=>{
 const setup={action:'setup',name:'Test',email:'test@example.test',password:crypto.randomBytes(22).toString('hex')}
 await call('/auth',setup,403,'','https://other.invalid')
 await call('/auth',setup,400)
 setup.code=fs.readFileSync('secrets/setup-code','utf8').trim()
 const {token}=await call('/auth',setup,200)
 assert.match(token,/^__Secure-gp_session=.*HttpOnly; SameSite=Strict;.*; Secure$/)
 assert(!fs.existsSync('secrets/setup-code'))
 const cookie=token.split(';')[0]
 assert(JSON.parse((await call('/api',null,200,cookie)).s).operations.secure)
 await call('/api?branch=1',{action:'branch',name:'Private',location:'Test'},200,cookie)
 const planning='/api?branch=1&automation=true'
 await call(planning,null,401)
 const result=JSON.parse((await call(planning,null,200,cookie)).s)
 assert.equal(result.history.length,14)
 assert(Array.isArray(result.routes))
 console.log('Restricted runtime automation snapshot passed')
 const sensors='/api?branch=1&iot=true'
 await call(sensors,null,401)
 assert.deepEqual(JSON.parse((await call(sensors,null,200,cookie)).s).bins,[])
 const write=async body=>JSON.parse((await call('/api?branch=1',body,200,cookie)).s)
 const sensorKey=crypto.randomBytes(32).toString('hex')
 await write({action:'iot_pair',name:'Synthetic',litres:1000,customer:'Test',site:'Yard',material:'Metal',key:sensorKey,threshold:85,timeout:60})
 const gateway=(key,mode,input)=>require('child_process').execFileSync('bin/gateway',[mode],{env:{...process.env,GP_SOCKET:process.cwd()+'/run/api.sock',GP_DEVICE_KEY:key},input})
 gateway(sensorKey,'bin','BIN,92,74\n')
 const live=async()=>JSON.parse((await call(sensors,null,200,cookie)).s)
 assert.equal((await live()).alerts.length,1)
 const scaleKey=crypto.randomBytes(32).toString('hex')
 await write({action:'pair',name:'Test scale',kind:'scale',key:scaleKey})
 const scale=(await live()).scales[0].id
 const plate='TST101'
 await write({action:'vehicle',driver:'Test',capacity:5000,plate})
 const load=(await write({action:'book',plate,customer:'Test',site:'Test',rate:500,time:'2026-12-19T14:00'})).data.loads.at(-1).id
 for(const stage of [0,1])await write({action:'advance',stage,id:load})
 await write({action:'iot_arm',id:scale,load,stage:2})
 gateway(scaleKey,'auto-scale','ST,GS,+0kg\nST,GS,+5000kg\n')
 assert.equal((await live()).loads[0].stage,3)
 await write({action:'iot_arm',id:scale,load,stage:3})
 console.log('Restricted runtime IoT gateway, automation and pending tare passed')
 const job={action:'recovery_job',job:'backup',source:'local',id:'latest'}
 await call('/api?branch=1',{...job,job:'recover'},400,cookie)
 await call('/api?branch=1',job,200,cookie)
 await call('/api?branch=1',job,400,cookie)
 require('child_process').execFileSync('bin/dr',['queue'])
 const snap=JSON.parse((await call('/api',null,200,cookie)).s).operations.recovery.snapshots[0]
 await call('/api?branch=1',{...job,job:'restore',id:snap.id},200,cookie)
 require('child_process').execFileSync('bin/dr',['queue'])
 assert.equal(JSON.parse((await call('/api',null,200,cookie)).s).operations.recovery.localTest.id,snap.id)
 console.log('Admin backup and restore queue passed')
 await call('/portal/api',null,401,cookie)
 await call('/auth',{action:'logout'},200,cookie)
 await call('/api',null,401,cookie)
 console.log('Isolated HTTPS backend passed setup code, role grants, secure cookie, cross-origin rejection, portal isolation and logout')
})()
JS

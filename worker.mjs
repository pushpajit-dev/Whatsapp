const reply=(x,status=200)=>Response.json(x,{status,headers:{"cache-control":"no-store"}});
const now=()=>Math.floor(Date.now()/1000);
const hex=buf=>Array.from(new Uint8Array(buf),x=>x.toString(16).padStart(2,"0")).join("");
// Restricted developer pilot. No phone numbers, codes or tokens in logs.
const randomKey=()=>crypto.randomUUID().replaceAll("-","")+crypto.randomUUID().replaceAll("-","");
const digest=async s=>hex(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s)));
function allowed(e){
 const a=(e.TWILIO_TEST_NUMBERS||"").split(",").map(s=>s.trim());
 return a.length<=5&&a.every(s=>/^\+[1-9]\d{7,14}$/.test(s))?a:[];
}
function configured(e){
 return /^AC[0-9a-f]{32}$/i.test(e.TWILIO_ACCOUNT_SID)&&/^VA[0-9a-f]{32}$/i.test(e.TWILIO_VERIFY_SERVICE_SID)
  &&!!e.TWILIO_AUTH_TOKEN&&allowed(e).length>0;
}
async function twilio(e,route,data){
 const r=await fetch("https://verify.twilio.com/v2/Services/"+e.TWILIO_VERIFY_SERVICE_SID+"/"+route,{
  method:"POST",redirect:"error",signal:AbortSignal.timeout(14500),
  headers:{Authorization:"Basic "+btoa(e.TWILIO_ACCOUNT_SID+":"+e.TWILIO_AUTH_TOKEN),"Content-Type":"application/x-www-form-urlencoded"},
  body:new URLSearchParams(data).toString()
 });
 if(!r.ok)return null;
 return r.json();
}
async function phoneApi(db,e,b){
 const fail=error=>reply({error});
 if(!configured(e))return fail("Phone sign-in needs Twilio setup. Use email or offline mode.");
 const {phone,action,challenge,code}=b;
 if(action==="logout"){
  if(/^m1_[a-f0-9]{64}$/.test(b.session)){
   const k="s:"+await digest(b.session);await db.delete(k);
  }
  return reply({ok:true});
 }
 if(typeof phone!=="string"||!allowed(e).includes(phone))return fail("Use an approved trial number. Check your country code.");
 const key="phone:"+await digest(phone);
 if(action==="start"){
  const ch=randomKey(),proof=await digest(ch);
  const reserved=await db.transaction(async tx=>{
   const t=now(),old=await tx.get(key)||{},cap=await tx.get("phone:global")||{};
   const sends=(old.sends||[]).filter(x=>x>t-86400),all=(cap.sends||[]).filter(x=>x>t-86400);
   if(old.busy>t||old.lock>t||sends.some(x=>x>t-60)||sends.length>=5||all.length>=10)return false;
   await tx.put(key,{...old,uid:old.uid||"tel_"+randomKey(),sends:[...sends,t],busy:t+20});
   await tx.put("phone:global",{sends:[...all,t]});return true;
  });
  if(!reserved)return fail("Wait at least 60 seconds. Trial limits are 5 requests per number and 10 total in 24 hours.");
  const params={To:phone,Channel:"sms"};
  if(/^[a-zA-Z0-9+/]{11}$/.test(e.SMS_APP_HASH||""))params.AppHash=e.SMS_APP_HASH;
  const r=await twilio(e,"Verifications",params);
  if(!r||r.status!=="pending"||!/^VE[a-f0-9]{32}$/i.test(r.sid))return fail("SMS unavailable. Check Twilio trial recipients, region and service settings.");
  const state=await db.get(key);
  await db.put(key,{...state,busy:0,proof,sid:r.sid,until:now()+600,attempts:0});
  return reply({challenge:ch});
 }
 if(action!=="check"||typeof challenge!=="string"||!(/^[a-f0-9]{64}$/.test(challenge))||typeof code!=="string"||!/^\d{4,10}$/.test(code))return fail("Check the code and try again.");
 const proof=await digest(challenge);
 const state=await db.transaction(async tx=>{
  const s=await tx.get(key);
  if(!s||s.proof!==proof||s.until<=now()||s.attempts>=5||s.busy>now())return null;
  s.busy=now()+20;s.attempts++;if(s.attempts>=5)s.lock=now()+600;
  await tx.put(key,s);return s;
 });
 if(!state)return fail("Code expired, busy or locked. Request another after the cooldown.");
 const r=await twilio(e,"VerificationCheck",{VerificationSid:state.sid,Code:code});
 const approved=r?.status==="approved"&&r.sid===state.sid&&r.to===phone&&r.service_sid===e.TWILIO_VERIFY_SERVICE_SID;
 const session="m1_"+randomKey(),sessionKey="s:"+await digest(session),expires=now()+30*86400;
 const ok=await db.transaction(async tx=>{
  const s=await tx.get(key);
  if(!s||s.proof!==proof||s.until<=now())return false;
  if(!approved){await tx.put(key,{...s,busy:0});return false;}
  if(s.sessionKey)await tx.delete(s.sessionKey);
  await tx.put(sessionKey,{uid:s.uid,expires,key});
  await tx.put(key,{uid:s.uid,sends:s.sends,sessionKey});return true;
 });
 return ok?reply({session,expires}):fail("Incorrect or expired code. Check your latest SMS.");
}

async function identify(req,env){
 const jwt=(req.headers.get("authorization")||"").match(/^Bearer ([\w.-]{50,6000})$/)?.[1];
 if(!jwt)return;
 const r=await fetch("https://identitytoolkit.googleapis.com/v1/accounts:lookup?key="+env.FIREBASE_API_KEY,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({idToken:jwt})});
 if(!r.ok)return;
 const user=(await r.json()).users?.[0];
 const claims=JSON.parse(atob(jwt.split(".")[1].replace(/-/g,"+").replace(/_/g,"/")));
 if(user?.emailVerified===true&&!user.disabled&&user.localId===claims.sub&&claims.aud===env.PROJECT&&claims.iss==="https://securetoken.google.com/"+env.PROJECT&&claims.exp>now()&&claims.email_verified===true&&claims.iat>=Number(user.validSince||0))return user.localId;
}
function cloud(env){
 try{
  const u=new URL(env.CLOUDINARY_URL);
  if(u.protocol!=="cloudinary:"||u.hostname!==env.CLOUD_NAME||!/^\d{8,25}$/.test(u.username)||u.password.length<10||/[<>]/.test(decodeURIComponent(u.password)))return null;
  return {key:u.username,secret:decodeURIComponent(u.password)};
 }catch{return null;}
}
function page(text,type="text/html"){return new Response(text,{headers:{"Content-Type":type+"; charset=UTF-8","Cache-Control":"no-store","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff","X-Frame-Options":"DENY"}});}
export default {async fetch(req,env){
 const path=new URL(req.url).pathname;
 if(req.method==="GET"){
  if(path==="/health"||path==="/")return reply({service:"moss",version:"1.6",phone:configured(env),auth:!!env.FIREBASE_API_KEY,calls:!!env.DAILY_API_KEY,uploads:!!cloud(env)});
  if(path==="/.well-known/assetlinks.json")return page("[{\"relation\":[\"delegate_permission/common.handle_all_urls\"],\"target\":{\"namespace\":\"android_app\",\"package_name\":\"com.noishixzen.whatsapp\",\"sha256_cert_fingerprints\":[\"45:1D:6D:F4:17:F2:63:35:71:BD:D7:7B:4A:59:5B:74:39:69:45:A3:AE:FE:CA:41:20:49:B9:83:30:4A:46:51\"]}}]\n","application/json");
  if(/^\/invite\/[A-Za-z0-9_]{3,32}$/.test(path))return page("<!doctype html><html lang=en><meta name=viewport content=\"width=device-width,initial-scale=1\"><title>Moss invite</title>\n<style>body{background:#0b1013;color:white;font:18px system-ui;margin:22vh auto;text-align:center;max-width:360px}a{color:#0b1013;background:#21c36a;padding:15px 36px;border-radius:40px;text-decoration:none}p{color:#acbaba;margin-bottom:40px}</style>\n<h1>Moss</h1><p id=\"info\">Install Moss to use a profile invitation.</p><a hidden id=\"link\">Open Moss</a>\n<script>const n=location.pathname.split(\"/\")[2];if(n&&/^[a-zA-Z0-9_]{3,32}$/.test(n)){document.querySelector(\"#info\").textContent=\"Add @\"+n+\" as an unverified local contact.\";const a=document.querySelector(\"a\");a.href=\"intent://invite/\"+n+\"#Intent;scheme=mosschat;package=com.noishixzen.whatsapp;end\";a.hidden=false;}</script></html>\n");
  if(path==="/call.html")return page("<!DOCTYPE html><html lang=\"en\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>Moss call</title>\n<style>body{background:#0c1319;color:white;font:16px system-ui;text-align:center;margin:0}#call{position:fixed;inset:44px 0 0}header{line-height:44px}button{background:#21c36a;border:0;border-radius:25px;padding:7px 18px;margin-left:14px}</style>\n<header>Moss  \u00b7  <span id=\"timer\">Connecting\u2026</span><button id=\"end\">Leave</button></header><div id=\"call\"></div>\n<script src=\"https://unpkg.com/@daily-co/daily-js@0.96.0/dist/daily.js\"></script><script src=\"/call.js\"></script></html>\n");
  if(path==="/call.js")return page("const params=new URLSearchParams(location.hash.slice(1));\nhistory.replaceState(null,\"\",location.pathname);\nconst url=params.get(\"url\"),token=params.get(\"token\"),until=Number(params.get(\"end\"))*1000;\nconst el=id=>document.getElementById(id);\nlet frame,interval;\nfunction closeCall(msg){clearInterval(interval);el(\"timer\").textContent=msg;el(\"end\").hidden=true;const f=frame;frame=null;f?.destroy();}\nfunction tick(){const n=Math.ceil((until-Date.now())/1000);\n if(n<=0){closeCall(\"Trial ended\");return;}\n el(\"timer\").textContent=Math.floor(n/60)+\":\"+String(n%60).padStart(2,\"0\")+\" left\";\n}\nasync function start(){\n if(!/^https:\\/\\/[a-zA-Z0-9-]+\\.daily\\.co\\/[a-zA-Z0-9_-]+$/.test(url)||!token||!(until>Date.now()))throw Error();\n frame=window.DailyIframe.createFrame(el(\"call\"),{showLeaveButton:true,iframeStyle:{width:\"100%\",height:\"100%\",border:\"0\"}});\n frame.on(\"left-meeting\",()=>closeCall(\"Return to Moss\")).on(\"error\",()=>closeCall(\"Rejoin from Moss\"));\n el(\"end\").onclick=()=>closeCall(\"Return to Moss\");interval=setInterval(tick,500);tick();\n await frame.join({url,token});\n}\nstart().catch(()=>closeCall(\"Rejoin from Moss\"));\n","application/javascript");
 }
 if(path!=="/api"&&path!=="/phone")return reply({error:"Unknown route"},404);
 if(path==="/api"&&!env.FIREBASE_API_KEY)return reply({error:"Configure authentication"},503);

 if(req.method!=="POST"||Number(req.headers.get("content-length")||0)>2048)return reply({error:"Invalid request"},400);
 try{
  const phoneRoute=path==="/phone";
  const session=(req.headers.get("authorization")||"").match(/^Bearer (m1_[a-f0-9]{64})$/)?.[1];
  const uid=phoneRoute||session?null:await identify(req,env);if(!phoneRoute&&!session&&!uid)return reply({error:"Verify your email and sign in again."},401);
  if(!req.body)return reply({error:"Missing body"},400);
  const bytes=new Uint8Array(2048);let n=0;
  for await(const chunk of req.body){
   if(n+chunk.length>bytes.length)return reply({error:"Too large"},413);
   bytes.set(chunk,n);n+=chunk.length;
  }
  const body=JSON.parse(new TextDecoder().decode(bytes.subarray(0,n)));
  return env.TRIALS.get(env.TRIALS.idFromName("moss-v1")).fetch("https://internal/",{method:"POST",body:JSON.stringify({uid,body,phoneRoute,session})});
 }catch{return reply({error:"Check Worker configuration."},503);}
}};
async function daily(env,path,properties){
 const r=await fetch("https://api.daily.co/v1/"+path,{method:"POST",headers:{Authorization:"Bearer "+env.DAILY_API_KEY,"Content-Type":"application/json"},body:JSON.stringify(path==="rooms"?{privacy:"private",properties}:{properties}),signal:AbortSignal.timeout(10000)});
 if(!r.ok)throw Error();return r.json();
}
export class Trials{
 constructor(ctx,env){this.db=ctx.storage;this.env=env;}
 async fetch(req){
 const packet=await req.json(),db=this.db,env=this.env;
 let {uid,body,session,phoneRoute}=packet;
 if(!body||typeof body!=="object")return reply({error:"Invalid request"},400);
 if(phoneRoute){
  try{return await phoneApi(db,env,body);}catch{return reply({error:"Verification unavailable. Try again later."});}
 }
 if(session){
  const s=await db.get("s:"+await digest(session));
  if(!s||s.expires<=now()||!configured(env)||!(await Promise.all(allowed(env).map(async n=>"phone:"+await digest(n)))).includes(s.key))return reply({error:"Sign in again."},401);
  uid=s.uid;
 }
 if(!uid)return reply({error:"Sign in again."},401);
 const {action,code,video,group}=body;
 const ttl=Number(env.SECONDS);if(!Number.isInteger(ttl)||ttl<10||ttl>3600)return reply({error:"Check trial duration."});
 const account="u:"+uid,unavailable=x=>x&&(x.used||x.until>now());
 if(action==="sign"){
  const preset=group==="media"?env.MEDIA_PRESET:env.DOC_PRESET;
  const credentials=cloud(env);
  if(!credentials||!preset||!/^[-\w]+$/.test(preset))return reply({error:"Missing upload preset or secret."},400);
  const ok=await db.transaction(async tx=>{const k="limit:"+uid,last=await tx.get(k);if(last&&last>now())return false;await tx.put(k,now()+10);return true;});
  if(!ok)return reply({error:"Wait ten seconds."},429);
  const timestamp=now(),public_id="moss_"+crypto.randomUUID().replaceAll("-","");
  const data="overwrite=false&public_id="+public_id+"&timestamp="+timestamp+"&upload_preset="+preset;
  const signature=hex(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(data+credentials.secret)));
  return reply({timestamp,public_id,overwrite:"false",signature,api_key:credentials.key,cloud:env.CLOUD_NAME,upload_preset:preset});
 }
 if(!env.DAILY_API_KEY)return reply({error:"Daily API key missing in Cloudflare."});
 // The address is a random account handle. No phone or email directory.
 const handle="handle:"+uid;
 if(action==="address")return reply(await db.transaction(async tx=>{
  let id=await tx.get(handle);
  if(!id){id=crypto.randomUUID().replaceAll("-","");await tx.put(handle,id);await tx.put("dest:"+id,uid);}
  return {address:id};
 }));
 if(action==="inbox"){
  const pending=await db.get("in:"+uid);if(!pending)return reply({});
  const r=await db.get("r:"+pending);
  if(!r||r.target!==uid||r.state!=="waiting"||r.until<=now())return reply({});
  return reply({code:pending,from:r.from,video:r.video,remaining:r.until-now()});
 }
 if(action==="dismiss"&&typeof code==="string"&&/^[a-f0-9]{24}$/.test(code)){
  return reply(await db.transaction(async tx=>{
   const k="r:"+code,r=await tx.get(k);
   if(!r||r.state!=="waiting"||![r.owner,r.target].includes(uid))return {error:"Call unavailable."};
   const caller="u:"+r.owner;
   if((await tx.get(caller))?.room===code)await tx.delete(caller);
   if(r.target&&(await tx.get("in:"+r.target))===code)await tx.delete("in:"+r.target);
   await tx.put(k,{...r,state:uid===r.owner?"cancelled":"declined"});
   return {ok:true};
  }));
 }
 if(action==="info"){
  const a=await db.get(account);return reply({remaining:a?.used?Math.max(0,a.until-now()):ttl,code:a?.until>now()?a.room:""});
 }
 if(action==="create"){
  const id=crypto.randomUUID().replaceAll("-","").slice(0,24);
  return reply(await db.transaction(async tx=>{
   if(unavailable(await tx.get(account)))return {error:"Active or used trial. Tap refresh."};
   let target=null,from=null;
   if(body.target!==undefined){
    if(typeof body.target!=="string"||!/^[a-f0-9]{32}$/.test(body.target))return {error:"Check the call ID."};
    from=await tx.get(handle);target=await tx.get("dest:"+body.target);
    if(!from||!target||target===uid||unavailable(await tx.get("u:"+target)))return {error:"Contact unavailable."};
    const prior=await tx.get("in:"+target),last=prior&&await tx.get("r:"+prior);
    if(last?.state==="waiting"&&last.until>now())return {error:"Contact busy."};
    if((await tx.get("ring:"+uid)||0)>now())return {error:"Wait before calling again."};
    await tx.put("ring:"+uid,now()+15);await tx.put("in:"+target,id);
   }
   const until=now()+(target?45:180);
   await tx.put(account,{room:id,until});await tx.put("r:"+id,{owner:uid,until,state:"waiting",video:video===true,target,from});
   return {code:id,state:"waiting"};
  }));
 }
 if(typeof code!=="string"||!/^([a-f0-9]{24})$/.test(code)||!["join","status"].includes(action))return reply({error:"Invalid invitation."});
 const key="r:"+code;
 if(action==="join"){
  const i=await db.transaction(async tx=>{
   const x=await tx.get(key);if(!x||(x.target&&x.target!==uid)||x.owner===uid||x.until<=now()||x.state!=="waiting"||unavailable(await tx.get(account)))return null;
   const a=await tx.get("u:"+x.owner);if(a?.room!==code||a.used)return null;
   const pending={room:code,until:now()+45};
   await tx.put(account,pending);await tx.put("u:"+x.owner,pending);await tx.put(key,{...x,guest:uid,state:"starting",until:pending.until});return x;
  });
  if(!i)return reply({error:"Expired invite or unavailable trial."});
  try{
   const created=await daily(env,"rooms",{max_participants:2,exp:now()+ttl+75,eject_at_room_exp:true,enable_knocking:false,enable_prejoin_ui:false,start_video_off:!i.video});
   await db.transaction(async tx=>{
    const x=await tx.get(key);if(x.state!=="starting"||x.until<=now())throw Error();
    const a={room:code,until:now()+ttl,used:true};
    await tx.put(account,a);await tx.put("u:"+i.owner,a);await tx.put(key,{...x,state:"active",name:created.name,url:created.url,until:a.until});
   });
  }catch{
   await db.transaction(async tx=>{if((await tx.get(key))?.state!=="starting")return;for(const k of [account,"u:"+i.owner])if((await tx.get(k))?.room===code)await tx.delete(k);await tx.delete(key);});
   return reply({error:"Daily room unavailable. Try again later."});
  }
 }
 const r=await db.get(key);if(!r||![r.owner,r.guest].includes(uid)||r.until<=now())return reply({error:"Call unavailable."});
 if(r.state==="declined"||r.state==="cancelled")return reply({state:r.state,code});
 if(r.state!=="active")return reply({code,state:"waiting"});
 try{
  const t=await daily(env,"meeting-tokens",{room_name:r.name,exp:r.until,eject_at_token_exp:true,is_owner:false,user_name:uid===r.owner?"Caller":"Guest",start_video_off:!r.video,enable_prejoin_ui:false});
  return reply({state:"active",video:r.video,code,end:r.until,url:r.url,token:t.token});
 }catch{return reply({error:"Failed to join. Refresh and retry."});}
 }
}

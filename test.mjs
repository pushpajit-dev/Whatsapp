import worker,{Trials} from './worker.mjs';
import assert from 'node:assert/strict';
const m=new Map(),db={get:k=>m.get(k),put:(k,v)=>m.set(k,v),delete:k=>m.delete(k),transaction:f=>f(db)};
const env={SECONDS:"300",CLOUD_NAME:"demo",CLOUDINARY_URL:"cloudinary://123456789:mock-only-test@demo",DAILY_API_KEY:"test",FIREBASE_API_KEY:"test",MEDIA_PRESET:"demo",PROJECT:"demo"};
const obj=new Trials({storage:db},env);
env.TRIALS={idFromName:n=>n,get:()=>({fetch:(u,p)=>obj.fetch(new Request(u,p))})};
let t=3000,fail=false;Date.now=()=>1000*t;
global.fetch=async(url,req)=>{
 const b=JSON.parse(req.body);
 if(url.includes("accounts:lookup"))return Response.json({users:[{localId:b.idToken.split(".")[0],emailVerified:true}]});
 if(url.endsWith("rooms")){assert.equal(b.privacy,"private");assert.equal(b.properties.max_participants,2);return Response.json({name:"demo",url:"https://example.daily.co/demo"},{status:fail?400:200});}
 assert.equal(b.properties.eject_at_token_exp,true);
 return Response.json({token:"test-"+b.properties.exp});
};
async function test(uid,action,code){
 const claims={sub:uid,iss:"https://securetoken.google.com/demo",aud:"demo",exp:10000,email_verified:uid!="unverified",iat:1000};
 const token=uid+"."+Buffer.from(JSON.stringify(claims)).toString("base64url")+".fake";
 const r=await worker.fetch(new Request("https://example.org/api",{method:"POST",headers:{authorization:"Bearer "+token,"content-length":"128"},body:JSON.stringify({action,code,group:"media"})}),env);return r.json();
}
assert.ok((await test("unverified","create")).error);
let {code}=await test("caller","create");
assert.ok((await test("caller","join",code)).error);
assert.ok((await test("third","status",code)).error);
fail=true;assert.ok((await test("guest","join",code)).error);fail=false;
code=(await test("caller","create")).code;
t+=60;assert.equal((await test("guest","join",code)).token,"test-3360");
t+=20;assert.equal((await test("caller","status",code)).token,"test-3360");
assert.equal((await test("guest","info")).remaining,280);
assert.ok((await test("third","join",code)).error);
t+=280;assert.ok((await test("guest","create")).error);assert.ok((await test("caller","status",code)).error);
const signed=await test("guest","sign");assert.equal(signed.signature.length,64);assert.ok(!JSON.stringify(signed).includes("mock-only"));
assert.ok((await test("guest","sign")).error);console.log("Worker mock checks passed");

for(const path of ["/","/health","/invite/moss_test","/call.js","/call.html","/.well-known/assetlinks.json"]){
 const result=await worker.fetch(new Request("https://example.org"+path),env);
 assert.equal(result.status,200);const text=await result.text();assert.ok(!text.includes("mock-only"));
 if(path==="/health")assert.ok(JSON.parse(text).uploads);
 if(path.includes("assetlinks"))assert.equal(JSON.parse(text)[0].target.package_name,"com.noishixzen.whatsapp");
}
console.log("Route checks passed");
assert.equal(signed.overwrite,"false");
const dailyMock=global.fetch;
const phone="+16505550123",sid="VE"+"3".repeat(32),service="VA"+"2".repeat(32);
async function request(data,session="",route="/phone"){
 const req=new Request("https://example.org"+route,{method:"POST",body:JSON.stringify(data),headers:session?{authorization:"Bearer "+session}:{}});
 return worker.fetch(req,env);
}
const run=async data=>(await request({phone,...data})).json();
assert.match((await run({action:"start"})).error,/setup/);
Object.assign(env,{TWILIO_ACCOUNT_SID:"AC"+"1".repeat(32),TWILIO_AUTH_TOKEN:"test-only",TWILIO_VERIFY_SERVICE_SID:service,TWILIO_TEST_NUMBERS:phone,SMS_APP_HASH:"123456789ab"});
let sends=0;
global.fetch=async(url,opt)=>{
 const p=new URLSearchParams(opt.body);
 assert.ok(url.startsWith("https://verify.twilio.com/v2/Services/"+service+"/"));
 if(url.endsWith("/Verifications")){
  assert.equal(p.get("To"),phone);assert.equal(p.get("AppHash"),"123456789ab");sends++;
  return Response.json({sid,status:"pending"});
 }
 assert.equal(p.get("VerificationSid"),sid);
 return Response.json({to:phone,sid,service_sid:service,status:p.get("Code")==="506184"?"approved":"pending"});
};
assert.ok((await run({phone:"+16505550124",action:"start"})).error);
const {challenge}=await run({action:"start"});assert.equal(challenge.length,64);
assert.ok((await run({action:"start"})).error);assert.equal(sends,1);
const check={action:"check",challenge,code:"506184"};
assert.ok((await run({...check,challenge:"b".repeat(64)})).error);
assert.ok((await run({...check,code:"000000"})).error);
const {session}=await run(check);assert.match(session,/^m1_/);
assert.ok((await run(check)).error);
const info=token=>request({action:"info"},token,"/api");
assert.equal((await (await info(session)).json()).remaining,300);
assert.equal((await info("m1_"+"a".repeat(64))).status,401);
assert.ok(!JSON.stringify([...m]).includes(phone));
assert.ok(!JSON.stringify([...m]).includes(session));
env.TWILIO_TEST_NUMBERS="+16505550124";assert.equal((await info(session)).status,401);
env.TWILIO_TEST_NUMBERS=phone;
await run({action:"logout",session});assert.equal((await info(session)).status,401);
t+=61;
const second=await run({action:"start"});const another=await run({...check,challenge:second.challenge});
t+=31*86400;assert.equal((await info(another.session)).status,401);
console.log("Twilio mock, resend, approval, replay rejection, session expiry, removal and logout passed");
global.fetch=dailyMock;
async function direct(uid,action,options={}){
 return (await obj.fetch(new Request("https://internal/",{method:"POST",body:JSON.stringify({uid,body:{action,...options}})}))).json();
}
const a=await direct("a","address"),b=await direct("b","address");
assert.equal(a.address,(await direct("a","address")).address);
assert.notEqual(a.address,b.address);
assert.ok((await direct("a","create",{target:a.address})).error);
const dial=()=>direct("a","create",{target:b.address,video:true});
let ring=await dial();
assert.equal((await direct("b","inbox")).from,a.address);
assert.equal((await direct("b","inbox")).video,true);
assert.ok((await direct("c","join",ring)).error);
assert.ok((await direct("c","dismiss",ring)).error);
await direct("b","dismiss",ring);
assert.equal((await direct("a","status",ring)).state,"declined");
assert.deepEqual(await direct("b","inbox"),{});
assert.equal((await direct("a","info")).remaining,300);
assert.ok((await dial()).error);t+=16;
ring=await dial();await direct("a","dismiss",ring);
assert.ok((await direct("b","join",ring)).error);
t+=16;ring=await dial();t+=46;assert.deepEqual(await direct("b","inbox"),{});
ring=await dial();assert.equal((await direct("b","join",ring)).state,"active");
assert.equal((await direct("a","status",ring)).video,true);
assert.ok((await direct("a","dismiss",ring)).error);
console.log("Restricted recipient, ringing, cancellation, expiry, decline and answer checks passed");

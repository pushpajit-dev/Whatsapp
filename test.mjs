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

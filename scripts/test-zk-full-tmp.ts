/**
 * Full ZK flow with a throwaway wallet: sign-in, commitment, proof,
 * verification and replay. It writes rows, so it runs against a local
 * server (with a database) unless another host is allowed on purpose
 * (scripts/write-target.ts). Run: bun scripts/test-zk-full-tmp.ts
 */
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { groth16 } from "snarkjs";
import { join } from "node:path";
import { audienceToField, computeCommitment, randomZkSecret } from "../lib/zk";
import { requireWriteTarget } from "./write-target";
const BASE=requireWriteTarget();
const account=privateKeyToAccount(generatePrivateKey());
const address=account.address.toLowerCase();
let cookie="";
async function req(path: string, opts: { method?: string; headers?: Record<string, string>; body?: string } = {}) {
  const res=await fetch(BASE+path,{...opts, headers:{...(opts.headers||{}), ...(cookie?{Cookie:cookie}:{}), Origin:BASE}});
  const sc=res.headers.getSetCookie?.()||[]; for(const c of sc) if(c.startsWith("spiral-session=")) cookie=c.split(";")[0];
  const txt=await res.text(); let j=null; try{j=JSON.parse(txt)}catch{}
  return {status:res.status, txt, j};
}
let r=await req("/api/auth/nonce",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({address})});
const sig=await account.signMessage({message:r.j.data.message});
r=await req("/api/auth/verify",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({address,signature:sig,method:"personal"})});
console.log("verify wallet",r.status,"score",r.j?.data?.score,"verified",r.j?.data?.isVerified);
const secret=randomZkSecret();
const commitment=await computeCommitment(secret, 2);
console.log("commitment",commitment.slice(0,20)+"...");
r=await req("/api/zk/commitment",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({commitment, band:2})});
console.log("register commitment",r.status, r.txt.slice(0,200));
r=await req(`/api/zk/commitment/${commitment}`);
console.log("lookup commitment",r.status, r.txt.slice(0,200));
const audience="test-community-e2e";
const audienceField=audienceToField(audience);
const {proof, publicSignals}=await groth16.fullProve({secret, band:2, thresholdBand:1, audience:audienceField}, join("public","zk","spiral-human.wasm"), join("public","zk","spiral-human.zkey"));
console.log("prove publicSignals[0]==commitment", publicSignals[0]===commitment);
r=await req("/api/zk/verify",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({proof, publicSignals, audience})});
console.log("verify proof (1st)",r.status, r.txt.slice(0,300));
r=await req("/api/zk/verify",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({proof, publicSignals, audience})});
console.log("verify proof REPLAY (2nd)",r.status, r.txt.slice(0,300));
// different audience should be fresh nullifier
r=await req("/api/zk/verify",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({proof, publicSignals, audience:"other-community"})});
console.log("verify proof other-audience (expect INVALID_PROOF, audience mismatch)",r.status, r.txt.slice(0,200));

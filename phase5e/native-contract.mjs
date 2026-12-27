// Phase 5E offline contract: only the two shapes actually accepted in Phase 5D.
// This module constructs data; no sockets, keys, or paid enable switch.
import {target} from '../canary/policy.mjs';
import {extractFinal} from '../canary/storage.mjs';
import {requireIt,objectKeys} from '../production/catalog.mjs';
import {PUBLIC_RATE_VERSION} from '../phase5c/pricing.mjs';
const shapes=Object.freeze({
 gemini: Object.freeze({model:'gemini-nano-banana-3',resolution:'4K',aspect_ratio:'1:1'}),
 openai: Object.freeze({model:'gpt-image-2.6-flare',size:'3840x2160',quality:'high',complexity:'low',background:'opaque',output_format:'png',n:1})
});
export function generationEnvelope(provider,params){
 const t=target(provider),shape=shapes[provider];
 objectKeys(params,['prompt',...Object.keys(shape)]);
 requireIt(typeof params.prompt==='string'&&params.prompt.trim()&&params.prompt.length<=(provider==='gemini'?4000:32000),'invalid generation prompt');
 requireIt(Object.entries(shape).every(([key,value])=>params[key]===value),'Phase 5E only supports the exact accepted canary model and output shape');
 const body=provider==='gemini'?{contents:[{parts:[{text:params.prompt}]}],generationConfig:{responseModalities:['IMAGE'],imageConfig:{aspectRatio:'1:1',imageSize:'4K'}}}:{...shape,prompt:params.prompt};
 return {host:t.host,path:t.path,method:'POST',body,expected_width:t.width,expected_height:t.height,min_reservation_milli:t.reservation_milli};
}
export function assertGenerationScope(provider,item){
 requireIt(!(item.previous_request_id)&&(!item.reference_ids||Array.isArray(item.reference_ids)&&item.reference_ids.length===0),'Reference or edit transport not released');
}
const token=n=>Number.isSafeInteger(n)&&n>=0&&n<=100000000?n:null;
export function usageEstimate(provider,data){
 // Rates frozen to the reviewed Phase 5C public Standard snapshot, not account billing.
 // Missing/contradictory counts are unknown, not zero. Gemini IMAGE-only candidate
 // count is a conditional image-token estimate, not a provider billing statement.
 target(provider);
 let usage,halfNano=null;
 if(provider==='openai'){
   const u=data?.usage??{},d=u.input_tokens_details??{};
   usage={input_tokens:token(u.input_tokens),output_tokens:token(u.output_tokens),total_tokens:token(u.total_tokens),text_input_tokens:token(d.text_tokens),image_input_tokens:token(d.image_tokens)};
   const {input_tokens:i,output_tokens:o,total_tokens:t,text_input_tokens:text,image_input_tokens:image}=usage;
   if(Object.values(usage).every(x=>x!==null)&&i===text+image&&image===0&&t===i+o&&o>0)halfNano=2*(text*5000+image*8000+o*30000);
 }else{
   const u=data?.usageMetadata??{};
   usage={prompt_tokens:token(u.promptTokenCount),candidate_tokens:token(u.candidatesTokenCount),thinking_tokens:token(u.thoughtsTokenCount),total_tokens:token(u.totalTokenCount)};
   const {prompt_tokens:p,candidate_tokens:c,thinking_tokens:h,total_tokens:t}=usage;
   if(Object.values(usage).every(x=>x!==null)&&t===p+c+h&&c>0)halfNano=2*(p*1500+c*30000)+h*15000;
 }
 return {usage,public_rate_version:PUBLIC_RATE_VERSION,pricing_basis:'conditional_public_standard_token_estimate',estimated_usage_cost_usd:halfNano===null?null:halfNano/2e9,estimated_usage_cost_rounded_up_milli:halfNano===null?null:Math.ceil(halfNano/2e6),actual_cost_usd:null,billing_status:'unreconciled',hard_billing_cap:false};
}
export function parseGeneration(provider,params,data){
 generationEnvelope(provider,params);
 const result=extractFinal(provider,data);
 requireIt(result.asset.native_dimension_match,'native dimension mismatch');
 return result;
}

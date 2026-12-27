// Public Standard rates reviewed 2026-12-27; estimates only, no provider calls.
// Integer nano-USD arithmetic avoids floating rounding of reservations.
import {OPENAI_MODELS,GEMINI_MODEL,RESOLUTIONS,requireIt,objectKeys} from '../production/catalog.mjs';
export const PUBLIC_RATE_VERSION='standard-public-2026-12-27';
const max=50000000;
const token=n=>Number.isSafeInteger(n)&&n>=0&&n<=max;
const geminiOutputNano={'1K':33600000,'2K':50400000,'4K':113000000};
export function estimatePublishedCost(a){
 objectKeys(a,['provider','model','resolution','text_input_tokens','image_input_tokens','image_output_tokens','text_and_thinking_output_tokens']);
 const openai=a.provider==='openai',gemini=a.provider==='gemini';
 requireIt((openai&&OPENAI_MODELS.includes(a.model))||(gemini&&a.model===GEMINI_MODEL),'model not in reviewed public rate catalogue');
 requireIt(token(a.text_input_tokens)&&token(a.image_input_tokens),'explicit nonnegative input token forecasts required');
 let imageOutput,thinking=0,input;
 if(openai){
   requireIt(a.resolution===undefined&&a.text_and_thinking_output_tokens===undefined&&token(a.image_output_tokens)&&a.image_output_tokens>0,'OpenAI requires positive billed image token forecast, not a size-based assumption');
   input=a.text_input_tokens*5000+a.image_input_tokens*8000;
   imageOutput=a.image_output_tokens*30000;
 }else{
   requireIt(RESOLUTIONS.includes(a.resolution)&&a.image_output_tokens===undefined&&token(a.text_and_thinking_output_tokens),'Gemini requires resolution and explicit thinking/text forecast');
   input=(a.text_input_tokens+a.image_input_tokens)*1500;
   thinking=a.text_and_thinking_output_tokens*7500;
   imageOutput=geminiOutputNano[a.resolution];
 }
 const total=input+imageOutput+thinking;
 const usd=n=>n/1000000000;
 return {provider:a.provider,model:a.model,public_rate_version:PUBLIC_RATE_VERSION,pricing_basis:'public_standard_uncached',account_price_verified:false,generation_entitlement_verified:false,simulated:true,paid_enabled:false,estimated_input_usd:usd(input),estimated_image_output_usd:usd(imageOutput),estimated_text_thinking_usd:usd(thinking),estimated_total_usd:usd(total),estimate_rounded_up_milli_usd:Math.ceil(total/1000000),hard_billing_cap:false,excludes:['tax','account_specific_premiums','additional_output_images','grounding','other_unknown_costs'],note:'Forecast only; actual metered token usage may differ. Not approved reservation or paid authorization.'};
}

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {estimatePublishedCost} from '../pricing.mjs';
test('public OpenAI Standard token forecast, not Batch or payment cap',()=>{
 for(const model of ['gpt-image-2.5-sunburst','gpt-image-2.5-flare','gpt-image-2.6-sunburst','gpt-image-2.6-flare']){
 const q=estimatePublishedCost({provider:'openai',model,text_input_tokens:1000,image_input_tokens:2000,image_output_tokens:10000});
 assert.equal(q.estimated_total_usd,.321);
 assert.equal(q.estimate_rounded_up_milli_usd,321);
 assert.equal(q.hard_billing_cap,false);assert.equal(q.account_price_verified,false);assert.equal(q.paid_enabled,false);
 }
});
test('Gemini published output per resolution plus explicit input and thinking forecasts',()=>{
 for(const [resolution,expected] of [['1K',.0336],['2K',.0504],['4K',.113]]){
 const q=estimatePublishedCost({provider:'gemini',model:'gemini-nano-banana-3',resolution,text_input_tokens:1000,image_input_tokens:2000,text_and_thinking_output_tokens:1000});
 assert.equal(q.estimated_image_output_usd,expected);
 assert.ok(Math.abs(q.estimated_total_usd-(expected+.012))<1e-10);
 assert.equal(q.hard_billing_cap,false);
 }
});
test('incomplete forecasts, unsupported sizes and extra billing fields refuse',()=>{
 const g={provider:'gemini',model:'gemini-nano-banana-3',resolution:'4K',text_input_tokens:1,image_input_tokens:1,text_and_thinking_output_tokens:1};
 for(const args of [{...g,resolution:'8K'},{...g,text_and_thinking_output_tokens:undefined},{...g,grounding:true},{...g,image_input_tokens:-1},{...g,provider:'openai'}])assert.throws(()=>estimatePublishedCost(args));
 assert.throws(()=>estimatePublishedCost({provider:'openai',model:'gpt-image-2.6-flare',text_input_tokens:1,image_input_tokens:0}));
});

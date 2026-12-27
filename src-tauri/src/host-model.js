function extractModelInfo(doc=document){
 if(typeof doc==='undefined'||!doc||typeof doc.querySelector!=='function')return null;
 const candidates=[
  doc.querySelector('[data-testid="model-selector-trigger"]'),
  doc.querySelector('button[aria-label*="model" i][aria-label*="current:" i],button[aria-label*="模型"][aria-label*="当前："]'),
  doc.querySelector('button[aria-label*="current:"],button[aria-label*="当前："]')
 ];
 const modelBtn=candidates.find(el=>{
  if(!el)return false;
  if(typeof el.getAttribute!=='function')return true;
  if(el.getAttribute('data-testid')==='permissions-selector-trigger')return false;
  const a=el.getAttribute('aria-label')||'';
  return !/(?:permission|权限)/i.test(a);
 })||null;
 if(!modelBtn)return null;
 // The hint may be a separate accessibility node, glued to the name without
 // a space, or separated by line breaks / bidi controls. Normalize before matching.
 const clean=value=>String(value||'').replace(/[\u200b-\u200f\u2060\u2066-\u2069\ufeff]/g,'').replace(/\s+/g,' ')
  .replace(/[\s.!。:：,，;；–—|·(\[（-]*(?:applies\s+to\s*(?:[\/／]btw\b|(?:all |new )?messages?\b)|takes effect (?:after|on)\b|(?:仅)?适用于\s*(?:[\/／]btw\b|(?:此轮次|本轮|下轮|后续|所有|新))|(?:仅)?对\s*(?:[\/／]btw\b|(?:此轮次|本轮|下轮|后续|新))|(?:将)?在\s*(?:此轮次|本轮|下轮|后续).{0,8}生效).*$/i,'').trim();
 const aria=clean(modelBtn.getAttribute('aria-label'));
 const currentMatch=aria.match(/(?:current\s*[:：]|当前[：:])\s*(.+)$/i);
 const fullText=currentMatch?.[1]||clean(modelBtn.innerText);
 if(!fullText)return null;
 const parenMatch=fullText.match(/\(\s*(Extra\s+High|Very\s+High|XHigh|Extra|High|Medium|Low|Minimal|Max|None|Off|Extended|Auto)(?:\s+thinking)?\s*\)/i);
 const wordMatch=parenMatch?null:fullText.match(/\b(Extra\s+High|Very\s+High|XHigh|Extra|High|Medium|Low|Minimal|Max|None|Off|Extended|Auto)\b/i);
 const matched=parenMatch||wordMatch;
 const thinking=matched?matched[1].replace(/\s+/g,' ').trim():null;
 const rawModelName=matched?(fullText.slice(0,matched.index)+' '+fullText.slice(matched.index+matched[0].length)).replace(/\s{2,}/g,' ').trim():fullText;
 let orchestrator=false;
 let modelName=rawModelName;
 if(/^Orchestrator(?:\s+|$)/i.test(modelName)){
  orchestrator=true;
  const rest=modelName.replace(/^Orchestrator\s*/i,'').trim();
  if(rest){
   const unwrapped=rest.match(/^\(([^()]+)\)$/);
   modelName=unwrapped?unwrapped[1].trim():rest;
  }
 }
 return {modelName,thinking:thinking||"默认",orchestrator,fullText};
}

(function(root){
 const TALK_CATEGORIES=[
  {id:"all",label:"全部分组智能轮播"},
  {id:"tsundere",label:"傲娇拌嘴"},
  {id:"coding",label:"写码吐槽"},
  {id:"care",label:"护肝叮嘱"},
  {id:"cosmos",label:"星晶幻想"},
  {id:"cheer",label:"元气打气"},
  {id:"nightOwl",label:"深夜值班"}
 ];
 const CATEGORY_LABEL=Object.fromEntries(TALK_CATEGORIES.map(item=>[item.id,item.label]));
 const formatLine=(line,{mode,name,locale}={},values={})=>{
  const custom=mode==="custom"&&typeof name==="string"?name.trim().slice(0,16):"";
  const defaultName=locale==="en-US"?"human":"人类";
  const address=mode==="zayu"?"杂鱼君":custom;
  let out=(line||"").replace(/\{user(?::([^{}]+))?\}|\{(count|today|step|tools|delta|remaining|version)\}/g,(token,fallback,key)=>
   key?(values[key]??token):(address||fallback||defaultName));
  const resolved=address||defaultName;
  if(/[\u4e00-\u9fff]/.test(resolved)){
   out=out.replace(/([\u4e00-\u9fff，。！？、：；…]) +([\u4e00-\u9fff])|([\u4e00-\u9fff]) +([\u4e00-\u9fff])/g,(m,a,b,c,d)=>{
    const left=a||c,right=b||d;
    return (left.includes(resolved.slice(-1))||right.includes(resolved[0])||m.includes(resolved))?left+right:m;
   });
  }
  return out;
 };
 const normalizeEntry=raw=>{
  if(typeof raw==="string"){
   const text=raw.trim();
   return text?{text,forms:null,honorifics:null,mood:null,weight:1}:null;
  }
  if(raw&&typeof raw==="object"&&typeof raw.text==="string"&&raw.text.trim()){
   const forms=Array.isArray(raw.forms)?raw.forms.filter(f=>typeof f==="string"&&f.trim()).map(f=>f.trim()):null;
   const honorifics=Array.isArray(raw.honorifics)?raw.honorifics.filter(h=>typeof h==="string"&&h.trim()).map(h=>h.trim()):null;
   const mood=typeof raw.mood==="string"&&raw.mood.trim()?raw.mood.trim():null;
   const weight=typeof raw.weight==="number"&&raw.weight>0?Math.min(5,raw.weight):1;
   return{
    id:typeof raw.id==="string"?raw.id:null,
    text:raw.text.trim(),
    forms:forms&&forms.length?forms:null,
    honorifics:honorifics&&honorifics.length?honorifics:null,
    mood,
    weight
   };
  }
  return null;
 };
 const cleanEntries=lines=>{
  if(!Array.isArray(lines))return[];
  const seen=new Set();
  const out=[];
  for(const raw of lines){
   const entry=normalizeEntry(raw);
   if(!entry||seen.has(entry.text))continue;
   seen.add(entry.text);
   out.push(entry);
  }
  return out;
 };
 const FORM_ALIASES={
  "gemini-star-v1":"violet",
  "lin-cat":"pink",
  "genai-pink":"pink",
  "neon-cat":"neon",
  "rainbow-cat":"rainbow"
 };
 const resolveForm=form=>{
  if(typeof form!=="string"||!form.trim())return null;
  const f=form.trim().toLowerCase();
  return FORM_ALIASES[f]||f;
 };
 const matchesContext=(entry,{form,honorificMode}={})=>{
  if(entry.forms&&!entry.forms.includes("*")){
   const resolved=resolveForm(form);
   const raw=typeof form==="string"?form.trim().toLowerCase():null;
   if(!resolved&&!raw)return false;
   const allowed=entry.forms.map(x=>x.trim().toLowerCase());
   if(!allowed.includes(resolved)&&!(raw&&allowed.includes(raw)))return false;
  }
  if(entry.honorifics&&!entry.honorifics.includes("*")){
   if(!honorificMode||!entry.honorifics.includes(honorificMode))return false;
  }
  return true;
 };
 const filterEntries=(entries,ctx={})=>entries.filter(entry=>matchesContext(entry,ctx));
 const ambientPeriod=hour=>{
  if(hour>=23||hour<5)return "lateNight";
  if(hour<9)return "morning";
  if(hour>=11&&hour<14)return "lunch";
  if(hour>=14&&hour<17)return "afternoon";
  if(hour>=17&&hour<21)return "evening";
  return null;
 };
 const MEAL_INTENT_RE=/(?:吃饭|午饭|晚饭|早饭|外卖|饭点|饭盒|饿着|喂饱|开饭|宵夜)|\b(?:lunch(?:time|box)?|dinner|breakfast|go eat|eat first|eat while|hungry)\b/i;
 const SLEEP_INTENT_RE=/(?:睡觉|去睡|早点睡|该睡|困了就睡|熬夜|被子|熄灯|关灯|晚安|睡吧|还不睡|改一行就睡)|\b(?:go to bed|bedtime|asleep|lights out|staying up|sleeping|sleep\.)\b/i;
 const detectLineIntent=text=>{
  if(typeof text!=="string"||!text)return "neutral";
  if(MEAL_INTENT_RE.test(text))return "meal";
  if(SLEEP_INTENT_RE.test(text))return "sleep";
  return "neutral";
 };
 const isIntentAllowedAt=(intent,hour)=>{
  const h=typeof hour==="number"&&Number.isFinite(hour)?((Math.floor(hour)%24)+24)%24:12;
  if(intent==="meal")return (h>=6&&h<10)||(h>=11&&h<14)||(h>=17&&h<21);
  if(intent==="sleep")return h>=22||h<5;
  return true;
 };
 const filterByTimeIntent=(entries,now=new Date())=>{
  const hour=typeof now?.getHours==="function"?now.getHours():12;
  return entries.filter(entry=>isIntentAllowedAt(detectLineIntent(entry.text),hour));
 };
 class Personality{
  constructor(lines,random=Math.random,tags={}){
   this.lines=lines;
   this.random=random;
   this.bags=new Map();
   this.lastPicked=new Map();
   this.lastIdleGroup=null;
   this.shyLines=new Set(tags.shy||[]);
   this.moodByText=new Map();
   this.lineGroupMap=new Map();
   this.groups=this._indexGroups(lines?.talkGroups);
   this._indexMoods(lines);
  }
  _indexMoods(raw){
   if(!raw||typeof raw!=="object")return;
   for(const [k,v] of Object.entries(raw)){
    if(k==="talkGroups"&&v&&typeof v==="object"){
     for(const def of Object.values(v))for(const e of cleanEntries(def?.lines))if(e.mood)this.moodByText.set(e.text,e.mood);
    }else if(k==="ambient"&&v&&typeof v==="object"){
     for(const list of Object.values(v))for(const e of cleanEntries(list))if(e.mood)this.moodByText.set(e.text,e.mood);
    }else if(Array.isArray(v)){
     for(const e of cleanEntries(v))if(e.mood)this.moodByText.set(e.text,e.mood);
    }
   }
  }
  _indexGroups(raw){
   if(!raw||typeof raw!=="object"||Array.isArray(raw))return[];
   const entries=[];
   for(const [key,def] of Object.entries(raw)){
    const pool=cleanEntries(def?.lines);
    if(!pool.length)continue;
    const label=typeof def.label==="string"&&def.label.trim()?def.label.trim():(CATEGORY_LABEL[key]||key);
    entries.push({key,label,entries:pool,lines:pool.map(e=>e.text)});
    for(const entry of pool)if(!this.lineGroupMap.has(entry.text))this.lineGroupMap.set(entry.text,{key,label});
   }
   return entries;
  }
  groupFor(line){
   return this.lineGroupMap.get(line)||null;
  }
  _pickFromPool(bucket,entries,{form,avoid}={}){
   if(!entries.length)return "哼，本喵在呢。";
   const bagKey=`${bucket}:${form||"*"}`;
   let bag=this.bags.get(bagKey);
   const validTexts=new Set(entries.map(e=>e.text));
   if(bag)bag=bag.filter(text=>validTexts.has(text));
   if(!bag||!bag.length){
    // Build fresh shuffle-bag; give matched form-exclusive lines slight extra presence (2nd ticket) when multiple lines exist
    bag=[];
    for(const entry of entries){
     bag.push(entry.text);
     const resolved=resolveForm(form);
     const allowed=entry.forms?entry.forms.map(x=>x.trim().toLowerCase()):[];
     const formBoost=resolved&&allowed.length&&!allowed.includes("*")&&(allowed.includes(resolved)||allowed.includes(String(form).toLowerCase()))&&entries.length>2;
     if(formBoost||entry.weight>=1.5)bag.push(entry.text);
    }
    const prev=avoid||this.lastPicked.get(bagKey);
    if(prev&&bag.length>1){
     const withoutPrev=bag.filter(t=>t!==prev);
     if(withoutPrev.length)bag=withoutPrev;
    }
   }else if(avoid&&bag.length>1){
    const withoutAvoid=bag.filter(t=>t!==avoid);
    if(withoutAvoid.length){
     const idx=Math.floor(this.random()*withoutAvoid.length);
     const chosen=withoutAvoid[idx];
     const removeAt=bag.indexOf(chosen);
     if(removeAt>=0)bag.splice(removeAt,1);
     this.bags.set(bagKey,bag);
     this.lastPicked.set(bagKey,chosen);
     return chosen;
    }
   }
   const idx=Math.floor(this.random()*bag.length);
   const line=bag.splice(idx,1)[0]||"哼，本喵在呢。";
   this.bags.set(bagKey,bag);
   this.lastPicked.set(bagKey,line);
   return line;
  }
  _fallbackIdleEntries(ctx){
   const legacy=filterEntries(cleanEntries(this.lines?.idle),ctx);
   if(legacy.length)return legacy;
   return filterEntries(this.groups.flatMap(g=>g.entries),ctx);
  }
  sayWithMeta(state,{category="all",now=new Date(),form=null,honorificMode=null}={}){
   const ctx={form,honorificMode};
   if(state==="idle"&&this.groups.length){
    const specific=category&&category!=="all"?this.groups.find(group=>group.key===category):null;
    if(specific){
     const pool=filterEntries(specific.entries,ctx);
     const timeFiltered=filterByTimeIntent(pool,now);
     const effective=timeFiltered.length?timeFiltered:(pool.length?pool:specific.entries);
     const text=this._pickFromPool(`idle:${specific.key}`,effective,{form});
     this.lastIdleGroup=specific.key;
     return{text,categoryKey:specific.key,categoryLabel:specific.label};
    }
    const nonEmpty=this.groups.map(g=>{
     const filtered=filterEntries(g.entries,ctx);
     const timeFiltered=filterByTimeIntent(filtered,now);
     return{...g,filtered:timeFiltered.length?timeFiltered:filtered};
    }).filter(g=>g.filtered.length);
    const eligible=nonEmpty.filter(group=>group.key!==this.lastIdleGroup);
    const basePool=eligible.length?eligible:nonEmpty;
    const hour=typeof now?.getHours==="function"?now.getHours():12;
    const weighted=[];
    for(const group of basePool){
     weighted.push(group);
     if((hour>=23||hour<6)&&(group.key==="nightOwl"||group.key==="care"))weighted.push(group);
    }
    const chosen=weighted[Math.floor(this.random()*weighted.length)]||nonEmpty[0];
    if(chosen){
     const text=this._pickFromPool(`idle:${chosen.key}`,chosen.filtered,{form});
     this.lastIdleGroup=chosen.key;
     return{text,categoryKey:chosen.key,categoryLabel:chosen.label};
    }
   }
   const choices=filterEntries(cleanEntries(this.lines?.[state]),ctx);
   const pool=choices.length?choices:this._fallbackIdleEntries(ctx);
   const text=this._pickFromPool(state,pool,{form});
   const group=state==="idle"?this.groupFor(text):null;
   return{text,categoryKey:group?.key||null,categoryLabel:group?.label||null};
  }
  sayAmbient(previous,now=new Date(),{form=null,honorificMode=null,pats=null}={}){
   const ctx={form,honorificMode};
   const period=ambientPeriod(now.getHours());
   const rawPool=period?filterEntries(cleanEntries(this.lines?.ambient?.[period]),ctx):[];
   const pool=rawPool.length?filterByTimeIntent(rawPool,now):[];
   if(pats&&!this.pickPat){
    const Chatter=typeof module==="object"&&module.exports?require("./ambient.js"):root.CatstellaChatter;
    this.pickPat=Chatter?.createPatPicker();
   }
   const offer=this.pickPat?.(pats,now,pool.length||4,this.random);
   if(offer){
    const {today,count}=offer.fields;
    const categories=offer.category==="petReflection"?["petReflection","petDaily"]:["petDaily"];
    for(const category of categories){
     const entries=filterEntries(cleanEntries(this.lines?.[category]),ctx)
      .filter(e=>!e.text.includes("{count}")||count!==null);
     if(!entries.length)continue;
     return this._pickFromPool(category,entries,{form}).replaceAll("{today}",String(today)).replaceAll("{count}",String(count));
    }
   }
   if(pool.length){
    return this._pickFromPool("ambient:"+period,pool,{form,avoid:previous});
   }
   if(rawPool.length){
    const neutral=filterByTimeIntent(this._fallbackIdleEntries(ctx),now);
    return neutral.length?this._pickFromPool("ambient:neutral",neutral,{form,avoid:previous}):undefined;
   }
   if(this.groups.length||cleanEntries(this.lines?.idle).length)return this.say("idle",{now,form,honorificMode});
   return undefined;
  }
  say(state,options){
   return this.sayWithMeta(state,options).text;
  }
  expressionFor(line){
   return this.moodByText.get(line)||(this.shyLines.has(line)?"shy":null);
  }
 }
 Personality.TALK_CATEGORIES=TALK_CATEGORIES;
 if(typeof module==="object"&&module.exports)module.exports={Personality,formatLine,TALK_CATEGORIES,normalizeEntry,filterEntries,detectLineIntent,isIntentAllowedAt,filterByTimeIntent};
 else {root.StarPersonality=Personality;root.CatstellaDialogue={formatLine,TALK_CATEGORIES,detectLineIntent,isIntentAllowedAt};}
})(typeof window==="object"?window:globalThis);

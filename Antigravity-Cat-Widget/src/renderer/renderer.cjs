(async()=>{
 const api=window.widgetApi,$=id=>document.getElementById(id),mascot=$("mascot"),motion=$("motion"),sleepShell=motion.parentElement;
 let snapshot,selected="quota",closed=true,temporary=null,timeout,pointer=null,gesture=0,currentSound=null,hit=null;
 let tapTimer=null,artRenderSequence=0,artReadyNotified=false;
 let personality,talkState,talkLine,sideQuota=null,autoHide,hideAnimation,lastBubbleOpen=null,lastBubbleView,lastTalkMode=null;
 let modelTalkTimer,modelTalkKey,modelTalkTemplate;
 let lastTalkClick=-Infinity,tapChain=Promise.resolve();
 let alertState,alertTimer;
 let consecutiveClicks=0;
 let lastDragQuipAt=0,turnQuotaStep=null,turnStartedAt=0,lastQuotaWarnTier="normal",lastQuotaWarnAt=0;
 const claimedEventIds=new Set();
 const inFlightNoticeClaims=new Set();
 function markLocalClaimed(id){
  if(!id)return;
  claimedEventIds.add(id);
  if(claimedEventIds.size>128){const first=claimedEventIds.values().next().value;claimedEventIds.delete(first);}
 }
 function isLocallyClaimed(id){
  if(!id)return true;
  if(claimedEventIds.has(id))return true;
  const bridgeClaimed=snapshot?.claimedNoticeIds;
  if(Array.isArray(bridgeClaimed)&&bridgeClaimed.includes(id)){
   markLocalClaimed(id);
   return true;
  }
  return false;
 }
 function requestNoticeClaim(id,{surface="desktop",muted=false,onGranted}){
  if(!id||isLocallyClaimed(id)||inFlightNoticeClaims.has(id))return;
  if(typeof api?.claimNotice==="function"){
   inFlightNoticeClaims.add(id);
   Promise.resolve(api.claimNotice(id,surface,Boolean(muted))).then(res=>{
    inFlightNoticeClaims.delete(id);
    if(res?.alreadyClaimed||res?.consumed)markLocalClaimed(id);
    if(res?.granted===true&&typeof onGranted==="function")onGranted();
   }).catch(()=>{
    inFlightNoticeClaims.delete(id);
   });
   return;
  }
  // Fallback only in standalone browser harnesses without Tauri bridge IPC.
  markLocalClaimed(id);
  if(!muted&&typeof onGranted==="function")onGranted();
 }
 const DEFAULT_SW_MOTION_SETTLE_MS=8000;
 function motionSettleMs(){const custom=Number(window.__catstellaMotionSettleMs);return Number.isFinite(custom)&&custom>=50?custom:DEFAULT_SW_MOTION_SETTLE_MS;}
 let motionIdleTimer=0,motionActiveUntil=Date.now()+motionSettleMs(),motionHovering=false,lastMotionSig="";
 function isSoftwareCompositing(){
  const rt=snapshot?.runtime;
  if(typeof rt?.softwareCompositing==="boolean")return rt.softwareCompositing;
  return ["low-mem","low-mem-sw","disable-gpu","disable-gpu-compositing"].includes(rt?.gpuMode);
 }
 function syncMotionPower(){
  clearTimeout(motionIdleTimer);motionIdleTimer=0;
  const sw=isSoftwareCompositing();
  if(document.body.dataset.swCompositing!==String(sw))document.body.dataset.swCompositing=String(sw);
  const hidden=frozen||document.hidden||snapshot?.visibility?.visible===false;
  const isMini=snapshot?.settings?.desktopPresentation==="mini-dock";
  const isSleeping=pet.rest==="sleeping";
  let power="active";
  if(hidden||isMini){
   power="paused";
  }else if(isSleeping){
   // Keep side-quota critical halo pulsing on a visible sleeping pet while character & decorative loops stay idle.
   power="calm";
  }else if(sw){
   const act=snapshot?.modelActivity||{};
   const taskActive=!["idle","offline"].includes(snapshot?.state||"idle")||
    act.waitingUser===true||["model-running","model-waiting","model-error"].includes(act.kind);
   const activeEl=document.activeElement;
   const focusActive=Boolean(activeEl&&activeEl!==document.body&&$("widget")?.contains(activeEl)&&activeEl.matches?.(":focus-visible"));
   const interactiveActive=Boolean(pointer||motionHovering||focusActive||!closed||sideQuota?.tipOpen||
    mascot.dataset.expression||pet.rest==="waking"||mascot.dataset.alertEffect);
   const remainingMs=motionActiveUntil-Date.now();
   if(taskActive||interactiveActive){
    power="active";
   }else if(remainingMs>0){
    power="active";
    motionIdleTimer=setTimeout(syncMotionPower,Math.min(remainingMs+20,60000));
   }else{
    power="calm";
   }
  }
  if(document.body.dataset.motionPower!==power)document.body.dataset.motionPower=power;
  const wantPaused=power==="paused"||isSleeping;
  if(mascot.dataset.paused!==String(wantPaused))mascot.dataset.paused=String(wantPaused);
 }
 function wakeMotionPower(ms=motionSettleMs()){
  const until=Date.now()+ms;
  if(until>motionActiveUntil)motionActiveUntil=until;
  syncMotionPower();
 }
 const talkCtx=()=>({form:snapshot?.settings?.characterPack||"gemini-star-v1",honorificMode:snapshot?.settings?.userHonorificMode||"none"});
 function armBubble(){clearTimeout(autoHide);const focus=document.activeElement;if(!closed&&!(temporary&&temporary===ambientMessage)&&!($("bubble").contains(focus)&&focus.matches(":focus-visible")))autoHide=setTimeout(()=>{closed=true;consecutiveClicks=0;render();},6500);}
 const {formatLine}=window.CatstellaDialogue;
  const dialogueLocale = snap => snap?.effectiveLocale === "en-US" ? "en-US" : snap?.settings?.dialogueLocale || "zh-CN";
 const formatTalk=(line,fields)=>formatLine(line,{mode:snapshot?.settings.userHonorificMode,name:snapshot?.settings.customHonorific,locale:dialogueLocale(snapshot)},fields);
 function bubbleVisibility(open){const bubble=$("bubble");if(lastBubbleOpen===open)return;lastBubbleOpen=open;clearTimeout(hideAnimation);bubble.inert=!open;bubble.setAttribute("aria-hidden",String(!open));if(open){bubble.hidden=false;void bubble.offsetWidth;requestAnimationFrame(()=>{if(lastBubbleOpen)bubble.dataset.open="true";});}else{bubble.dataset.open="false";hideAnimation=setTimeout(()=>{if(!lastBubbleOpen)bubble.hidden=true;},snapshot?.settings.reducedMotion?0:180);}}
 const PetBehavior=window.CatstellaPetBehavior;
 sleepShell.style.setProperty("--agy-wake-duration",PetBehavior.wakeTime+"ms");
 const frameSizes=[];
 let requestedExpression,expressionSource,expressionToken=0;
 const expressionImages={
  proud:document.querySelector(".agy-expression--proud"),
  shy:document.querySelector(".agy-expression--shy"),
  angry:document.querySelector(".agy-expression--angry")
 };
 async function showExpression(kind,force=false){
  if(!force&&kind===requestedExpression)return;
  requestedExpression=kind;
  const token=++expressionToken;
  delete mascot.dataset.expression;
  for(const img of Object.values(expressionImages))img?.removeAttribute("src");
  const image=expressionImages[kind];
  if(!image||!expressionSource)return;
  image.src=expressionSource(kind);
  // Keep idle visible during decoding. A late decode must never revive an old pose.
  try{await image.decode();}catch{return;}
  if(token===expressionToken)mascot.dataset.expression=kind;
 }
 const pet=new PetBehavior(({expression,rest,blink})=>{
  if(rest==="waking"&&mascot.dataset.rest!==rest){
   const offset=new DOMMatrixReadOnly(getComputedStyle(sleepShell).transform).m42;
   sleepShell.style.setProperty("--agy-nuzzle-start",offset+"px");
  }
  void showExpression(expression);
  mascot.dataset.rest=rest;
  mascot.dataset.blink=String(blink);
  syncMotionPower();
 });
 function syncPet(){
  if(!snapshot)return;
  const visible=!document.hidden&&snapshot.visibility?.visible!==false;
  const resting=visible&&["idle","offline","warning","error"].includes(snapshot.state);
  pet.sync({visible,idle:resting&&!pointer,rest:resting&&(!pointer||pet.rest==="sleeping")&&(closed||!snapshot.settings.bubbleOn),
   expressions:snapshot.settings.easterEggs});
 }
 function chooseTalk(express=false,preferredState=null){
  const act=snapshot?.modelActivity;
  const isModelThinking=act&&act.kind==="model-running"&&act.waitingUser!==true;
  talkState=preferredState||(isModelThinking?"thinking":(snapshot.persistentState||snapshot.state));
  const effectiveState=talkState==="offline"&&(Math.random()<0.35?"offline":"idle")||talkState;
  talkLine=personality.say(effectiveState,talkCtx());
  if(express)pet.show(personality.expressionFor(talkLine),"dialogue");
 }
 function syncDialogueDirector(){
  if(!snapshot||!personality)return;
  const s=snapshot.settings;
  const act=snapshot.modelActivity||{};
  const step=act.stepIndex;
  const q=snapshot.quotaWindows||{};
  const activePool=window.CatstellaSideQuota?.resolveHostQuotaPool?.(q,{shareArgonFiveHour:true});
  const q5=activePool?activePool.fiveHour:q.fiveHour;
  const q5Live=q.online!==false&&q.stale!==true&&q.cached!==true&&q.fiveHourStale!==true&&s.manualQuota!==true;
  const q5Known=q5Live&&typeof q5==="number"&&Number.isFinite(q5);
  const owner=snapshot.agyNoticeOwner;
  const desktopOwnsNotice=(owner==null||owner==="desktop")&&s.desktopPresentation!=="mini-dock"&&snapshot.visibility?.visible!==false&&!document.hidden;
  const canPopNotice=desktopOwnsNotice&&s.bubbleOn;

  // Track turn start time quietly (foreground work / 16s / quota delta update the live capsule only, zero popup spam).
  if(act.kind==="model-running"&&Number.isSafeInteger(step)){
   const runKey=act.eventId||`run:${step}`;
   if(turnQuotaStep!==runKey){
    turnQuotaStep=runKey;
    if(!turnStartedAt)turnStartedAt=Number.isFinite(act.startedAt)&&act.startedAt>0?act.startedAt:Date.now();
   }
  }

  // P0: Urgent interruptions (running+waitingUser OR model-waiting OR model-error).
  // Bridge atomically arbitrates each canonical eventId across Pet, Mini Dock, and Web.
  // Muted events (owner==="none" or !bubbleOn) are consumed as muted so unmuting never replays;
  // when Web owns notices (owner==="web"), Desktop does not consume so Web can claim once.
  const isWaiting=(act.waitingUser===true||act.kind==="model-waiting")&&Number.isSafeInteger(step);
  const isError=act.kind==="model-error"&&Number.isSafeInteger(step)&&(!Number.isFinite(act.expiresAt)||act.expiresAt>Date.now());
  const claimSurface=s.desktopPresentation==="mini-dock"?"mini-dock":"desktop";
  const globallyMuted=owner==="none"||!s.bubbleOn;
  if(isWaiting){
   const eid=act.eventId?`wait:${act.eventId}`:`wait:${step}`;
   if(globallyMuted){
    requestNoticeClaim(eid,{surface:claimSurface,muted:true});
   }else if(canPopNotice){
    requestNoticeClaim(eid,{surface:claimSurface,muted:false,onGranted:()=>{
     wakeMotionPower();
     const line=personality.say("model-waiting",talkCtx());
     message("需要你确认喵",formatTalk(line,{step,tools:formatModelTools(act.tools)||"审批"}),"Antigravity 正在等你审批或回复",9000,"点此继续","talk");
     pet.show("shy","system");
     play("release");
    }});
   }
  }else if(isError){
   const eid=act.eventId?`err:${act.eventId}`:`err:${step}`;
   if(globallyMuted){
    requestNoticeClaim(eid,{surface:claimSurface,muted:true});
   }else if(canPopNotice){
    requestNoticeClaim(eid,{surface:claimSurface,muted:false,onGranted:()=>{
     wakeMotionPower();
     const line=personality.say("model-error",talkCtx());
     message("哎呀出错了",formatTalk(line,{step}),"",7000,"本机 Antigravity 日志","talk");
     pet.show("angry","system");
    }});
   }
  }

  // P1: Background long-task completion ping ONLY (independent of quota delta; silent when host is focused).
  if(act.kind==="model-done"&&Number.isSafeInteger(step)){
   const eid=act.eventId?`done:${act.eventId}`:`done:${step}`;
   const elapsedMs=Number.isFinite(act.elapsedMs)&&act.elapsedMs>0
    ? act.elapsedMs
    : (turnStartedAt>0?Math.max(0,Date.now()-turnStartedAt):0);
   const customLongMs=Number(window.__catstellaLongTaskMs);
   const longTaskThresholdMs=Number.isFinite(customLongMs)&&customLongMs>=50?customLongMs:30_000;
   const hostFocused=snapshot.visibility?.effectiveForeground==="host";
   if(globallyMuted){
    requestNoticeClaim(eid,{surface:claimSurface,muted:true});
   }else if(elapsedMs>=longTaskThresholdMs&&!hostFocused&&canPopNotice&&closed&&!temporary){
    requestNoticeClaim(eid,{surface:claimSurface,muted:false,onGranted:()=>{
     const secs=Math.max(1,Math.round(elapsedMs/1000));
     const durText=secs>=60?`${Math.floor(secs/60)}分${secs%60?secs%60+"秒":""}`:`${secs}秒`;
     wakeMotionPower();
     message("任务跑完啦喵",`后台任务已完成（耗时 ${durText}）`,`第 ${step} 步已结束，可切回查看结果`,5600,"长任务完成提醒","talk");
     play("release");
    }});
   }
   turnQuotaStep=null;turnStartedAt=0;
  }else if(act.kind!=="model-running"&&act.waitingUser!==true){
   turnQuotaStep=null;turnStartedAt=0;
  }

  // P1: First-time crossing into low (<=30%) or critical (<=15%) 5h quota tier.
  // Never advance lastQuotaWarnTier while an open bubble/temporary notice blocks delivery,
  // and allow escalation from low -> critical without waiting out the 30-minute low cooldown.
  if(q5Known){
   const tier=q5<=15?"critical":q5<=30?"low":"normal";
   const rank={normal:0,low:1,critical:2};
   if(rank[tier]<rank[lastQuotaWarnTier]){
    lastQuotaWarnTier=tier;
    if(tier==="normal"&&q5>35)lastQuotaWarnAt=0;
   }else if(rank[tier]>rank[lastQuotaWarnTier]){
    if(!canPopNotice){
     lastQuotaWarnTier=tier;
    }else{
     const escalatingToCritical=tier==="critical"&&lastQuotaWarnTier!=="critical";
     const cooldownReady=escalatingToCritical||Date.now()-lastQuotaWarnAt>30*60_000;
     if(cooldownReady&&closed&&!temporary){
      lastQuotaWarnAt=Date.now();
      lastQuotaWarnTier=tier;
      wakeMotionPower();
      const warnLine=personality.say("warning",talkCtx());
      message(tier==="critical"?"额度告急喵！":"额度提醒",warnLine,`5h 剩余 ${Math.round(q5)}%`,6000,"独立耐力条同步","talk");
     }
    }
   }
  }
 }
 function syncAlertEffect(){
  const state=snapshot.state==="error"?"error":snapshot.persistentState||snapshot.state;
  if(state===alertState)return;
  alertState=state;
  clearTimeout(alertTimer);
  delete mascot.dataset.alertEffect;
  if(state!=="warning"&&state!=="error")return;
  mascot.dataset.alertEffect=state;
  alertTimer=setTimeout(()=>delete mascot.dataset.alertEffect,2400);
 }
 const modelToolLabels={run_command:"终端命令",read_file:"读文件",write_file:"写文件",edit_file:"改文件",search_web:"联网搜索",schedule:"定时任务",manage_task:"后台任务",manage_subagents:"子代理",invoke_subagent:"子代理",ask_question:"向你提问",list_plugin_accounts:"插件账号",search_marketplace:"插件市场"};
 const formatModelTools=tools=>{
  if(dialogueLocale(snapshot)==="en-US"){
   const names=Array.isArray(tools)?tools:[];
   return names.length===1?({run_command:"shell",read_file:"read",write_file:"write",edit_file:"edit",search_web:"search"}[names[0]]||"tool"):names.length?names.length+" tools":"task";
  }
  const labels=[...(Array.isArray(tools)?tools:[])].map(name=>modelToolLabels[name]||name).slice(0,3);return labels.join(" · ");};
 function describeActivityPhase(act){
  if(!act)return null;
  const expired=Number.isFinite(act.expiresAt)&&act.expiresAt<=Date.now();
  const tools=Array.isArray(act.tools)?act.tools:[];
  if(act.waitingUser===true||act.kind==="model-waiting"){
   return {phase:"waiting",icon:"✋",label:"等待确认",toolsText:formatModelTools(tools)||"等待审批",step:act.stepIndex};
  }
  if(act.kind==="model-error"&&!expired){
   return {phase:"error",icon:"⚠",label:"执行受阻",toolsText:formatModelTools(tools)||"请查看日志",step:act.stepIndex};
  }
  if(act.kind==="model-running"){
   let label="思考规划";
   if(tools.some(t=>t==="invoke_subagent"||t==="manage_subagents"))label="子代理并行";
   else if(tools.some(t=>t==="run_command"||t==="manage_task"))label="运行命令";
   else if(tools.some(t=>t==="edit_file"||t==="write_file"))label="编辑文件";
   else if(tools.some(t=>t==="search_web"||t==="read_file"))label="查阅资料";
   return {phase:"running",icon:"⚡",label,toolsText:formatModelTools(tools),step:act.stepIndex};
  }
  return null;
 }
 function modelTalk(){
  const activity=snapshot?.modelActivity||{};
  const {stepIndex,expiresAt}=activity;
  const kind=activity.waitingUser===true?"model-waiting":activity.kind;
  // Low-noise: only surface model-waiting / model-error on the talk page; routine steps stay silent
  if(kind!=="model-waiting"&&kind!=="model-error"){
   modelTalkKey=null;
   return "";
  }
  if(!Number.isSafeInteger(stepIndex)||expiresAt!==undefined&&expiresAt<=Date.now()||!snapshot.dialogue[kind]){
   modelTalkKey=null;
   return "";
  }
  const key=`${kind}:${stepIndex}:${expiresAt}`;
  if(key!==modelTalkKey){modelTalkKey=key;modelTalkTemplate=personality.say(kind,talkCtx());}
  return formatTalk(modelTalkTemplate,{step:stepIndex,tools:formatModelTools(activity.tools)||"任务"});
 }
 function scheduleModelTalk(){
  clearTimeout(modelTalkTimer);
  const delay=snapshot?.modelActivity?.expiresAt-Date.now();
  if(delay>0)modelTalkTimer=setTimeout(render,delay+5);
 }
 const hasWebData=()=>Boolean(snapshot?.webCompanion?.online||snapshot?.webCompanion?.quota);
 const getPages=()=>{
  const list=["quota"];
  if(hasWebData())list.push("webQuota");
/* @byok-dev-start */
  if(snapshot?.byok?.available)list.push("claudeGpt");
/* @byok-dev-end */
  list.push("talk","today","latest");
  return list;
 };
 const format=v=>typeof v==="number"?v.toLocaleString(window.CatstellaI18n?.getLocale() || "zh-CN"):"—";
 const tapSounds=new Map();
 function stopSound(){gesture++;if(currentSound){currentSound.pause();currentSound=null;}tapSounds.clear();}
 async function play(kind){
  if(!snapshot?.settings.sound||snapshot.settings.volume===0)return;
  const token=++gesture;
  if(!tapSounds.has(kind))tapSounds.set(kind,Promise.resolve(api.audio(kind)).then(payload=>{
   if(!payload)return null;
   const audio=new Audio(payload.url);audio.volume=payload.effectiveVolume;return audio;
  }).catch(()=>null));
  const audio=await tapSounds.get(kind);if(token!==gesture||!audio)return;
  currentSound?.pause();currentSound=audio;
  audio.currentTime=0;audio.play().catch(()=>{});
 }
 async function paintArtwork(pack,frames,artKey){
  const pixels=(snapshot.displayScale||snapshot.settings.scale||220)*window.devicePixelRatio;
  const size=!frames?.idle&&frameSizes.find(n=>n>=pixels);
  if(size)artKey+=":"+size;
  if(mascot.dataset.characterPack===pack&&mascot.dataset.artKey===artKey)return;
  const sequence=++artRenderSequence;
  const packChanged=mascot.dataset.characterPack!==pack;
  if(mascot.dataset.artReady!=="true"||packChanged)mascot.dataset.artReady="false";
  mascot.dataset.characterPack=pack;mascot.dataset.artKey=artKey;
  const version=artKey.replace(/[^a-z0-9]/gi,"-");
  const base="../../assets/character-packs/gemini-star-v1/frames/";
  const files={idle:"idle.png",blink:"blink.png",proud:"proud-v3.png",sad:"sad.png",shy:"shy.png",angry:"sad.png"};
  const idleEl=document.querySelector(".agy-frame--idle");
  const blinkEl=document.querySelector(".agy-frame--blink");
  const source=frame=>{
   const fallbackFile=files[frame]||files.idle;
   const file=size?fallbackFile.replace(".png","."+size+".webp"):fallbackFile;
   const url=frames?.[frame]||(frame==="angry"?frames?.sad:null)||frames?.idle||base+file;
   return url+(url.includes("?")?"&":"?")+"v="+version;
  };
  if(idleEl)idleEl.src=source("idle");
  if(blinkEl)blinkEl.src=source("blink");
  expressionSource=source;
  void showExpression(requestedExpression,true);
  const images=[idleEl,blinkEl].filter(Boolean);
  await Promise.all(images.map(image=>image.decode?Promise.race([image.decode().catch(()=>{}),new Promise(resolve=>setTimeout(resolve,2500))]):Promise.resolve()));
  if(sequence!==artRenderSequence)return;
  mascot.dataset.artReady="true";syncSideQuota();wakeMotionPower();
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  if(!artReadyNotified&&typeof api.ready==="function"){
   artReadyNotified=true;
   api.ready();
  }
 }
 function syncSideQuota(dragging=Boolean(pointer?.dragging||miniDragging)){
  if(!sideQuota||!snapshot)return;
  mascot.dataset.facing=snapshot.facing||"right";
  sideQuota.update({snapshot,mainBubbleVisible:!closed&&snapshot.settings.bubbleOn,dragging,artReady:mascot.dataset.artReady==="true"});
 }
 function syncArtwork(){
  if(!snapshot)return;
  const selectedPack=snapshot.settings.characterPack;
  const frames=snapshot.characterPacks?.find(item=>item.id===selectedPack)?.frames;
  const pack=frames?.idle?selectedPack:"gemini-star-v1";
  void paintArtwork(pack,frames,pack+":"+(snapshot.artVersion||"0"));
 }
 window.addEventListener("resize",syncArtwork);
 function renderMiniDock(s){
  const dock=$("mini-dock");
  if(!dock)return;
  const isMini=s.desktopPresentation==="mini-dock";
  mascot.dataset.presentation=isMini?"mini-dock":"pet";
  dock.hidden=!isMini;
  if(!isMini)return;
  const resolve=window.CatstellaSideQuota?.resolveSideQuotaMetrics;
  const metrics=typeof resolve==="function"?resolve(snapshot):null;
  const rem=metrics&&Number.isFinite(metrics.fiveHour)?metrics.fiveHour:null;
  const known=rem!==null;
  const usedMode=metrics?.metricMode==="used";
  const shown=known?Math.max(0,Math.min(100,Math.round(usedMode?100-rem:rem))):null;
  const valEl=$("mini-dock-val"),fillEl=$("mini-dock-fill"),crestEl=$("mini-dock-crest"),qBtn=$("mini-dock-quota");
  const level=!known?"normal":rem<=15?"critical":rem<=30?"low":"normal";
  dock.dataset.level=level;
  const act=snapshot?.modelActivity||{};
  const phaseInfo=describeActivityPhase(act);
  const waiting=phaseInfo?.phase==="waiting";
  const failed=phaseInfo?.phase==="error";
  const running=phaseInfo?.phase==="running";
  dock.dataset.alert=waiting?"waiting":failed?"error":running?"running":"";
  if(valEl)valEl.textContent=known?(shown+"%"):"—";
  if(fillEl)fillEl.style.width=(known?shown:0)+"%";
  if(crestEl)crestEl.textContent=metrics?.orchestrator?"◈":"✦";
  if(qBtn){
   const srcLabel=metrics?.source==="web"?"Gemini Web":"Antigravity";
   const wRem=metrics&&Number.isFinite(metrics.weekly)?metrics.weekly:null;
   const wShown=wRem!==null?Math.max(0,Math.min(100,Math.round(usedMode?100-wRem:wRem))):null;
   const weekTxt=wShown!==null?` · 1周 ${wShown}%`:"";
   const modeTxt=usedMode?"已用":"剩余";
   const alertTxt=phaseInfo?` · ${phaseInfo.label}${phaseInfo.toolsText?" ("+phaseInfo.toolsText+")":""}`:"";
   qBtn.title=`${srcLabel} 5h ${modeTxt} ${known?shown+"%":"未知"}${weekTxt}${alertTxt}（悬停查看可用额度 · 拖动浮窗）`;
  }
 }
 function render(){
  if(!snapshot)return;const s=snapshot.settings,l=snapshot.ledger,pages=getPages();
  if(!pages.includes(selected))selected="quota";
  syncPet();
  const bubbleView=temporary||selected;
  if(bubbleView!==lastBubbleView){lastBubbleView=bubbleView;$("bubble-body").scrollTop=0;}
  syncArtwork();
  renderGeometry(s);
  renderMiniDock(s);
  mascot.dataset.state=snapshot.state;mascot.dataset.dock=snapshot.dockSide||"";mascot.dataset.facing=snapshot.facing||"left";mascot.dataset.reducedMotion=String(s.reducedMotion);
  syncAlertEffect();
  mascot.style.setProperty("--bubble-tint",/^#[0-9a-f]{6}$/i.test(s.bubbleTint||"")&&s.bubbleTint.toLowerCase()!=="#eee6ff"?s.bubbleTint:"");mascot.style.setProperty("--bubble-alpha",typeof s.bubbleOpacity==="number"&&s.bubbleOpacity!==98?String(Math.min(100,Math.max(30,s.bubbleOpacity))/100):"");
  bubbleVisibility(!closed&&s.bubbleOn);syncSideQuota();
  const act=snapshot.modelActivity||{};
  const nextMotionSig=[snapshot.state,act.kind||"",act.waitingUser?"1":"0",snapshot.dreamSkin?.themePreset||"",s.characterPack||"",snapshot.quotaWindows?.fiveHour??"",snapshot.quotaWindows?.weekly??""].join("|");
  if(lastMotionSig&&nextMotionSig!==lastMotionSig)wakeMotionPower();
  lastMotionSig=nextMotionSig;
  syncMotionPower();
  for(const id of ["quota","web-quota-panel","byok-panel","value","detail","meta"])if($(id))$(id).hidden=true;$("page").textContent=(pages.indexOf(selected)+1)+" / "+pages.length;
  $("value").lang=(temporary?temporary.kind==="talk":selected==="talk")&&dialogueLocale(snapshot)==="en-US"?"en-US":"zh-CN";
  $("value").classList.toggle("agy-phrase",temporary?temporary.kind==="talk":selected==="talk");
  if(temporary){$("title").textContent=temporary.title;$("value").hidden=false;$("value").textContent=temporary.kind==="talk"?formatTalk(temporary.body):temporary.body;$("detail").hidden=!temporary.detail;$("detail").textContent=temporary.detail||"";$("meta").hidden=!temporary.meta;$("meta").textContent=temporary.meta||"";return;}
  if(selected==="quota"){
   $("quota").hidden=false;
   const q=snapshot.quotaWindows;
   const tag=$("model-tag");
   if(tag){
    if(q?.modelInfo){
     tag.hidden=false;
     if(!tag.firstElementChild){
      const left=document.createElement("span");
      left.className="model-tag-left";
      const orch=document.createElement("span");
      orch.className="orch-inline-badge";
      orch.title="编排器模式 (Orchestrator)";
      orch.setAttribute("aria-label","编排器模式");
      orch.hidden=true;
      orch.innerHTML='<svg viewBox="-10.5 -10.5 21 21" width="14" height="14" aria-hidden="true"><defs><linearGradient id="pet-tag-orch-g" x1="-5" y1="-6" x2="5" y2="6" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#5cf2b4"/><stop offset="52%" stop-color="#84ecff"/><stop offset="100%" stop-color="#e5fff6"/></linearGradient></defs><circle cx="0" cy="0" r="8.4" fill="#1b1433" stroke="#d8b263" stroke-width="1.25"/><circle cx="0" cy="-8.4" r="1.1" fill="#f7e29c"/><circle cx="0" cy="8.4" r="1.1" fill="#f7e29c"/><circle cx="-8.4" cy="0" r="1.1" fill="#f7e29c"/><circle cx="8.4" cy="0" r="1.1" fill="#f7e29c"/><circle cx="0" cy="0" r="6.2" fill="#120d26" stroke="rgba(116,245,204,0.42)" stroke-width="0.65"/><path d="M-4.35 -4.9 L4.35 -4.9 L1.25 0 L4.35 4.9 L-4.35 4.9 L-1.25 0 Z" fill="url(#pet-tag-orch-g)" stroke="#0f2f2b" stroke-width="0.55" stroke-linejoin="round"/><path d="M0 -1.35 L0.95 0 L0 1.35 L-0.95 0 Z" fill="#f5fffb" opacity="0.88"/></svg>';
      const model=document.createElement("span");
      model.className="model-tag-name";
      left.append(orch,model);
      const thinking=document.createElement("span");
      thinking.className="thinking-badge";
      tag.replaceChildren(left,thinking);
     }
     const rawModel=window.CatstellaSideQuota.cleanModelLabel(q.modelInfo.modelName)||"Antigravity";
     const isOrch=Boolean(q.modelInfo.orchestrator||/^orchestrator(?:\s+|$)/i.test(rawModel)||/^orchestrator(?:\s+|$)/i.test(q.modelInfo.fullText||""));
     const stripped=isOrch?rawModel.replace(/^Orchestrator\s*/i,"").replace(/^\(([^()]+)\)$/,"$1").trim():rawModel;
     const model=stripped||rawModel;
     const thinking="思考: "+(window.CatstellaSideQuota.cleanModelLabel(q.modelInfo.thinking)||"默认");
     const orchEl=tag.firstElementChild?.firstElementChild;
     const nameEl=tag.firstElementChild?.lastElementChild;
     tag.dataset.orchestrator=String(isOrch);
     tag.title=isOrch?`编排器模式 · ${model} · ${thinking}`:`${model} · ${thinking}`;
     if(orchEl)orchEl.hidden=!isOrch;
     if(nameEl&&nameEl.textContent!==model)nameEl.textContent=model;
     if(tag.lastElementChild.textContent!==thinking)tag.lastElementChild.textContent=thinking;
    }else{
     tag.hidden=true;
    }
   }
   const runEl=$("run-status");
   if(runEl){
    const phaseInfo=describeActivityPhase(snapshot.modelActivity);
    runEl.hidden=!phaseInfo;
    if(phaseInfo){
     runEl.dataset.phase=phaseInfo.phase;
     if(!runEl.firstElementChild){
      const t=document.createElement("span");t.className="agy-run-status__text";
      const st=document.createElement("span");st.className="agy-run-status__step";
      runEl.replaceChildren(t,st);
     }
     const text=`${phaseInfo.icon} ${phaseInfo.label}${phaseInfo.toolsText?" · "+phaseInfo.toolsText:""}`;
     const stepTxt=Number.isSafeInteger(phaseInfo.step)?`#${phaseInfo.step}`:"";
     if(runEl.firstElementChild.textContent!==text)runEl.firstElementChild.textContent=text;
     if(runEl.lastElementChild.textContent!==stepTxt)runEl.lastElementChild.textContent=stepTxt;
     runEl.title=text;
    }
   }
   const quota=window.CatstellaSideQuota.resolveHostQuotaPool(q,{shareArgonFiveHour:true});
   const isArgon=quota.pool==="argon";
   const isClaudeGpt=quota.pool==="claudeGpt"&&!s.manualQuota;
   $("title").textContent=isClaudeGpt?"Claude / GPT":"Gemini Models";
   const oldHost=q?.online===false||q?.stale===true;
   const fiveVal=s.manualQuota?s.manualPercent:oldHost?null:quota.fiveHour;
   const weekVal=s.manualQuota?s.manualWeeklyPercent:oldHost?null:quota.weekly;
   const fiveReset=s.manualQuota||oldHost?"":quota.fiveHourReset;
   const weekReset=s.manualQuota||oldHost?"":quota.weeklyReset;
   if($("label-5h"))$("label-5h").textContent=isClaudeGpt?"5 小时 (Claude / GPT)":isArgon?"5 小时 (共享)":"5 小时";
   if($("label-week"))$("label-week").textContent=isClaudeGpt?"1 周 (Claude / GPT)":isArgon?"1 周 (Argon WTU)":"1 周";

   for(const [suffix,value,resetStr] of [["",fiveVal,fiveReset],["-week",weekVal,weekReset]]){
    const known=typeof value==="number";
    $("percent"+suffix).textContent=known?Math.round(value)+"%":"—";
    $("fill"+suffix).style.width=known?value+"%":"100%";
    $("track"+suffix).dataset.known=String(known);
    $("track"+suffix).dataset.level=!known?"unknown":value<=10?"critical":value<=30?"low":"normal";
    $("percent"+suffix).dataset.level=$("track"+suffix).dataset.level;
    if(known)$("track"+suffix).setAttribute("aria-valuenow",value);else $("track"+suffix).removeAttribute("aria-valuenow");
    const rEl=$(suffix===""?"reset-5h":"reset-week");
    if(rEl)rEl.textContent=resetStr;
   }
   const wc=snapshot.webCompanion;
   const webRem5=wc?.online&&wc.quota?(Number.isFinite(wc.quota.fiveHourRemainingPct)?wc.quota.fiveHourRemainingPct:(typeof wc.quota.fiveHourUsedPct==="number"?Math.max(0,100-wc.quota.fiveHourUsedPct):null)):null;
   const webBrief=wc?.online&&wc.quota?(webRem5!==null?(" · Web 5h 剩余 "+Math.round(webRem5)+"%"):(wc.quota.dailyTotal!=null?(" · Web 今日 "+wc.quota.dailyTotal+" 次"):"")):"";
   let extraHint="";
   if(!oldHost&&isArgon&&quota.geminiWeek!=null)extraHint=" · 通用周额度余 "+Math.round(quota.geminiWeek)+"%";
   else if(!oldHost&&!isArgon&&quota.argonWeek!=null)extraHint=" · 🪐 Argon 余 "+Math.round(quota.argonWeek)+"%";
   const qSampleTs=Number.isFinite(q?.observedAt)?q.observedAt:(Number.isFinite(q?.fetchedAt)?q.fetchedAt:null);
   const fmtAgySample=ts=>Number.isFinite(ts)&&ts>0&&ts<=Date.now()+60000?new Date(ts).toLocaleString(window.CatstellaI18n?.getLocale() || "zh-CN",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"}):"";
   const agySampleHint=!s.manualQuota&&qSampleTs&&(q?.online===false||q?.stale||q?.cached)?(" · 上次 "+fmtAgySample(qSampleTs)):"";
   const mainCaption=s.manualQuota?"手动记录":q?.status==="cdp-disabled"?"未开启 AGY 调试通道 · 请在设置配置后重启 AGY":q?.online===false?("宿主已断连 · 待重连"+agySampleHint):q?.stale?("读数已过期 · 待更新"+agySampleHint):q?.cached?("上次读取"+agySampleHint):"";
   $("caption").textContent=mainCaption+extraHint+webBrief;
   $("meta").textContent="";
  }else if(selected==="webQuota"){
   const wc=snapshot.webCompanion||{},wq=wc.quota||{};
   const fmtSample=ts=>Number.isFinite(ts)&&ts>0&&ts<=Date.now()+60000?new Date(ts).toLocaleString(window.CatstellaI18n?.getLocale() || "zh-CN",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"}):"未知";
   $("web-quota-panel").hidden=false;
   $("title").textContent="Gemini Web · 伴侣";
   $("web-status-text").textContent=wc.online?(wc.active?"🟢 网页活跃同步中":"🟢 浏览器已联动"):"⚪ 已断连（等待重连）";
   $("web-model-badge").textContent=wq.displaySource==="official"?"官方账本":wq.displaySource==="estimate"?"会话估算":(wq.lastModel||"Web");
   const rem5=wc.online?(Number.isFinite(wq.fiveHourRemainingPct)?wq.fiveHourRemainingPct:(typeof wq.fiveHourUsedPct==="number"?Math.max(0,100-wq.fiveHourUsedPct):null)):null;
   const remW=wc.online?(Number.isFinite(wq.weeklyRemainingPct)?wq.weeklyRemainingPct:(typeof wq.weeklyUsedPct==="number"?Math.max(0,100-wq.weeklyUsedPct):null)):null;
   if(!wc.online){
    if($("web-5h-label"))$("web-5h-label").textContent="剩余额度 (5h)";
    $("web-5h-count").textContent="—";
    if($("web-daily-label"))$("web-daily-label").textContent="每周剩余 (1w)";
    $("web-daily-count").textContent="—";
   }else{
    if(rem5!==null){
     if($("web-5h-label"))$("web-5h-label").textContent=wq.displaySource==="estimate"?"5h 估算剩余":"剩余额度 (5h)";
     $("web-5h-count").textContent="剩余 "+Math.round(rem5)+"%";
    }else{
     if($("web-5h-label"))$("web-5h-label").textContent="近 5h 调用";
     $("web-5h-count").textContent=wq.window5hTotal==null?"待同步":wq.window5hTotal+" 次";
    }
    if(remW!==null){
     if($("web-daily-label"))$("web-daily-label").textContent="每周剩余 (1w)";
     $("web-daily-count").textContent="剩余 "+Math.round(remW)+"%";
    }else if(wq.dailyTotal!=null){
     if($("web-daily-label"))$("web-daily-label").textContent="今日累计对话";
     $("web-daily-count").textContent=wq.dailyTotal+" 次";
    }else{
     if($("web-daily-label"))$("web-daily-label").textContent="每周限额 (1w)";
     $("web-daily-count").textContent="待同步";
    }
   }
   if($("web-split-label"))$("web-split-label").textContent="当前会话负载";
   const load=[];
   if(wc.online&&wq.sessionTurns!=null)load.push(wq.sessionTurns+" 轮");
   if(wc.online&&wq.sessionTokensEst!=null)load.push("~"+(wq.sessionTokensEst/1000).toFixed(1)+"k");
   $("web-model-split").textContent=load.join(" · ")||(wc.online?"待同步":"—");
   $("meta").hidden=false;$("meta").textContent=!wc.online?("上次采样: "+fmtSample(wq.fiveSampleAt||wq.weekSampleAt)):wq.resetHint?("重置时间: "+wq.resetHint):"与浏览器扩展实时联动中";
/* @byok-dev-start */
  }else if(selected==="claudeGpt"){
   const b=snapshot.byok||{},ap=b.activeProvider,choices=Array.isArray(b.enabledModelChoices)?b.enabledModelChoices:[];
   const statusMap={online:"🟢 联通正常",warning:"🟡 待测速",error:"🔴 连接异常",disabled:"⚪ 未启用"};
   $("byok-panel").hidden=false;
   $("title").textContent=ap?.name?("BYOK · "+ap.name):"BYOK 模型网关";
   $("byok-status-text").textContent=ap?(statusMap[ap.status]||"🟡 待测速"):"⚪ 未配置供应商";
   $("byok-model-badge").textContent=ap?.activeModel||"未选模型";
   $("byok-model-badge").title="点击打开模型网关设置";
   const canCycle=choices.length>1;
   if($("byok-model-prev"))$("byok-model-prev").hidden=!canCycle;
   if($("byok-model-next"))$("byok-model-next").hidden=!canCycle;
   const balText=ap?.balance?.formatted||"";
   if($("byok-balance-row"))$("byok-balance-row").hidden=!balText;
   if($("byok-balance-badge")&&balText)$("byok-balance-badge").textContent=balText;
   $("byok-ping").textContent=typeof ap?.pingMs==="number"?("⚡ "+ap.pingMs+" ms"):(ap?.enabled?"点此测速":"未启用");
   $("byok-requests").textContent=(typeof b.todayRequests==="number"?b.todayRequests:0)+" 次";
   $("meta").hidden=false;$("meta").textContent=(b.gatewayOnline?("网关 127.0.0.1:"+b.port):"网关离线")+" · 点卡片测速查余";
/* @byok-dev-end */
  }else if(selected==="today"){
   $("title").textContent="今日用量 · 本机";$("value").hidden=false;$("value").textContent=format(l.todayTokens.total);$("detail").hidden=false;
   $("detail").textContent="输入 "+format(l.todayTokens.prompt)+" · 缓存 "+format(l.todayTokens.cache)+" · 输出 "+format(l.todayTokens.output);
   $("meta").hidden=false;$("meta").textContent=l.todaySteps+" 个模型步骤 · "+(l.partial?"部分字段缺失":snapshot.source.coverage||"只读日志");
  }else if(selected==="latest"){
   const r=l.latest;$("title").textContent="最近模型步骤";$("value").hidden=false;$("value").textContent=format(r?.tokens.total);$("detail").hidden=false;$("detail").textContent=r?"输入 "+format(r.tokens.input)+" · 输出 "+format(r.tokens.output):"尚无数值记录";
   $("meta").hidden=false;$("meta").textContent=r?"本机记录":"等待真实会话记录";
  }else{$("title").textContent="喵言喵语";$("value").hidden=false;$("value").classList.add("agy-phrase");const nextTalkState=snapshot.persistentState||snapshot.state;if(!talkLine){chooseTalk();}else if(talkState!==nextTalkState){talkState=nextTalkState;if(closed)chooseTalk();}const statusLine=modelTalk();const talkMode=statusLine?"model":"idle";if(!closed&&lastTalkMode==="model"&&talkMode!=="model"&&!temporary)armBubble();lastTalkMode=talkMode;$("value").textContent=statusLine||formatTalk(talkLine);$("meta").hidden=false;$("meta").textContent=statusLine?"本机 Antigravity 日志":"点点本喵，再聊一句";}
  if(selected!=="talk"){lastTalkMode=null;$("value").classList.remove("agy-phrase");}
 }
 function message(title,body,detail="",ms=4500,meta="",kind="notice"){clearAmbient();clearTimeout(timeout);if(ms>0)clearTimeout(autoHide);temporary={title,body,detail,meta,kind};closed=false;render();if(ms>0)timeout=setTimeout(()=>{temporary=null;if(!closed)armBubble();render();},ms);}
 function rememberBubble(patch){
  if(Object.entries(patch).every(([key,value])=>snapshot.settings[key]===value))return;
  Object.assign(snapshot.settings,patch);
  if(api.rememberBubble)api.rememberBubble(patch);else void api.save(patch);
 }
 function select(delta){const pages=getPages();armBubble();clearTimeout(timeout);temporary=null;closed=false;selected=pages[(pages.indexOf(selected)+delta+pages.length)%pages.length];if(selected==="talk")chooseTalk(true);rememberBubble({bubblePage:selected});render();}
 $("prev").onclick=()=>select(-1);$("next").onclick=()=>select(1);$("close").onclick=()=>{clearTimeout(autoHide);clearTimeout(timeout);temporary=null;closed=true;consecutiveClicks=0;render();};$("toggle").onclick=()=>{closed=!closed;if(!snapshot.settings.bubbleOn)rememberBubble({bubbleOn:true});armBubble();render();};$("settings").onclick=()=>api.command("settings");
/* @byok-dev-start */
 if($("byok-panel"))$("byok-panel").onclick=()=>api.command("byok-ping-active");
 if($("byok-model-prev"))$("byok-model-prev").onclick=e=>{e.stopPropagation();armBubble();api.command("byok-cycle-prev");};
 if($("byok-model-next"))$("byok-model-next").onclick=e=>{e.stopPropagation();armBubble();api.command("byok-cycle-next");};
 if($("byok-model-badge"))$("byok-model-badge").onclick=e=>{e.stopPropagation();api.command("byok-open-settings");};
/* @byok-dev-end */
 if($("web-quota-panel"))$("web-quota-panel").onclick=()=>select(1);
 let miniDragging=false;
 {
  const miniQuota=$("mini-dock-quota");
  const miniSettings=$("mini-dock-settings");
  const miniPet=$("mini-dock-pet");
  let miniDrag=null;
  miniQuota?.addEventListener("pointerdown",event=>{
   if(event.button!==0||!event.isPrimary||miniDrag)return;
   hit=true;api.hit(true);
   miniDrag={id:event.pointerId,x:event.clientX,y:event.clientY,screenX:event.screenX,screenY:event.screenY,dragging:false};
   try{miniQuota.setPointerCapture(event.pointerId);}catch{}
  });
  const onMiniMove=event=>{
   if(event.currentTarget===window&&event.target&&miniQuota?.contains(event.target))return;
   if(miniDrag?.id!==event.pointerId)return;
   const dist=Math.hypot(event.clientX-miniDrag.x,event.clientY-miniDrag.y);
   if(dist>4||miniDrag.dragging){
    if(!miniDrag.dragging){
     miniDrag.dragging=true;
     miniDragging=true;
     document.body.dataset.dragging="true";
     sideQuota?.dismissTooltip?.(false,true);
     api.drag?.("start",event.screenX-miniDrag.screenX,event.screenY-miniDrag.screenY);
     syncSideQuota(true);
    }
    api.drag?.("move",event.screenX-miniDrag.screenX,event.screenY-miniDrag.screenY);
   }
  };
  const endMini=(cancel,event)=>{
   if(event?.currentTarget===window&&event.target&&miniQuota?.contains(event.target))return;
   if(!miniDrag||(event&&event.pointerId!==miniDrag.id))return;
   const wasDrag=miniDrag.dragging;
   const dx=event?event.screenX-miniDrag.screenX:0,dy=event?event.screenY-miniDrag.screenY:0;
   miniDrag=null;
   if(wasDrag){
    miniDragging=false;
    document.body.dataset.dragging="false";
    api.drag?.(cancel?"cancel":"end",dx,dy);
    requestAnimationFrame(()=>syncSideQuota(false));
   }else if(!cancel){
    // Hover shows quota tooltip like stamina gauge; click toggles/pins tooltip instead of opening Pet bubble.
    sideQuota?.toggleMiniTooltip?.();
   }
  };
  miniQuota?.addEventListener("pointermove",onMiniMove);
  window.addEventListener("pointermove",onMiniMove);
  miniQuota?.addEventListener("pointerup",e=>endMini(false,e));
  window.addEventListener("pointerup",e=>endMini(false,e));
  miniQuota?.addEventListener("pointercancel",e=>endMini(true,e));
  miniSettings?.addEventListener("click",e=>{e.stopPropagation();sideQuota?.dismissTooltip?.(false,true);api.command("settings");});
  miniPet?.addEventListener("click",e=>{e.stopPropagation();sideQuota?.dismissTooltip?.(false,true);void api.save?.({desktopPresentation:"pet"}).catch(()=>{});});
 }
 window.addEventListener("contextmenu",e=>{e.preventDefault();api.command("menu");});
 $("bubble").addEventListener("pointerenter",()=>{clearTimeout(autoHide);if(temporary&&temporary===ambientMessage)clearTimeout(ambientTimer);});$("bubble").addEventListener("pointerleave",()=>{if(temporary&&temporary===ambientMessage){clearTimeout(ambientTimer);ambientTimer=setTimeout(clearAmbient,2200);}else armBubble();});
 $("bubble").addEventListener("focusin",event=>{if(event.target.matches(":focus-visible"))clearTimeout(autoHide);});
 $("bubble").addEventListener("focusout",event=>{if(!$("bubble").contains(event.relatedTarget))queueMicrotask(armBubble);});
 function hitsHead(event){
  const area=sleepShell.getBoundingClientRect();
  const x=event.clientX-area.left,y=event.clientY-area.top;
  return x>=area.width*.07&&x<=area.width*.93&&y>=area.height*.035&&y<=area.height*.80;
 }
 function animatePress(pressed){motion.dataset.pressed=String(pressed);}
 const pointerDistance=event=>Math.hypot(event.clientX-pointer.x,event.clientY-pointer.y);
 function cancelPointerPress(){
  clearTimeout(tapTimer);
  tapTimer=null;
  if(!pointer?.pressActive)return;
  pointer.pressActive=false;
  animatePress(false);
  api.pointer("cancel");
 }
 function activate(head=false){
  const action = snapshot?.settings?.clickCatAction || "talk";
  if (action === "cyclePages") {
    if (closed) {
      closed = false;
      selected = "quota";
      armBubble();
      rememberBubble({ bubblePage: "quota", bubbleOn: true });
      render();
    } else {
      const pages=getPages();
      const target=pages[(pages.indexOf(selected)+1)%pages.length];
      if(target==="talk"){
       selected="talk";
       chooseTalk(true);
       rememberBubble({bubblePage:"talk"});armBubble();clearTimeout(timeout);temporary=null;closed=false;render();
       return;
      }
      select(1);
    }
    return;
  }

  // Default action === "talk": single click immediately speaks 喵言喵语 / head-pat reaction!
  const alreadyTalk=!closed&&selected==="talk";
  const throttled=head&&alreadyTalk&&performance.now()-lastTalkClick<180;
  closed = false;
  clearTimeout(timeout);
  temporary = null;
  clearAmbient();
  selected = "talk";
  consecutiveClicks++;
  armBubble();
  if(throttled)return;
  if(head)lastTalkClick=performance.now();
  // Head tap occasionally surfaces petting/proud lines when idle
  const preferred=head&&snapshot?.state==="idle"&&Math.random()<0.18?(Math.random()<0.5?"petting":"proud"):null;
  chooseTalk(true,preferred);
  rememberBubble({ bubblePage: "talk", bubbleOn: true });
  render();
 }
 motion.addEventListener("pointerdown",event=>{
  if(event.button!==0||!event.isPrimary||pointer)return;
  hit=true;api.hit(true);
  const head=hitsHead(event);
  const sleeping=pet.rest==="sleeping";
  pointer={id:event.pointerId,startedAt:performance.now(),sleeping,head,x:event.clientX,y:event.clientY,
   screenX:event.screenX,screenY:event.screenY,distance:0,pressActive:!sleeping,dragging:false};
  pet.activity();
  try{motion.setPointerCapture(event.pointerId);}catch{}
  if(!sleeping){
   animatePress(true);
   api.pointer("down");
   clearTimeout(tapTimer);
   tapTimer=setTimeout(cancelPointerPress,PetBehavior.tapLimit);
  }
  syncPet();
  if(!sleeping)play("press");
 });
 motion.addEventListener("pointerenter",()=>{pet.activity();motionHovering=true;wakeMotionPower();});
 motion.addEventListener("pointerleave",()=>{if(!hit){motionHovering=false;wakeMotionPower();}});
 function handlePointerMove(event){
  if(event.currentTarget===window&&event.target&&motion.contains(event.target))return;
  if(pointer?.id!==event.pointerId)return;
  pointer.distance=Math.max(pointer.distance,pointerDistance(event));
  if(pointer.distance>PetBehavior.tapSlop||pointer.dragging){
   cancelPointerPress();
   if(!pointer.dragging){
    pointer.dragging=true;
    document.body.dataset.dragging="true";
    api.drag?.("start",event.screenX-pointer.screenX,event.screenY-pointer.screenY);
    syncSideQuota(true);
   }
   if(!pointer.dragQuipped&&pointer.distance>28&&snapshot?.settings?.bubbleOn&&Date.now()-lastDragQuipAt>12_000){
    pointer.dragQuipped=true;
    lastDragQuipAt=Date.now();
    const dragLine=personality?.say("dragged",talkCtx());
    if(dragLine)message("喵言喵语",dragLine,"",0,"拖动中…","talk");
   }
   api.drag?.("move",event.screenX-pointer.screenX,event.screenY-pointer.screenY);
  }
 }
 motion.addEventListener("pointermove",handlePointerMove);
 window.addEventListener("pointermove",handlePointerMove);
 function release(cancel=false,event){
  if(event?.currentTarget===window&&event.target&&motion.contains(event.target))return;
  if(!pointer||(event&&event.pointerId!==pointer.id))return;
  clearTimeout(tapTimer);tapTimer=null;
  const {sleeping,head,startedAt,dragging,dragQuipped}=pointer;
  const distance=event?Math.max(pointer.distance,pointerDistance(event)):pointer.distance;
  const isTap=!cancel&&!dragging&&PetBehavior.isTap(performance.now()-startedAt,distance);
  if(dragging){
   document.body.dataset.dragging="false";
   api.drag?.(cancel?"cancel":"end",event?event.screenX-pointer.screenX:0,event?event.screenY-pointer.screenY:0);
   requestAnimationFrame(()=>syncSideQuota(false));
   if(dragQuipped){
    clearTimeout(timeout);
    timeout=setTimeout(()=>{temporary=null;closed=true;render();},2200);
   }
  }
  pointer=null;
  animatePress(false);
  if(!sleeping)api.pointer(isTap?"up":"cancel");
  if(isTap)play("release");
  syncPet();
  if(isTap){
   if(pet.activity(true)||sleeping||pet.rest!=="awake")return;
   if(!head){activate(false);return;}
   if(pet.tap()==="proud")api.pointer("pet");
   // Keep the tap response immediate. Only the idle scheduler may speak counts.
   activate(true);
   tapChain=tapChain.then(async()=>{
    const counts=await api.pointer("head-pat").catch(()=>null);
    if(!counts?.day||!snapshot)return;
    Object.assign(snapshot.settings,{headPatDay:counts.day,headPatToday:counts.today,headPatTotal:counts.total});
   });
  }
 }
 motion.addEventListener("pointerup",event=>release(false,event));
 window.addEventListener("pointerup",event=>release(false,event));
 motion.addEventListener("pointercancel",event=>release(true,event));
 window.addEventListener("pointercancel",event=>release(true,event));
 motion.addEventListener("lostpointercapture",event=>{if(pointer?.dragging||(event.buttons&&event.buttons&1))return;release(true,event);});
 window.addEventListener("blur",()=>{if(pointer?.dragging)return;release(true);});
 motion.addEventListener("keydown",event=>{
  if(event.key!==" "&&event.key!=="Enter")return;
  event.preventDefault();
  if(event.repeat)return;
  if(!pet.activity(true)&&pet.rest==="awake")activate();
 });
 window.addEventListener("mousemove",e=>{if(pointer)return;const active=!!e.target.closest(".interactive");if(hit!==active){hit=active;api.hit(active);motionHovering=active;wakeMotionPower();}});
 window.addEventListener("mouseleave",()=>{if(pointer)return;hit=false;api.hit(false);if(motionHovering){motionHovering=false;wakeMotionPower();}});
 if(api.onMouseLeft)api.onMouseLeft(()=>{hit=false;api.hit(false);if(motionHovering){motionHovering=false;wakeMotionPower();}sideQuota?.handleExternalLeave?.();});
 if(api.onMouseEntered)api.onMouseEntered(coords=>{
  if(!coords||!Number.isFinite(coords.x)||!Number.isFinite(coords.y))return;
  const el=document.elementFromPoint(coords.x,coords.y);
  const active=!!el?.closest(".interactive");
  if(hit!==active){hit=active;api.hit(active);}
  if(motionHovering!==active){motionHovering=active;wakeMotionPower();}
  sideQuota?.handleExternalHoverCheck?.(coords.x,coords.y);
 });
 $("widget")?.addEventListener("focusin",()=>{wakeMotionPower();});
 $("widget")?.addEventListener("focusout",()=>{syncMotionPower();});

  function reloadImages(){
    const ts=Date.now();
    for(const img of document.querySelectorAll(".agy-frame, .agy-expression")){
      if(img.src){
        try{
          const u=new URL(img.src, window.location.href);
          u.searchParams.set("t", ts);
          img.src=u.href;
        }catch{}
      }
    }
  }
  if(api.onRefresh)api.onRefresh(()=>{
    reloadImages();
    render();
  });
  if(api.onForceRepaint)api.onForceRepaint(()=>{
    const idleImg=document.querySelector(".agy-frame--idle");
    if(idleImg&&(!idleImg.complete||idleImg.naturalWidth===0))reloadImages();
    mascot.dataset.artReady="true";
    // Nudge Chromium compositor layer after GPU/sleep/display wake without altering layout.
    mascot.style.transform="translateZ(0)";
    void mascot.offsetWidth;
    requestAnimationFrame(()=>{
      mascot.style.transform="";
      syncPet();
      syncSideQuota();
      render();
    });
  });
 api.onStep(step=>{if(!closed&&snapshot?.settings.turnCostOn){message("模型步骤完成",format(step.tokens.total)+" tokens","输入 "+format(step.tokens.input)+" · 输出 "+format(step.tokens.output),snapshot.settings.turnCostDurationMs,"真实本机记录 · 非整轮计费");play("release");}});
 let quotaBounce;
 let pendingUpdateNotice=null;
 function showUpdateNoticeBubble(payload){
  if(!payload||!personality||!snapshot?.settings?.bubbleOn)return false;
  if(pointer||temporary||["warning","error"].includes(snapshot.state)||snapshot.visibility?.visible===false){
   pendingUpdateNotice=payload;
   return false;
  }
  const pool=Array.isArray(snapshot.dialogue?.["update-notice"])?snapshot.dialogue["update-notice"].map(e=>typeof e==="string"?e:e?.text).filter(Boolean):[];
  if(payload.kind==="app"&&payload.version){
   const tpl=pool.find(t=>t.includes("{version}"))||personality.say("update-notice",talkCtx());
   message("新版本来啦喵",formatTalk(tpl,{version:"v"+String(payload.version).replace(/^v/i,"")}),"可在设置「连接 → 检查更新」查看详情",7200,"Catstella 版本提醒","talk");
   pendingUpdateNotice=null;
   return true;
  }
  if(payload.kind==="store"&&payload.count>0){
   const tpl=pool.find(t=>t.includes("{count}"))||personality.say("update-notice",talkCtx());
   message("商店上新啦喵",formatTalk(tpl,{count:payload.count}),"打开设置「商店」逛一逛新素材吧",7200,"内容商店上新","talk");
   pendingUpdateNotice=null;
   return true;
  }
  return false;
 }
 api.onUpdateNotice?.(payload=>{void showUpdateNoticeBubble(payload);});
 api.onReaction(payload=>{
  wakeMotionPower();
  if(payload?.source==="quota-refresh"){
   if(pet.show("proud","system")&&snapshot&&!snapshot.settings.reducedMotion&&!window.matchMedia("(prefers-reduced-motion: reduce)").matches){
    quotaBounce?.cancel();
    quotaBounce=sleepShell.animate([{translate:"0 0"},{translate:"0 -9px",offset:.38},{translate:"0 0"}],{duration:340,easing:"ease-out"});
    quotaBounce.id="catstella-quota-success";
   }
   return;
  }
  if(payload?.source==="preview"){
   if(payload.expression==="nap")pet.previewNap();
   else pet.show(payload.expression,"preview");
  }
  else if(typeof payload==="string")pet.show(payload,"system");
 });
 let ambientTimer,ambientMessage;
 function clearAmbient(){
  if(!ambientMessage)return;
  clearTimeout(ambientTimer);
  const wasShowing=temporary===ambientMessage;
  ambientMessage=null;
  if(wasShowing){temporary=null;closed=true;render();}
 }
 sideQuota=window.CatstellaSideQuota?.SideQuotaController
  ? new window.CatstellaSideQuota.SideQuotaController({
     container:$("widget")||document.body,
     mascot,
     miniDockTrigger:$("mini-dock-quota"),
     miniDockHost:$("mini-dock"),
     createView:window.CatstellaUsage?.createView,
     onOpenQuota:source=>{
      const target=source==="web"&&hasWebData()?"webQuota":"quota";
      selected=target;closed=false;

      temporary=null;clearTimeout(timeout);clearAmbient();
      if(snapshot)snapshot={...snapshot,settings:{...snapshot.settings,bubbleOn:true,bubblePage:target}};
      armBubble();
      rememberBubble({bubblePage:target,bubbleOn:true});
      render();
     }
    })
  : null;
 let frozen=false;
 const ambientPaused=()=>frozen||document.hidden||snapshot?.visibility?.visible===false;
 const ambientAllowed=()=>{
  const activity=snapshot?.modelActivity;
  const busy=activity&&(activity.waitingUser===true||activity.kind==="model-running");
  return snapshot?.settings.desktopPresentation!=="mini-dock"&&snapshot?.settings.ambientChatter===true&&snapshot.settings.bubbleOn&&
   ["idle","offline"].includes(snapshot.state)&&!busy&&!snapshot.webCompanion?.active&&!ambientPaused();
 };
 const readyForAmbient=()=>ambientAllowed()&&closed&&!pointer&&!temporary;
 const chatter=new window.CatstellaChatter({
  allowed:async()=>readyForAmbient()&&await api.canChatter()&&readyForAmbient(),
  pick:previous=>personality?.sayAmbient(previous,new Date(),{...talkCtx(),pats:snapshot?.settings}),
  speak:(line=window.CatstellaChatter.pickLine())=>{
   message("喵言喵语",line,"",0,"","talk");
   ambientMessage=temporary;
   ambientTimer=setTimeout(clearAmbient,4500);
  }
 });
 const quiet=()=>{clearAmbient();chatter.reset();};
 const syncChatter=()=>{
  chatter.setPaused(ambientPaused());
  chatter.configure(snapshot?.settings.ambientChatter===true);
  if(!ambientAllowed())clearAmbient();
 };
 document.addEventListener("pointerdown",quiet,true);
 document.addEventListener("keydown",quiet,true);
 document.addEventListener("visibilitychange",()=>{
  syncChatter();syncPet();syncMotionPower();
  if(document.hidden)sideQuota?.dismissTooltip(false,true);
  else{wakeMotionPower();syncSideQuota();requestAnimationFrame(()=>syncSideQuota());}
 });
 document.addEventListener("freeze",()=>{frozen=true;syncChatter();syncMotionPower();});
 document.addEventListener("resume",()=>{frozen=false;syncChatter();wakeMotionPower();});
 function renderGeometry(s){
  mascot.style.setProperty("--agy-width",(snapshot.displayScale||s.scale)+"px");mascot.style.setProperty("--agy-shift",(snapshot.artShift||0)+"px");mascot.style.setProperty("--agy-shift-y",(snapshot.artShiftY||0)+"px");
  const size=snapshot.displayScale||s.scale,top=innerHeight-size+(snapshot.artShiftY||0),above=top-70,below=innerHeight-top-size-64;
  mascot.dataset.bubbleBelow=String(below>above);
  mascot.style.setProperty("--agy-bubble-room",Math.max(80,Math.max(above,below))+"px");
 }
 let dragGeoRaf=0,pendingDragGeo=null;
 api.onDragGeometry?.(position=>{
  if((!pointer?.dragging&&!miniDragging)||!snapshot)return;
  pendingDragGeo=position;
  if(dragGeoRaf)return;
  dragGeoRaf=requestAnimationFrame(()=>{
   dragGeoRaf=0;
   const pos=pendingDragGeo;
   pendingDragGeo=null;
   if(!pos||(!pointer?.dragging&&!miniDragging)||!snapshot)return;
   Object.assign(snapshot,pos);
   renderGeometry(snapshot.settings);
   mascot.dataset.dock=pos.dockSide||"";
   mascot.dataset.facing=pos.facing||"left";
  });
 });
 api.subscribe(data=>{
  if(snapshot&&(!data.settings.sound||data.settings.soundSet!==snapshot.settings.soundSet||data.settings.volume!==snapshot.settings.volume))stopSound();
    const languageChanged=dialogueLocale(snapshot)!==dialogueLocale(data);
    window.CatstellaI18n?.applySettingsLocale(data);
  snapshot=data;
  if(!personality)return;
  if(languageChanged){
      if(temporary?.kind==="talk"){clearTimeout(timeout);temporary=null;}
   personality=new window.StarPersonality(data.dialogue,Math.random,data.dialogueTags);
   talkLine=modelTalkKey=modelTalkTemplate=null;
   clearAmbient();
  }
  if(pendingUpdateNotice)showUpdateNoticeBubble(pendingUpdateNotice);
  scheduleModelTalk();syncDialogueDirector();syncChatter();render();
 });
 const initial=await api.get();
 snapshot??=initial;window.CatstellaI18n?.applySettingsLocale(snapshot);personality=new window.StarPersonality(snapshot.dialogue,Math.random,snapshot.dialogueTags);selected=snapshot.settings.bubblePage;scheduleModelTalk();syncDialogueDirector();syncChatter();render();
 window.addEventListener("beforeunload",()=>{chatter.configure(false);clearTimeout(ambientTimer);clearTimeout(timeout);clearTimeout(autoHide);clearTimeout(hideAnimation);clearTimeout(modelTalkTimer);clearTimeout(alertTimer);clearTimeout(motionIdleTimer);pet.dispose();stopSound();});
})();

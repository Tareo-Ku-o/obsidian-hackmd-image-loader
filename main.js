const {Plugin, PluginSettingTab, Setting, Notice, Modal, TFile, requestUrl, normalizePath, Platform} = require('obsidian');
const defaults = {folder:'Attachments', priority:'local', cache:true, apiKey:'', debug:false,retries:2,interval:3.2,timeout:35,workers:6};

const MAX_BYTES=30*1024*1024;
const REDIRECTS=new Set([301,302,303,307,308]);
const S3_HOST='hackmd-prod-images.s3.ap-northeast-1.amazonaws.com';
function header(res,name){return Object.entries(res.headers||{}).find(([k])=>k.toLowerCase()===name)?.[1]||'';}
function safeHost(url){const u=new URL(url);return u.hostname;}
function allowedRedirect(next){return next.protocol==='https:'&&!next.port&&!next.username&&!next.password&&((next.hostname==='hackmd.io'&&next.pathname.startsWith('/_uploads/'))||(next.hostname===S3_HOST&&next.pathname.startsWith('/uploads/')));}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const netError=message=>Object.assign(Error(message),{retryable:true});
const retryStatus=status=>[408,425,500,502,503,504].includes(status)||status>=500&&status<=599;
function desktopGet(url,headers,timeout){return new Promise((resolve,reject)=>{
 const https=require('https');
 const req=https.get(url,{headers},res=>{
  const status=res.statusCode||0;
  if(REDIRECTS.has(status)){res.destroy();resolve({status,headers:res.headers,arrayBuffer:new ArrayBuffer(0)});return;}
  const chunks=[];let size=0;
  res.on('data',chunk=>{size+=chunk.length;if(size>MAX_BYTES){res.destroy();reject(Error('Response exceeds 30 MiB'));return;}chunks.push(chunk);});
  res.on('end',()=>{const b=Buffer.concat(chunks);resolve({status,headers:res.headers,arrayBuffer:b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength)});});
  res.on('error',()=>reject(netError('Response interrupted')));
  res.on('aborted',()=>reject(netError('Response interrupted')));
 });
 const timer=setTimeout(()=>req.destroy(Object.assign(Error('Request timeout'),{code:'ETIMEDOUT'})),timeout*1000);
 req.on('close',()=>clearTimeout(timer));req.on('error',e=>reject(netError('HTTPS request failed ('+(typeof e.code==='string'&&/^[A-Z0-9_]+$/.test(e.code)?e.code:'NETWORK')+')')));
});}
async function mobileAuthenticatedGet(url,key,timeout){
 // Web Fetch strips Authorization on cross-origin redirect. Never retry via requestUrl with a secret.
 // HackMD or S3 CORS may prevent this route on mobile.
 const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),timeout*1000);
 try{const response=await fetch(url,{method:'GET',headers:key?{Authorization:'Bearer '+key}:{},redirect:'follow',credentials:'omit',referrerPolicy:'no-referrer',signal:controller.signal});
 const length=Number(response.headers.get('content-length')||0);if(length>MAX_BYTES)throw Error('Response exceeds 30 MiB');
 let buffer;if(response.body&&response.body.getReader){const reader=response.body.getReader();const chunks=[];let size=0;try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_BYTES){await reader.cancel();throw Error('Response exceeds 30 MiB');}chunks.push(value);}const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}buffer=bytes.buffer;}finally{reader.releaseLock();}}else{buffer=await response.arrayBuffer();}
 return {status:response.status,headers:Object.fromEntries(response.headers.entries()),arrayBuffer:buffer};
 }catch(e){if(e.message==='Response exceeds 30 MiB')throw e;throw netError(controller.signal.aborted?'Mobile request timeout':'Mobile fetch failed (possible CORS or network restriction). Download on desktop and sync Attachments.');}finally{clearTimeout(timer);}
}

module.exports = class extends Plugin {
 async onload(){
  this.settings=Object.assign({},defaults,await this.loadData()); if(this.settings.priority!=='remote')this.settings.priority='local'; this.states=new WeakMap(); this.changed=new Set(); this.pending=new Map(); this.active=true; this.reported=new Set(); this.failures=new Map(); this.folderQueue=Promise.resolve(); this.requestGate=Promise.resolve(); this.nextAuth=0; this.inFlight=0; this.waiters=[]; this.blocked=null; this.settings.retries=this.number(this.settings.retries,2,0,5); this.settings.interval=this.number(this.settings.interval,3.2,0,60); this.settings.timeout=this.number(this.settings.timeout,35,5,120); this.settings.workers=this.number(this.settings.workers,6,1,12);
  this.addSettingTab(new Settings(this.app,this));
  this.registerMarkdownPostProcessor(el=>this.scan(el));
  this.app.workspace.onLayoutReady(()=>{if(!this.active)return; const root=this.app.workspace.containerEl; this.scan(root); const observer=new MutationObserver(records=>{for(const r of records){if(r.type==='attributes')this.scan(r.target);else for(const n of r.addedNodes)this.scan(n);}}); observer.observe(root,{subtree:true,childList:true,attributes:true,attributeFilter:['src']}); this.register(()=>observer.disconnect()); const onError=e=>{if(e.target.tagName==='IMG')this.fail(e.target).catch(()=>{});}; const onLoad=e=>{const s=this.states.get(e.target);if(s&&e.target.getAttribute('src')===s.url&&this.settings.cache&&!this.reported.has(s.url))this.cache(s.url).catch(()=>{});}; root.addEventListener('error',onError,true); root.addEventListener('load',onLoad,true); this.register(()=>{root.removeEventListener('error',onError,true);root.removeEventListener('load',onLoad,true);});});
  this.addCommand({id:'test-api-key',name:'Test API Key with image URL',callback:()=>this.testPrompt()});
  this.addCommand({id:'retry-failed',name:'Retry failed HackMD images (force retry)',callback:()=>this.batch(false,true)});
  this.addCommand({id:'failed-report',name:'Show failed image report',callback:()=>this.showReport()});
  this.addCommand({id:'download-current',name:'Fetch HackMD images in current note (show diagnostics)',callback:()=>this.batch(true)});
  this.addCommand({id:'download-images',name:'Download HackMD images in all notes (no Markdown changes)',callback:()=>this.batch()});
 }
 parse(src){try{const u=new URL(src);if(u.protocol!=='https:'||u.hostname!=='hackmd.io'||u.port||u.username||u.password||!u.pathname.startsWith('/_uploads/'))return null;const name=decodeURIComponent(u.pathname.split('/').pop());if(!/^[\w.-]+\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i.test(name))return null;return {url:u.href,name};}catch{return null;}}
 scan(el){if(!el||el.nodeType!==1)return; if(el.tagName==='IMG')this.watch(el);else el.querySelectorAll('img').forEach(i=>this.watch(i));}
 watch(img){
  if(!this.active)return;
  const raw=img.getAttribute('src'),p=this.parse(raw);if(!p)return;
  const old=this.states.get(img);if(old&&old.url===p.url)return;
  const state={...p,raw,localSrc:null,localFailed:false};this.states.set(img,state);
  const file=this.local(p.name);
  if(this.settings.priority==='local'&&file){this.displayLocal(img,state,file);return;}
  if(this.settings.cache&&!this.reported.has(p.url)&&!file)this.cache(p.url).then(()=>{
   if(this.states.get(img)!==state||!this.active)return;
   if(this.settings.priority==='local'||img.complete&&!img.naturalWidth)this.fail(img).catch(e=>this.report(p,e));
  }).catch(e=>this.report(p,e));
  if(img.complete&&!img.naturalWidth)this.fail(img).catch(e=>this.report(p,e));
 }
 displayLocal(img,state,file){
  if(!this.active||this.states.get(img)!==state||state.localFailed||this.parse(img.getAttribute('src'))?.url!==state.url)return;
  const localSrc=this.app.vault.getResourcePath(file);if(!localSrc)return;
  for(const old of this.changed)if(!old.isConnected)this.changed.delete(old);
  state.localSrc=localSrc;this.changed.add(img);img.setAttribute('src',localSrc);
  this.log('Render local image',{path:file.path});
 }
 refreshImages(){
  const root=this.app.workspace.containerEl;
  for(const img of root.querySelectorAll('img')){
   const state=this.states.get(img);const raw=img.getAttribute('src');
   if(state&&state.localSrc===raw){this.states.delete(img);this.changed.delete(img);img.setAttribute('src',state.raw);}
   else if(this.parse(raw))this.states.delete(img);
   this.watch(img);
  }
 }
 log(event,details){if(this.settings.debug)console.info('[HackMD Image Loader]',event,details);}
 report(p,e){if(!p)return;const msg=e.message||'Unknown error';this.failures.set(p.url,{url:p.url,name:p.name,message:msg,status:e.status??null});if(this.reported.has(p.url))return;this.reported.add(p.url);console.warn('[HackMD Image Loader]',p.url,msg);if(!this.running)new Notice('HackMD: '+p.name+' — '+msg,8000);}
 showReport(){const rows=[...this.failures.values()];const modal=new Modal(this.app);modal.titleEl.setText('HackMD failed image report');modal.contentEl.createEl('p',{text:rows.length+' failed image(s) in this session.'});const area=modal.contentEl.createEl('textarea');area.readOnly=true;area.style.width='100%';area.rows=12;area.value=rows.map(r=>r.url+'\n'+r.message).join('\n\n');new Setting(modal.contentEl).addButton(b=>b.setButtonText('Retry failed images').onClick(()=>{modal.close();this.batch(false,true);}));modal.open();}
 testPrompt(){const modal=new Modal(this.app);modal.titleEl.setText('Test HackMD API Key');let url='';new Setting(modal.contentEl).setName('HackMD image URL').addText(t=>t.setPlaceholder('https://hackmd.io/_uploads/example.png').onChange(v=>url=v.trim()));const result=modal.contentEl.createEl('p');new Setting(modal.contentEl).addButton(b=>b.setButtonText('Test').setCta().onClick(async()=>{const p=this.parse(url);if(!p){result.setText('Invalid HackMD image URL');return;}b.setDisabled(true);this.blocked=null;result.setText('Requesting image…');try{const r=await this.requestImage(p);result.setText('Success: HTTP '+r.status+', '+r.arrayBuffer.byteLength+' bytes. No file written.');}catch(e){result.setText('Failed: '+e.message);}finally{b.setDisabled(false);}}));modal.open();}

 local(name){const f=this.app.vault.getAbstractFileByPath(normalizePath(this.settings.folder+'/'+name));if(f instanceof TFile)return f;const matches=this.app.vault.getFiles().filter(f=>f.name===name);return matches.length===1?matches[0]:null;}
 async fail(img){
  if(!this.active)return;
  const raw=img.getAttribute('src');let state=this.states.get(img);
  if(state&&state.localSrc===raw){
   // A corrupt or unreadable local file must not cause an endless fallback loop.
   state.localFailed=true;this.changed.delete(img);img.setAttribute('src',state.raw);
   this.log('Local image failed to render',{url:state.url});return;
  }
  const p=this.parse(raw);if(!p)return;
  if(!state||state.url!==p.url){state={...p,raw,localSrc:null,localFailed:false};this.states.set(img,state);}
  if(state.localFailed)return;
  let file=this.local(p.name);
  if(!file&&this.settings.cache&&!this.reported.has(p.url)){try{await this.cache(p.url);file=this.local(p.name);}catch(e){this.report(p,e);return;}}
  if(file)this.displayLocal(img,state,file);
 }
 async cache(url){const p=this.parse(url);if(!p)throw Error('Unsupported URL');if(this.local(p.name)){this.failures.delete(p.url);this.reported.delete(p.url);return 'existing';}if(this.pending.has(p.name))return this.pending.get(p.name);const task=this.download(p).then(r=>{this.failures.delete(p.url);this.reported.delete(p.url);return r;}).catch(e=>{this.report(p,e);throw e;});this.pending.set(p.name,task);try{return await task;}finally{this.pending.delete(p.name);}}
 number(v,f,min,max){const n=Number(v);return Number.isFinite(n)?Math.max(min,Math.min(max,n)):f;}
 checkActive(){if(!this.active)throw Error('Plugin unloaded');if(this.blocked)throw Object.assign(Error(this.blocked.message),{status:this.blocked.status});}
 async reserve(key){if(!key){this.checkActive();return;}const job=this.requestGate.then(async()=>{this.checkActive();await sleep(Math.max(0,this.nextAuth-Date.now()));this.checkActive();this.nextAuth=Date.now()+this.settings.interval*1000;});this.requestGate=job.catch(()=>{});await job;}
 async slot(fn){this.checkActive();if(this.inFlight>=Math.floor(this.settings.workers))await new Promise(r=>this.waiters.push(r));else this.inFlight++;try{this.checkActive();return await fn();}finally{const next=this.waiters.shift();if(next)next();else this.inFlight--;}}
 block(status,host){if(status===429||status===401&&host==='hackmd.io'){this.blocked={status,message:'HTTP '+status+' — automatic requests paused; '+(status===429?'wait for rate limit to clear':'check API Key')+', then manually retry'};}}
 async fetchResponse(p,key){
  let url=p.url,hop=0;const total=Math.floor(this.settings.retries)+1;
  for(let attempt=1;attempt<=total;attempt++){
   this.checkActive();
   try{
    if(!Platform.isDesktopApp){await this.reserve(key);const res=await mobileAuthenticatedGet(p.url,key,this.settings.timeout);this.block(res.status,'mobile');if(res.status===401&&key)this.block(401,'hackmd.io');if(retryStatus(res.status))throw Object.assign(netError('HTTP '+res.status+' — transient response'),{status:res.status});return res;}
    for(;hop<=5;hop++){
     const host=safeHost(url),auth=host==='hackmd.io'&&!!key;
     if(host==='hackmd.io')await this.reserve(auth?key:'');else this.checkActive();
     this.log('GET',{host,hop,attempt,authenticated:auth});
     const res=await desktopGet(url,auth?{Authorization:'Bearer '+key}:{},this.settings.timeout);
     this.log('HTTP',{host,hop,attempt,status:res.status});this.block(res.status,host);
     if(!REDIRECTS.has(res.status)){
      if(res.status===403&&host===S3_HOST&&attempt<total){url=p.url;hop=0;throw Object.assign(netError('Storage HTTP 403 — refresh signed URL'),{status:403});}
      if(retryStatus(res.status))throw Object.assign(netError('HTTP '+res.status+' — transient response'),{status:res.status});
      return res;
     }
     if(hop===5)throw Error('Too many HTTP redirects');
     const location=header(res,'location');if(!location)throw Error('HTTP '+res.status+' — Missing Location header');
     let next;try{next=new URL(location,url);}catch{throw Error('Invalid redirect URL');}
     if(!allowedRedirect(next))throw Error('Redirect blocked: unexpected destination');
     this.log('Redirect',{status:res.status,from:host,to:next.hostname,authenticatedNext:next.hostname==='hackmd.io'&&!!key});url=next.href;
    }
   }catch(e){if(!e.retryable||attempt===total||this.blocked||!this.active)throw e;const delay=attempt*1000;this.log('Retry',{host:safeHost(url),attempt:attempt+1,total,delayMs:delay,reason:e.message});await sleep(delay);}
  }
 }
 async requestImage(p){if(!this.parse(p.url))throw Error('Unsupported URL');if(/\.svg$/i.test(p.name))throw Error('SVG download is unsupported');const key=this.settings.apiKey.trim();const res=await this.slot(()=>this.fetchResponse(p,key));const mime=Object.entries(res.headers||{}).find(([k])=>k.toLowerCase()==='content-type')?.[1]||'';const type=mime.split(';')[0].trim().toLowerCase();const bytes=new Uint8Array(res.arrayBuffer);this.log('Response',{url:p.url,status:res.status,contentType:type,bytes:bytes.length});const error=msg=>Object.assign(Error('HTTP '+res.status+' — '+msg),{status:res.status});if(res.status!==200){const text=new TextDecoder().decode(bytes.slice(0,4096));const code=text.match(/<Code>([A-Za-z][A-Za-z0-9]{0,63})<\/Code>/)?.[1];const reason=res.status===401||res.status===403?'Check API Key, image permission or signed URL':'Request failed';throw error(reason+(code?' (S3: '+code+')':''));}if(!bytes.length||bytes.length>30*1024*1024)throw error('Empty image or exceeds 30 MiB');const ascii=(a,b)=>String.fromCharCode(...bytes.slice(a,b));const signature=bytes[0]===137&&ascii(1,4)==='PNG'||bytes[0]===255&&bytes[1]===216||ascii(0,3)==='GIF'||ascii(0,4)==='RIFF'&&ascii(8,12)==='WEBP'||ascii(0,2)==='BM'||ascii(4,8)==='ftyp'&&['avif','avis'].includes(ascii(8,12));if(!signature||!(/^(image\/(png|jpeg|gif|webp|avif|bmp|x-ms-bmp)|application\/octet-stream)$/.test(type)||!type))throw error('Unsupported image response (Content-Type: '+(type||'missing')+')');return res;}
 async ensureFolder(folder){
  const vault=this.app.vault, adapter=vault.adapter;
  let path='';
  for(const part of folder.split('/').filter(Boolean)){
   const parent=path||'/';
   const desired=normalizePath(path?path+'/'+part:part);
   const locate=async()=>{
    const listed=await adapter.list(parent);
    const folders=listed.folders.filter(x=>normalizePath(x).toLowerCase()===desired.toLowerCase());
    const files=listed.files.filter(x=>normalizePath(x).toLowerCase()===desired.toLowerCase());
    if(folders.includes(desired))return desired;
    if(files.includes(desired))throw Error('Image folder path is a file: '+desired);
    if(folders.length===1&&!files.length)return folders[0];
    if(folders.length||files.length)throw Error('Ambiguous image folder path: '+desired);
    const stat=await adapter.stat(desired);
    if(stat?.type==='folder')return desired;
    if(stat)throw Error('Image folder path is not a folder: '+desired);
    return null;
   };
   let actual=await locate();
   if(!actual){try{await vault.createFolder(desired);actual=desired;}catch(e){actual=await locate();if(!actual)throw Error('Cannot create image folder '+desired+': '+e.message);}}
   if(actual!==desired)this.log('Folder case resolved',{configured:desired,actual});
   path=actual;
  }
  return path;
 }
 async download(p){
  const res=await this.requestImage(p);if(!this.active)throw Error('Plugin unloaded');
  const folder=normalizePath(this.settings.folder);
  const job=this.folderQueue.then(()=>this.ensureFolder(folder));this.folderQueue=job.catch(()=>{});
  const actual=await job;if(!this.active)throw Error('Plugin unloaded');
  const vault=this.app.vault,target=normalizePath(actual+'/'+p.name);
  const check=async()=>{const stat=await vault.adapter.stat(target);if(stat?.type==='file')return true;if(stat)throw Error('Image target is a folder: '+target);return false;};
  if(await check())return 'existing';
  try{await vault.createBinary(target,res.arrayBuffer);}catch(e){if(await check())return 'existing';throw Error('Cannot save image '+target+': '+e.message);}
  this.log('Saved image',{path:target,bytes:res.arrayBuffer.byteLength});return 'downloaded';
 }
 async batch(current=false,retry=false){if(this.running){new Notice('HackMD download already running');return;}this.running=true;this.blocked=null;let ok=0,existing=0,failed=0;try{const urls=new Set();const activeFile=this.app.workspace.getActiveFile();if(current&&(!activeFile||activeFile.extension!=='md')){new Notice('Open a Markdown note first');return;}if(retry){for(const url of this.failures.keys())urls.add(url);}else{for(const f of current?[activeFile]:this.app.vault.getMarkdownFiles()){const md=await this.app.vault.cachedRead(f);for(const match of md.matchAll(/https:\/\/hackmd\.io\/_uploads\/[^\s)<>"'\]]+/g)){const p=this.parse(match[0]);if(p)urls.add(p.url);}}}if(!urls.size){new Notice('No HackMD images to fetch');return;}const list=[...urls];let index=0;const worker=async()=>{while(this.active&&index<list.length){const url=list[index++];try{this.reported.delete(url);if(await this.cache(url)==='downloaded')ok++;else existing++;}catch(e){failed++;this.report(this.parse(url),e);}}};await Promise.all(Array.from({length:Math.min(list.length,Math.floor(this.settings.workers))},worker));new Notice(`HackMD images: ${ok} downloaded, ${existing} existing, ${failed} failed`,10000);if(failed&&this.active)this.showReport();if(this.active){const root=this.app.workspace.containerEl;for(const img of root.querySelectorAll('img'))if(this.settings.priority==='local'||img.complete&&!img.naturalWidth){if(this.parse(img.getAttribute('src'))&&this.local(this.parse(img.getAttribute('src')).name))this.fail(img).catch(()=>{});}}}catch(e){new Notice('HackMD image scan failed');}finally{this.running=false;}}

 onunload(){this.active=false;for(const img of this.changed){const p=this.states.get(img);if(p&&img.isConnected&&img.getAttribute('src')===p.localSrc)img.setAttribute('src',p.raw);}this.changed.clear();}
};
class Settings extends PluginSettingTab{constructor(app,plugin){super(app,plugin);this.plugin=plugin;}display(){const el=this.containerEl;el.empty();new Setting(el).setName('Local image folder').setDesc('Vault-relative path; preferred when duplicate filenames exist.').addText(t=>t.setValue(this.plugin.settings.folder).onChange(async v=>{v=v.trim();if(!v||v.split(/[\\/]/).some(p=>p==='..')||/^[\\/]|:/.test(v))return;this.plugin.settings.folder=normalizePath(v);await this.plugin.saveData(this.plugin.settings);this.plugin.refreshImages();}));new Setting(el).setName('Image Loading Priority').setDesc('Local First displays existing images immediately; Remote First uses local images when the remote image fails.').addDropdown(d=>d.addOption('local','Local First (Recommended)').addOption('remote','Remote First').setValue(this.plugin.settings.priority).onChange(async v=>{this.plugin.settings.priority=v;await this.plugin.saveData(this.plugin.settings);this.plugin.refreshImages();}));new Setting(el).setName('Automatically cache HackMD images').setDesc('Downloads missing images, including after rendering fails. Uses API key if configured. Never changes Markdown.').addToggle(t=>t.setValue(this.plugin.settings.cache).onChange(async v=>{this.plugin.settings.cache=v;await this.plugin.saveData(this.plugin.settings);}));new Setting(el).setName('Enable Debug Log').setDesc('Log redirect hosts, authentication enabled, HTTP status, content type and size. Never logs API keys or signed redirect URLs.').addToggle(t=>t.setValue(this.plugin.settings.debug).onChange(async v=>{this.plugin.settings.debug=v;await this.plugin.saveData(this.plugin.settings);}));for(const [key,label,desc,min,max,step] of [['retries','Automatic retries','Extra attempts after transient errors (0 disables retry).',0,5,1],['interval','HackMD request interval (seconds)','Minimum global spacing between authenticated HackMD requests.',0,10,0.2],['timeout','Request timeout (seconds)','Per HTTP request, including response body.',5,120,5],['workers','Concurrent downloads','Maximum active image requests; restart plugin after changing.',1,12,1]]){new Setting(el).setName(label).setDesc(desc).addSlider(t=>t.setLimits(min,max,step).setValue(this.plugin.settings[key]).setDynamicTooltip().onChange(async v=>{this.plugin.settings[key]=v;await this.plugin.saveData(this.plugin.settings);}));}
new Setting(el).setName('Test API Key').setDesc('Request a specified image without saving it.').addButton(b=>b.setButtonText('Test').onClick(()=>this.plugin.testPrompt()));new Setting(el).setName('HackMD API Key').setDesc('Bearer token only. Stored locally in plugin data.json as plaintext; do not sync or commit that file.').addText(t=>{t.inputEl.type='password';t.inputEl.autocomplete='off';t.setPlaceholder('Enter HackMD API token').setValue(this.plugin.settings.apiKey).onChange(async v=>{this.plugin.settings.apiKey=v.trim().replace(/^Bearer\s+/i,'');await this.plugin.saveData(this.plugin.settings);});});}}

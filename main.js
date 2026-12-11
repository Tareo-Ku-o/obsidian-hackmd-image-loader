const {Plugin, PluginSettingTab, Setting, Notice, Modal, TFile, requestUrl, normalizePath, Platform} = require('obsidian');
const defaults = {folder:'attachments', cache:true, apiKey:'', debug:false};

const MAX_BYTES=30*1024*1024;
const REDIRECTS=new Set([301,302,303,307,308]);
const S3_HOST='hackmd-prod-images.s3.ap-northeast-1.amazonaws.com';
function header(res,name){return Object.entries(res.headers||{}).find(([k])=>k.toLowerCase()===name)?.[1]||'';}
function safeHost(url){const u=new URL(url);return u.hostname;}
function allowedRedirect(next){return next.protocol==='https:'&&!next.port&&!next.username&&!next.password&&((next.hostname==='hackmd.io'&&next.pathname.startsWith('/_uploads/'))||(next.hostname===S3_HOST&&next.pathname.startsWith('/uploads/')));}
function desktopGet(url,headers){return new Promise((resolve,reject)=>{
 const https=require('https');
 const req=https.get(url,{headers},res=>{
  const status=res.statusCode||0;
  if(REDIRECTS.has(status)){res.destroy();resolve({status,headers:res.headers,arrayBuffer:new ArrayBuffer(0)});return;}
  const chunks=[];let size=0;
  res.on('data',chunk=>{size+=chunk.length;if(size>MAX_BYTES){res.destroy();reject(Error('Response exceeds 30 MiB'));return;}chunks.push(chunk);});
  res.on('end',()=>{const b=Buffer.concat(chunks);resolve({status,headers:res.headers,arrayBuffer:b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength)});});
  res.on('error',()=>reject(Error('Response interrupted')));
  res.on('aborted',()=>reject(Error('Response interrupted')));
 });
 const timer=setTimeout(()=>req.destroy(Error('timeout')),30000);
 req.on('close',()=>clearTimeout(timer));req.on('error',()=>reject(Error('HTTPS request failed or timed out')));
});}
async function mobileAuthenticatedGet(url,key){
 // Web Fetch strips Authorization on cross-origin redirect. Never retry via requestUrl with a secret.
 // HackMD or S3 CORS may prevent this route on mobile.
 const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),30000);
 try{const response=await fetch(url,{method:'GET',headers:{Authorization:'Bearer '+key},redirect:'follow',credentials:'omit',referrerPolicy:'no-referrer',signal:controller.signal});
 const length=Number(response.headers.get('content-length')||0);if(length>MAX_BYTES)throw Error('Response exceeds 30 MiB');
 let buffer;if(response.body&&response.body.getReader){const reader=response.body.getReader();const chunks=[];let size=0;try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_BYTES){await reader.cancel();throw Error('Response exceeds 30 MiB');}chunks.push(value);}const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}buffer=bytes.buffer;}finally{reader.releaseLock();}}else{buffer=await response.arrayBuffer();}
 return {status:response.status,headers:Object.fromEntries(response.headers.entries()),arrayBuffer:buffer};
 }catch(e){if(e.message==='Response exceeds 30 MiB')throw e;throw Error('Mobile authenticated fetch failed (possible CORS or network restriction). Download on desktop and sync Attachments.');}finally{clearTimeout(timer);}
}

module.exports = class extends Plugin {
 async onload(){
  this.settings=Object.assign({},defaults,await this.loadData()); this.states=new WeakMap(); this.changed=new Set(); this.pending=new Map(); this.active=true; this.reported=new Set(); this.failures=new Map();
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
 watch(img){const p=this.parse(img.getAttribute('src'));if(!p)return;const old=this.states.get(img);if(old&&old.url===p.url)return;this.states.set(img,p);
  // Start authenticated download independently of DOM load/error timing.
  if(this.settings.cache&&!this.reported.has(p.url)&&!this.local(p.name))this.cache(p.url).then(()=>{if(img.complete&&!img.naturalWidth)this.fail(img).catch(e=>this.report(p,e));}).catch(e=>this.report(p,e));
  if(img.complete&&!img.naturalWidth)this.fail(img).catch(e=>this.report(p,e));
 }
 log(event,details){if(this.settings.debug)console.info('[HackMD Image Loader]',event,details);}
 report(p,e){if(!p)return;const msg=e.message||'Unknown error';this.failures.set(p.url,{url:p.url,name:p.name,message:msg,status:e.status??null});if(this.reported.has(p.url))return;this.reported.add(p.url);console.warn('[HackMD Image Loader]',p.url,msg);if(!this.running)new Notice('HackMD: '+p.name+' — '+msg,8000);}
 showReport(){const rows=[...this.failures.values()];const modal=new Modal(this.app);modal.titleEl.setText('HackMD failed image report');modal.contentEl.createEl('p',{text:rows.length+' failed image(s) in this session.'});const area=modal.contentEl.createEl('textarea');area.readOnly=true;area.style.width='100%';area.rows=12;area.value=rows.map(r=>r.url+'\n'+r.message).join('\n\n');new Setting(modal.contentEl).addButton(b=>b.setButtonText('Retry failed images').onClick(()=>{modal.close();this.batch(false,true);}));modal.open();}
 testPrompt(){const modal=new Modal(this.app);modal.titleEl.setText('Test HackMD API Key');let url='';new Setting(modal.contentEl).setName('HackMD image URL').addText(t=>t.setPlaceholder('https://hackmd.io/_uploads/example.png').onChange(v=>url=v.trim()));const result=modal.contentEl.createEl('p');new Setting(modal.contentEl).addButton(b=>b.setButtonText('Test').setCta().onClick(async()=>{const p=this.parse(url);if(!p){result.setText('Invalid HackMD image URL');return;}b.setDisabled(true);result.setText('Requesting image…');try{const r=await this.requestImage(p);result.setText('Success: HTTP '+r.status+', '+r.arrayBuffer.byteLength+' bytes. No file written.');}catch(e){result.setText('Failed: '+e.message);}finally{b.setDisabled(false);}}));modal.open();}

 local(name){const f=this.app.vault.getAbstractFileByPath(normalizePath(this.settings.folder+'/'+name));if(f instanceof TFile)return f;const matches=this.app.vault.getFiles().filter(f=>f.name===name);return matches.length===1?matches[0]:null;}
 async fail(img){
  const p=this.parse(img.getAttribute('src'));if(!p||!this.active)return;
  this.states.set(img,p);
  let file=this.local(p.name);
  if(!file&&this.settings.cache&&!this.reported.has(p.url)){try{await this.cache(p.url);file=this.local(p.name);}catch(e){this.report(p,e);return;}}
  if(!file||!this.active||img.getAttribute('src')!==p.url&&this.parse(img.getAttribute('src'))?.url!==p.url)return;
  for(const old of this.changed)if(!old.isConnected)this.changed.delete(old);
  this.changed.add(img);img.setAttribute('src',this.app.vault.getResourcePath(file));
 }
 async cache(url){const p=this.parse(url);if(!p)throw Error('Unsupported URL');if(this.local(p.name)){this.failures.delete(p.url);this.reported.delete(p.url);return 'existing';}if(this.pending.has(p.name))return this.pending.get(p.name);const task=this.download(p).then(r=>{this.failures.delete(p.url);this.reported.delete(p.url);return r;}).catch(e=>{this.report(p,e);throw e;});this.pending.set(p.name,task);try{return await task;}finally{this.pending.delete(p.name);}}
 async fetchResponse(p,key){
  if(!Platform.isDesktopApp){if(key)return mobileAuthenticatedGet(p.url,key);try{return await requestUrl({url:p.url,method:'GET',throw:false});}catch{throw Error('Public image request failed');}}
  let url=p.url;
  for(let hop=0;hop<=5;hop++){
   const host=safeHost(url);const auth=host==='hackmd.io'&&!!key;
   const headers=auth?{Authorization:'Bearer '+key}:{};
   this.log('GET',{host,hop,authenticated:auth});
   const res=await desktopGet(url,headers);
   this.log('HTTP',{host,hop,status:res.status});
   if(!REDIRECTS.has(res.status))return res;
   if(hop===5)throw Error('Too many HTTP redirects');
   const location=header(res,'location');if(!location)throw Error('HTTP '+res.status+' — Missing Location header');
   let next;try{next=new URL(location,url);}catch{throw Error('Invalid redirect URL');}
   if(!allowedRedirect(next))throw Error('Redirect blocked: unexpected destination');
   this.log('Redirect',{status:res.status,from:host,to:next.hostname,authenticatedNext:next.hostname==='hackmd.io'&&!!key});
   url=next.href;
  }
 }
 async requestImage(p){if(!this.parse(p.url))throw Error('Unsupported URL');if(/\.svg$/i.test(p.name))throw Error('SVG download is unsupported');const key=this.settings.apiKey.trim();const res=await this.fetchResponse(p,key);const mime=Object.entries(res.headers||{}).find(([k])=>k.toLowerCase()==='content-type')?.[1]||'';const type=mime.split(';')[0].trim().toLowerCase();const bytes=new Uint8Array(res.arrayBuffer);this.log('Response',{url:p.url,status:res.status,contentType:type,bytes:bytes.length});const error=msg=>Object.assign(Error('HTTP '+res.status+' — '+msg),{status:res.status});if(res.status!==200){const text=new TextDecoder().decode(bytes.slice(0,4096));const code=text.match(/<Code>([A-Za-z][A-Za-z0-9]{0,63})<\/Code>/)?.[1];const reason=res.status===401||res.status===403?'Check API Key, image permission or signed URL':'Request failed';throw error(reason+(code?' (S3: '+code+')':''));}if(!bytes.length||bytes.length>30*1024*1024)throw error('Empty image or exceeds 30 MiB');const ascii=(a,b)=>String.fromCharCode(...bytes.slice(a,b));const signature=bytes[0]===137&&ascii(1,4)==='PNG'||bytes[0]===255&&bytes[1]===216||ascii(0,3)==='GIF'||ascii(0,4)==='RIFF'&&ascii(8,12)==='WEBP'||ascii(0,2)==='BM'||ascii(4,8)==='ftyp'&&['avif','avis'].includes(ascii(8,12));if(!signature||!(/^(image\/(png|jpeg|gif|webp|avif|bmp|x-ms-bmp)|application\/octet-stream)$/.test(type)||!type))throw error('Unsupported image response (Content-Type: '+(type||'missing')+')');return res;}
 async download(p){const res=await this.requestImage(p);if(!this.active)throw Error('Plugin unloaded');const folder=normalizePath(this.settings.folder);let path='';for(const part of folder.split('/').filter(Boolean)){path=path?path+'/'+part:part;if(!this.app.vault.getAbstractFileByPath(path)){try{await this.app.vault.createFolder(path);}catch(e){if(!this.app.vault.getAbstractFileByPath(path))throw e;}}}const target=normalizePath(folder+'/'+p.name);if(this.app.vault.getAbstractFileByPath(target))return 'existing';await this.app.vault.createBinary(target,res.arrayBuffer);return 'downloaded';}
 async batch(current=false,retry=false){if(this.running){new Notice('HackMD download already running');return;}this.running=true;let ok=0,existing=0,failed=0;try{const urls=new Set();const activeFile=this.app.workspace.getActiveFile();if(current&&(!activeFile||activeFile.extension!=='md')){new Notice('Open a Markdown note first');return;}if(retry){for(const url of this.failures.keys())urls.add(url);}else{for(const f of current?[activeFile]:this.app.vault.getMarkdownFiles()){const md=await this.app.vault.cachedRead(f);for(const match of md.matchAll(/https:\/\/hackmd\.io\/_uploads\/[^\s)<>"'\]]+/g)){const p=this.parse(match[0]);if(p)urls.add(p.url);}}}if(!urls.size){new Notice('No HackMD images to fetch');return;}for(const url of urls){if(!this.active)break;try{this.reported.delete(url);if(await this.cache(url)==='downloaded')ok++;else existing++;}catch(e){failed++;this.report(this.parse(url),e);}}new Notice(`HackMD images: ${ok} downloaded, ${existing} existing, ${failed} failed`,10000);if(failed&&this.active)this.showReport();if(this.active){const root=this.app.workspace.containerEl;for(const img of root.querySelectorAll('img'))if(img.complete&&!img.naturalWidth)this.fail(img).catch(()=>{});}}catch(e){new Notice('HackMD image scan failed');}finally{this.running=false;}}

 onunload(){this.active=false;for(const img of this.changed){const p=this.states.get(img);if(p&&img.isConnected)img.setAttribute('src',p.url);}this.changed.clear();}
};
class Settings extends PluginSettingTab{constructor(app,plugin){super(app,plugin);this.plugin=plugin;}display(){const el=this.containerEl;el.empty();new Setting(el).setName('Local image folder').setDesc('Vault-relative path; preferred when duplicate filenames exist.').addText(t=>t.setValue(this.plugin.settings.folder).onChange(async v=>{v=v.trim();if(!v||v.split(/[\\/]/).some(p=>p==='..')||/^[\\/]|:/.test(v))return;this.plugin.settings.folder=normalizePath(v);await this.plugin.saveData(this.plugin.settings);}));new Setting(el).setName('Automatically cache HackMD images').setDesc('Downloads missing images, including after rendering fails. Uses API key if configured. Never changes Markdown.').addToggle(t=>t.setValue(this.plugin.settings.cache).onChange(async v=>{this.plugin.settings.cache=v;await this.plugin.saveData(this.plugin.settings);}));new Setting(el).setName('Enable Debug Log').setDesc('Log redirect hosts, authentication enabled, HTTP status, content type and size. Never logs API keys or signed redirect URLs.').addToggle(t=>t.setValue(this.plugin.settings.debug).onChange(async v=>{this.plugin.settings.debug=v;await this.plugin.saveData(this.plugin.settings);}));new Setting(el).setName('Test API Key').setDesc('Request a specified image without saving it.').addButton(b=>b.setButtonText('Test').onClick(()=>this.plugin.testPrompt()));new Setting(el).setName('HackMD API Key').setDesc('Bearer token only. Stored locally in plugin data.json as plaintext; do not sync or commit that file.').addText(t=>{t.inputEl.type='password';t.inputEl.autocomplete='off';t.setPlaceholder('Enter HackMD API token').setValue(this.plugin.settings.apiKey).onChange(async v=>{this.plugin.settings.apiKey=v.trim().replace(/^Bearer\s+/i,'');await this.plugin.saveData(this.plugin.settings);});});}}

// Cloudflare Turnstile check before any request that sends an email (sign-up,
// password reset, source-claim and account codes). The Worker verifies the token
// server-side; this module only shows the check and returns its token.
let loading,active;
const failure=()=>Object.assign(new Error('human_check_failed'),{code:'human_check_failed',status:400});
function loadChallenge(){
 if(globalThis.turnstile)return Promise.resolve(globalThis.turnstile);
 if(!loading)loading=new Promise((resolve,reject)=>{
  const script=document.createElement('script');script.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';script.async=true;
  const timer=setTimeout(()=>{script.remove();loading=null;reject(failure());},15000);
  script.onload=()=>{clearTimeout(timer);if(globalThis.turnstile)resolve(globalThis.turnstile);else{loading=null;reject(failure());}};
  script.onerror=()=>{clearTimeout(timer);script.remove();loading=null;reject(failure());};document.head.append(script);
 });return loading;
}
// options.action and options.reason let other features (the research assistant) use
// the same check with their own Turnstile action and explanation.
export async function verifyHuman(sitekey,options={}){
 const action=options.action||'auth_email',reason=options.reason||'This short check stops automated sign-ups, which keeps account emails working for everyone.';
 if(!sitekey||active)throw failure();active=true;let dialog,widget,service,timer;
 try{
  service=await loadChallenge();dialog=document.createElement('dialog');dialog.className='member-human-check';dialog.setAttribute('aria-labelledby','human-check-heading');
  dialog.innerHTML='<h2 id="human-check-heading">Quick check</h2><p></p><div data-human-widget></div><button type="button" class="button button-outline">Cancel</button>';
  dialog.querySelector('p').textContent=reason;document.body.append(dialog);dialog.showModal();
  return await new Promise((resolve,reject)=>{
   timer=setTimeout(()=>reject(failure()),180000);
   const finish=token=>{clearTimeout(timer);token?resolve(token):reject(failure());};
   dialog.addEventListener('cancel',()=>finish(null),{once:true});dialog.querySelector('button').addEventListener('click',()=>finish(null),{once:true});
   widget=service.render(dialog.querySelector('[data-human-widget]'),{sitekey,action,size:'flexible',callback:finish,'error-callback':()=>finish(null),'expired-callback':()=>finish(null),'timeout-callback':()=>finish(null)});
  });
 }finally{clearTimeout(timer);if(widget!==undefined)service?.remove(widget);dialog?.close();dialog?.remove();active=false;}
}
// Requests that send an email, and so need the check when it is switched on.
export function needsHumanCheck(method,path){
 return method==='POST'&&(path==='/auth/register'||path==='/auth/request'||path==='/account/verification'||/^\/sources\/[a-z0-9-]+\/claim-code$/.test(path));
}

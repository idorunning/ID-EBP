import {handleResearch,handleExplore,runResearchIndex,authorisedResearchIndex} from '../backend/research.mjs';
import {runDirectoryTasks,serveSourceMedia,timedOperation,boundedBody,directoryEndpoint} from '../backend/maintenance.mjs';
import {ASSETS} from './assets.generated.mjs';
import {handleApi} from '../backend/api.mjs';
import {publicDocument,catalogueFromCommunity,sitemap} from '../backend/seo.mjs';
import {CATALOGUE} from './catalogue.generated.mjs';

// Each request reads the published catalogue itself. Workers cannot share an
// in-flight promise between requests: once the request that created it ends,
// every other request awaiting it fails ("can never settle"), which served 503s
// to overlapping visitors and crawlers. No published record is retained.
function readCommunity(env){
 return timedOperation(async signal=>{
  const endpoint=directoryEndpoint(env.DIRECTORY_API_URL);
  if(!env.DIRECTORY_PROXY_SECRET)throw Error('Account service proxy is not configured');
  const reply=await fetch(endpoint+'/api/community',{redirect:'manual',headers:{'X-IDEBP-Proxy-Key':env.DIRECTORY_PROXY_SECRET},signal});
  if(!reply.ok){await reply.body?.cancel();throw Error('Directory unavailable');}
  const data=JSON.parse(new TextDecoder().decode(await boundedBody(reply,4194304,signal)));
  if(!data||typeof data!=='object'||Array.isArray(data)||!data.sources||typeof data.sources!=='object'||Array.isArray(data.sources))throw Error('Invalid directory response');
  return data;
 },10000);
}
// Record Cloudflare Email Routing provider acceptance separately from code
// generation. Provider acceptance is not proof of inbox delivery.
async function recordMailOutcome(env,purpose,accepted){
 if(!env.DIRECTORY_API_URL||!env.DIRECTORY_PROXY_SECRET)return;
 const kind=purpose==='claim'?'claim':'auth';
 try{
  const endpoint=directoryEndpoint(env.DIRECTORY_API_URL);
  const response=await timedOperation(signal=>fetch(endpoint+'/api/funnel/mail-status',{
   method:'POST',redirect:'manual',signal,
   headers:{'Content-Type':'application/json','Origin':'https://www.id-ebp.org','X-IDEBP-Proxy-Key':env.DIRECTORY_PROXY_SECRET,'X-IDEBP-Internal':'scheduled'},
   body:JSON.stringify({event:kind+'_mail_'+(accepted?'accepted':'failed')})
  }),5000);
  await response.body?.cancel();
 }catch{/* Email outcome telemetry must never affect verification. */}
}
async function processApiResponse(response,request,env,signal,context){
 if([204,205,304].includes(response.status))return response;
 // All account endpoints return JSON. Validate and strip private delivery data
 // at the public boundary for both the proxied and direct backend paths.
 const data=JSON.parse(new TextDecoder().decode(await boundedBody(response,4194304,signal)));
 if(!data||typeof data!=='object'||Array.isArray(data))throw Error('Invalid account response');
 if(Object.hasOwn(data,'internalDelivery')){
  const delivery=data.internalDelivery;delete data.internalDelivery;
  const path=new URL(request.url).pathname;
  const deliveryRoute=path==='/api/auth/request'||path==='/api/auth/register'||path==='/api/account/verification'||/^\/api\/sources\/[a-z0-9-]+\/claim-code$/.test(path);
  if(response.ok&&request.method==='POST'&&deliveryRoute){
   const {email,code,link,purpose}=delivery||{};
   // Sign-up and password emails carry a single-use link to this site only.
   const validLink=typeof link==='string'&&link.length<=700&&/^https:\/\/(www\.id-ebp\.org|idebp-preview\.[a-z0-9-]+\.workers\.dev)\/(confirm-email|reset-password)#token=[A-Za-z0-9_-]{20,200}&type=(signup|recovery|magiclink|email)$/.test(link);
   if(env.AUTH_EMAIL_ENABLED!=='true'||!env.EMAIL||typeof email!=='string'||email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!(validLink||(typeof code==='string'&&/^\d{6,10}$/.test(code))))throw Error('Mail unavailable');
   const audit=accepted=>{const report=recordMailOutcome(env,purpose,accepted);if(context?.waitUntil)context.waitUntil(report);else void report;};
   let message;
   if(validLink){
    const safe=link.replace(/&/g,'&amp;');
    const kinds={
     confirm:['Confirm your ID-EBP account','Confirm your email address to finish creating your ID-EBP account.','Confirm my email address'],
     reset:['Reset your ID-EBP password','We received a request to reset the password for your ID-EBP account.','Choose a new password'],
     existing:['You already have an ID-EBP account','Someone tried to create a new ID-EBP account with this email address. You already have an account, so no new one was created. If you have forgotten your password, you can choose a new one.','Choose a new password']
    };
    const [subject,intro,action]=kinds[purpose]||kinds.reset;
    const note='This link works once and expires within an hour. If you did not ask for this, ignore this email and nothing will change.';
    message={subject,text:`${intro}\n\n${action}: ${link}\n\n${note}\n\nID-EBP, a Thinking About Policing project`,html:`<p>${intro}</p><p><a href="${safe}" style="display:inline-block;background:#2b3240;color:#ffffff;padding:12px 18px;border-radius:3px;text-decoration:none;font-weight:600">${action}</a></p><p style="font-size:13px;color:#555555">If the button does not work, copy this address into your browser:<br>${safe}</p><p style="font-size:13px;color:#555555">${note}</p><p style="font-size:13px;color:#555555">ID-EBP, a Thinking About Policing project</p>`};
   }else{
    const claim=purpose==='claim',account=purpose==='account',label=account?'account verification':claim?'source claim':'verification';
    const instruction=account?'Return to your account settings on id-ebp.org and enter this code for the action you requested.':claim?'Return to your claim form on id-ebp.org and enter this code, then press Send claim.':'Enter it on id-ebp.org.';
    message={subject:`Your ID-EBP ${label} code`,text:`Your ID-EBP ${label} code is ${code}. ${instruction} This code expires in 10 minutes. Do not share it. If you did not request it, ignore this email.`,html:`<p>Your ID-EBP ${label} code is:</p><h2>${code}</h2><p>${instruction} This code expires in 10 minutes. Do not share it. If you did not request it, ignore this email.</p>`};
   }
   try {
   await timedOperation(()=>env.EMAIL.send({to:email,from:{email:'sign-in@auth.id-ebp.org',name:'ID-EBP'},...message}));
    audit(true);
   } catch(error) {
    audit(false);
    throw error;
   }
  }
 }
 const headers=new Headers(response.headers);headers.delete('Content-Length');headers.delete('Content-Encoding');
 return Response.json(data,{status:response.status,headers});
}

export default {
  async scheduled(controller,env,context){
    // Use the event's scheduled time, not delivery time, so a delayed trigger
    // cannot turn a five-minute notice run into an extra source-check batch.
    const scheduledAt=new Date(controller.scheduledTime),valid=Number.isFinite(scheduledAt.getTime());
    context.waitUntil(runDirectoryTasks(env,{maintenance:valid&&scheduledAt.getUTCMinutes()%30===0,scheduledTime:valid?scheduledAt.toISOString():null,report:summary=>console.log(JSON.stringify(summary))}));
    if(env.AI)context.waitUntil(runResearchIndex(env).then(r=>console.log(JSON.stringify({event:'research_index',completed:r.completed}))).catch(()=>console.log(JSON.stringify({event:'research_index',status:'retry'}))));
  },
  async fetch(request,env={},context={}) {
    const url=new URL(request.url);
    const security={
      'X-Content-Type-Options':'nosniff',
      ...(url.protocol==='https:'?{'Strict-Transport-Security':'max-age=31536000; includeSubDomains'}:{}),
      'Referrer-Policy':'strict-origin-when-cross-origin',
      'X-Frame-Options':'DENY',
      'Permissions-Policy':'camera=(), microphone=(), geolocation=()',
      'Content-Security-Policy':"default-src 'self'; script-src 'self' https://static.cloudflareinsights.com; style-src 'self'; img-src 'self' blob: data:; connect-src 'self' https://cloudflareinsights.com; font-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'none'",
      'X-Robots-Tag':'noindex, nofollow',
    };
    // Keep the purchased domain canonical; leave the workers.dev preview usable.
    if(url.hostname==='id-ebp.org'||(url.hostname==='www.id-ebp.org'&&url.protocol!=='https:')){
      url.hostname='www.id-ebp.org';
      url.protocol='https:';
      url.port='';
      return new Response(null,{status:308,headers:{...security,Location:url.href,'Cache-Control':'public, max-age=3600'}});
    }
    if(['/api/research','/api/research/tags','/api/research/stats','/api/research/filters'].includes(url.pathname))return handleResearch(request,security,env);
    if(url.pathname.startsWith('/api/explore/'))return handleExplore(request,security);
    if(url.pathname==='/api/internal/research-index'&&await authorisedResearchIndex(request,env)){
      try{return Response.json(await runResearchIndex(env,{batches:4}),{headers:{...security,'Cache-Control':'no-store'}});}catch{return Response.json({error:'Indexing will retry'},{status:503,headers:{...security,'Cache-Control':'no-store'}});}
    }
    if(url.pathname.startsWith('/api/internal/'))return new Response('Not found',{status:404,headers:{...security,'Cache-Control':'no-store'}});
    if(url.pathname.startsWith('/api/')){
      try{
        let response;
        if(env.DIRECTORY_API_URL){
          if(url.pathname==='/api/community'&&request.method==='GET')response=Response.json(await readCommunity(env));
          else response=await timedOperation(async signal=>{
            const endpoint=directoryEndpoint(env.DIRECTORY_API_URL);
            if(!env.DIRECTORY_PROXY_SECRET)throw Error('Account service proxy is not configured');
            const headers=new Headers(request.headers);headers.delete('Host');headers.delete('Authorization');headers.delete('X-IDEBP-Internal');
            headers.set('X-IDEBP-Mail-Ready',env.AUTH_EMAIL_ENABLED==='true'&&env.EMAIL?'true':'false');
            headers.set('X-IDEBP-Proxy-Key',env.DIRECTORY_PROXY_SECRET);
            headers.set('X-IDEBP-Client-IP',request.headers.get('CF-Connecting-IP')||'unknown');
            let body;
            if(!['GET','HEAD'].includes(request.method)){
              if(Number(request.headers.get('Content-Length'))>16384)return Response.json({error:{code:'body_too_large',message:'The submitted details are too long.'}},{status:413});
              try{body=await boundedBody(request,16384,signal);}catch(error){if(signal.aborted)throw error;return Response.json({error:{code:'body_too_large',message:'The submitted details are too long.'}},{status:413});}
              headers.delete('Content-Length');
            }
            const upstream=await fetch(new Request(endpoint+url.pathname+url.search,{method:request.method,headers,body,redirect:'manual',signal}));
            if(upstream.status>=300&&upstream.status<400){await upstream.body?.cancel();throw Error('Account service redirect refused');}
            const bytes=await boundedBody(upstream,4194304,signal);
            const responseHeaders=new Headers(upstream.headers);responseHeaders.delete('Content-Length');responseHeaders.delete('Content-Encoding');
            return new Response([204,205,304].includes(upstream.status)?null:bytes,{status:upstream.status,headers:responseHeaders});
          },30000);
        }else{
          let directRequest=request;
          if(!['GET','HEAD'].includes(request.method)){
            let body;
            try{body=await timedOperation(signal=>boundedBody(request,16384,signal));}
            catch(error){if(error.message==='Response too large')response=Response.json({error:{code:'body_too_large',message:'The submitted details are too long.'}},{status:413});else throw error;}
            if(!response)directRequest=new Request(request.url,{method:request.method,headers:request.headers,body});
          }
          // Backend calls already have individual deadlines. Racing this entire
          // mutation would return failure while its database work kept running.
          if(!response)response=await handleApi(directRequest,env);
        }
        response=await timedOperation(signal=>processApiResponse(response,request,env,signal,context),20000);
        const headers=new Headers(response.headers);for(const [name,value] of Object.entries(security))headers.set(name,value);
        headers.set('Cache-Control','private, no-store, max-age=0');headers.set('Pragma','no-cache');headers.set('Vary','Cookie');
        return new Response(request.method==='HEAD'?null:response.body,{status:response.status,headers});
      }catch{return Response.json({error:{code:'service_unavailable',message:'The account service is temporarily unavailable. You can still browse the directory.'}},{status:503,headers:{...security,'Cache-Control':'no-store'}});}
    }
    if(!['GET','HEAD'].includes(request.method))return new Response('Method not allowed',{status:405,headers:{...security,Allow:'GET, HEAD'}});
    const production=url.hostname==='www.id-ebp.org';
    if(url.pathname==='/robots.txt')return new Response(request.method==='HEAD'?null:production?'User-agent: *\nAllow: /\nDisallow: /api/\nSitemap: https://www.id-ebp.org/sitemap.xml\n':'User-agent: *\nDisallow: /\n',{headers:{...security,'Content-Type':'text/plain; charset=utf-8'}});
    if(url.pathname==='/map'){const page=ASSETS['/map.html'];return new Response(request.method==='HEAD'?null:page.body,{headers:{...security,'Content-Type':page.type,'X-Robots-Tag':production?'index, follow, max-image-preview:large':'noindex, nofollow','Cache-Control':'public, max-age=60'}});}
    if(url.pathname.endsWith('/')&&url.pathname!=='/')return Response.redirect(url.origin+url.pathname.replace(/\/+$/,'')+url.search,308);
    const mediaMatch=url.pathname.match(/^\/media\/sources\/([a-z0-9-]+)\/(logo|portrait)$/);
    const documentRoute=!url.pathname.split('/').pop().includes('.')||['/sitemap.xml','/catalogue.json','/llms.txt'].includes(url.pathname);
    if(documentRoute||mediaMatch){
      let community=null;
      if(env.DIRECTORY_API_URL){
        try{community=await readCommunity(env);}
        catch(error){console.error('directory_read_failed',error.name,error.message);return new Response('The directory is temporarily unavailable. Please try again shortly.',{status:503,headers:{...security,'Retry-After':'60'}});}
      }
      if(mediaMatch){const response=await serveSourceMedia(mediaMatch[1],mediaMatch[2],community);const headers=new Headers(response.headers);for(const [name,value] of Object.entries(security))if(!headers.has(name))headers.set(name,value);return new Response(request.method==='HEAD'?null:response.body,{status:response.status,headers});}
      if(url.pathname.startsWith('/source/')&&community?.redirects?.[url.pathname.slice(8)])return Response.redirect(url.origin+'/source/'+community.redirects[url.pathname.slice(8)],308);
      const sources=catalogueFromCommunity(CATALOGUE,community);
      if(url.pathname==='/sitemap.xml')return new Response(request.method==='HEAD'?null:sitemap(sources),{headers:{...security,'Content-Type':'application/xml; charset=utf-8','Cache-Control':'public, max-age=60'}});
      if(url.pathname==='/catalogue.json')return new Response(request.method==='HEAD'?null:JSON.stringify({name:'ID-EBP public source catalogue',url:'https://www.id-ebp.org',summaryNotice:'Auto-generated source summaries; source ownership verification is not study-quality certification.',sources:sources.map(s=>({id:s.id,name:s.name,url:s.url,profileUrl:'https://www.id-ebp.org/source/'+s.id,summary:s.about,country:s.country,topics:s.topics,types:s.types,verifiedOwner:Boolean(s.signals?.organisationConfirmed),checked:s.checked}))}),{headers:{...security,'Content-Type':'application/json; charset=utf-8','X-Robots-Tag':production?'index, follow':'noindex, nofollow'}});
      if(url.pathname==='/llms.txt')return new Response(request.method==='HEAD'?null:'# International Directory of Evidence-Based Policing\n\nID-EBP is owned and operated by Thinking About Policing (https://thinkingaboutpolicing.org). It signposts research sources; it does not certify individual studies. Source summaries are auto-generated and labelled.\n\n- [Directory](https://www.id-ebp.org/directory)\n- [Source guide](https://www.id-ebp.org/source-guide)\n- [Ranking and ownership verification](https://www.id-ebp.org/ranking)\n- [Public catalogue JSON](https://www.id-ebp.org/catalogue.json)\n- [Sitemap](https://www.id-ebp.org/sitemap.xml)\n- [Who owns and runs ID-EBP](https://www.id-ebp.org/ownership)\n- [Listing and contact policy](https://www.id-ebp.org/listing-policy)\n- [Terms of use](https://www.id-ebp.org/terms)\n\nContact: hello@thinkingaboutpolicing.org\n',{headers:{...security,'Content-Type':'text/plain; charset=utf-8'}});
      const page=publicDocument(ASSETS['/index.html'].body,url.pathname,url.searchParams,sources);
      const nonce=btoa(crypto.randomUUID());
      const html=page.html.replace('<script type="application/ld+json">',`<script type="application/ld+json" nonce="${nonce}">`);
      return new Response(request.method==='HEAD'?null:html,{status:page.status,headers:{...security,'X-Robots-Tag':production&&page.indexable?'index, follow, max-image-preview:large':(production?'noindex, follow':'noindex, nofollow'),'Content-Security-Policy':security['Content-Security-Policy'].replace("script-src 'self'",`script-src 'self' 'nonce-${nonce}'`),'Content-Type':'text/html; charset=utf-8','Cache-Control':page.indexable?'public, max-age=30':'private, no-store'}});
    }
    let path=url.pathname;
    if(path==='/')path='/index.html';
    const asset=ASSETS[path];
    if(!asset)return new Response('Not found',{status:404,headers:security});
    const body=asset.base64?Uint8Array.from(atob(asset.body),c=>c.charCodeAt(0)):asset.body;
    return new Response(request.method==='HEAD'?null:body,{headers:{...security,'Content-Type':asset.type,'X-Robots-Tag':production&&['/favicon.png','/assets/brand/id-ebp-approved.webp'].includes(path)?'index, follow':security['X-Robots-Tag'],'Cache-Control':'public, max-age=60'}});
  }
};


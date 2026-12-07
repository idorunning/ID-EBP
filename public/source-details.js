// Public directory information is separate from approved account/ownership contacts.
import {safeUrl} from './ranking.js';

const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const COPY={
 en:{summary:'Auto-generated summary',declared:'Source-provided summary',website:'Website',contactPage:'Contact page',publicContact:'Contact & links',evidence:'Published contact details',noEmail:'No public email confirmed in this review.',checked:'Website checked',redirected:'Redirect checked',restricted:'Automated access restricted',unreachable:'Link could not be verified',missing:'Page not found',date:'Checked',photo:'Professional profile photo',photoSource:'Photo source',correction:'If details are incorrect or you wish to be removed, email',auditDetail:'Link check details'},
 fr:{summary:'Résumé généré automatiquement',declared:'Résumé fourni par la source',website:'Site web',contactPage:'Page de contact',publicContact:'Contact et liens',evidence:'Coordonnées publiées',noEmail:'Aucune adresse électronique publique confirmée lors de cet examen.',checked:'Site vérifié',redirected:'Redirection vérifiée',restricted:'Accès automatisé restreint',unreachable:'Lien non vérifiable',missing:'Page introuvable',date:'Vérifié le',photo:'Photo de profil professionnel',photoSource:'Source de la photo',correction:'Si les informations sont incorrectes ou si vous souhaitez être retiré, écrivez à',auditDetail:'Détails de la vérification'},
 es:{summary:'Resumen generado automáticamente',declared:'Resumen proporcionado por la fuente',website:'Sitio web',contactPage:'Página de contacto',publicContact:'Contacto y enlaces',evidence:'Datos de contacto publicados',noEmail:'No se confirmó ningún correo público en esta revisión.',checked:'Sitio comprobado',redirected:'Redirección comprobada',restricted:'Acceso automatizado restringido',unreachable:'Enlace sin verificar',missing:'Página no encontrada',date:'Comprobado',photo:'Fotografía de perfil profesional',photoSource:'Fuente de la fotografía',correction:'Si los datos son incorrectos o desea que se retiren, escriba a',auditDetail:'Detalles de la comprobación'}
};
const copy=lang=>COPY[lang]||COPY.en;
const link=(url,label,cls='')=>safeUrl(url)?`<a${cls?` class="${cls}"`:''} href="${esc(safeUrl(url))}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`:'';
export function summaryLabel(source,lang='en'){
 const generated=source.summaryGenerated??source.provenance!=='Source-declared';
 return `<span class="audit-summary-label">${esc(copy(lang)[generated?'summary':'declared'])}</span>`;
}
export function validPublicEmail(value){
 return typeof value==='string'&&value.length<=254&&/^[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9](?:[A-Z0-9.-]*[A-Z0-9])?\.[A-Z]{2,}$/i.test(value)?value:null;
}
function socialLabel(url){
 const host=new URL(url).hostname.replace(/^www\./,'');
 return /(^|\.)linkedin\.com$/.test(host)?'LinkedIn':/^(x\.com|twitter\.com)$/.test(host)?'X':/facebook\.com$/.test(host)?'Facebook':/(youtube\.com|youtu\.be)$/.test(host)?'YouTube':host;
}
const VERIFY_COPY={
 en:{verifiedBy:'Verified by the source',verifiedOn:'Confirmed {date}',unverified:'Links without a tick were found by ID-EBP and have not yet been confirmed by the source.',vendors:'Buy, order or subscribe',vendorLink:'Official shop'},
 fr:{verifiedBy:'Vérifié par la source',verifiedOn:'Confirmé le {date}',unverified:'Les liens sans coche ont été trouvés par ID-EBP et ne sont pas encore confirmés par la source.',vendors:'Acheter, commander ou s’abonner',vendorLink:'Boutique officielle'},
 es:{verifiedBy:'Verificado por la fuente',verifiedOn:'Confirmado el {date}',unverified:'Los enlaces sin marca los encontró ID-EBP y la fuente aún no los ha confirmado.',vendors:'Comprar, pedir o suscribirse',vendorLink:'Tienda oficial'}
};
const vcopy=lang=>VERIFY_COPY[lang]||VERIFY_COPY.en;
// Scheme and host are case-insensitive; path, query and fragment are not.
function urlKey(value){try{const u=new URL(String(value));return u.protocol+'//'+u.host.toLowerCase()+(u.pathname.replace(/\/+$/,'')||'')+u.search+u.hash;}catch{return null;}}
const sameUrl=(a,b)=>{const x=urlKey(a);return Boolean(x)&&x===urlKey(b);};
function vendorLabel(url){try{return new URL(url).hostname.replace(/^www\./,'');}catch{return url;}}
// The source confirmed a detail only while the live value still matches what
// it confirmed; anything changed since then is shown as unconfirmed.
export function ownerVerification(source){
 const v=source.ownerVerified;
 if(!v||typeof v!=='object'||!/^\d{4}-\d{2}-\d{2}/.test(String(v.at||'')))return null;
 const list=value=>Array.isArray(value)?value:[];
 return {
  at:String(v.at).slice(0,10),
  website:sameUrl(source.url,v.website),
  contactName:Boolean(source.contactName)&&source.contactName===v.contactName,
  contactEmail:Boolean(source.contactEmail)&&String(source.contactEmail).toLowerCase()===String(v.contactEmail||'').toLowerCase(),
  contactPage:sameUrl(source.contactPage,v.contactPage),
  link:url=>list(v.social).some(item=>sameUrl(item,url))||list(v.vendorLinks).some(item=>sameUrl(item,url))
 };
}
export function contactMarkup(source,lang='en'){
 const c=copy(lang),vc=vcopy(lang),email=validPublicEmail(source.contactEmail),verified=ownerVerification(source);
 const social=[...new Set((source.social||[]).map(safeUrl).filter(Boolean))];
 const vendors=[...new Set((source.vendorLinks||[]).map(safeUrl).filter(Boolean))];
 const evidence=[...new Set((source.contactEvidence||[]).map(item=>typeof item==='string'?item:item.url).filter(safeUrl))];
 const items=[];
 if(safeUrl(source.url))items.push({ok:verified?.website,html:link(source.url,c.website,'contact-website')});
 if(email)items.push({ok:verified?.contactEmail,html:`<a href="mailto:${esc(email)}">${esc(email)}</a>`});
 if(source.contactPage&&source.contactPage!==source.url&&safeUrl(source.contactPage))items.push({ok:verified?.contactPage,html:link(source.contactPage,c.contactPage)});
 for(const url of social)items.push({ok:verified?.link(url),html:link(url,socialLabel(url),'contact-social')});
 const vendorItems=vendors.map(url=>({ok:verified?.link(url),html:link(url,vendorLabel(url),'contact-vendor')}));
 const date=verified?new Intl.DateTimeFormat(lang==='en'?'en-GB':lang,{dateStyle:'medium',timeZone:'UTC'}).format(new Date(verified.at+'T12:00:00Z')):'';
 const confirmed=[...items,...vendorItems].filter(item=>item.ok);
 const mark=item=>item.ok?item.html.replace(/^<a /,'<a data-owner-verified="true" '):item.html;
 const name=source.contactName?`<p class="contact-name">${esc(source.contactName)}${verified?.contactName?` <span class="contact-check" title="${esc(vc.verifiedBy)}">✓</span>`:''}</p>`:'';
 const header=confirmed.length?`<div class="owner-verified-note"><span class="verified-stamp">${'<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 3 7v6c0 5 9 9 9 9s9-4 9-9V7zM8 12l3 3 5-6"/></svg>'}<span>${esc(vc.verifiedBy)}</span></span><small>${esc(vc.verifiedOn.replace('{date}',date))}</small></div>`:'';
 const unconfirmed=confirmed.length&&[...items,...vendorItems].some(item=>!item.ok)?`<p class="small muted contact-unverified-note">${esc(vc.unverified)}</p>`:'';
 return `<section class="profile-section source-public-contact${confirmed.length?' has-owner-verified':''}"><h2>${esc(c.publicContact)}</h2>${header}${portraitMarkup(source,lang)}${name}<div class="source-contact-links">${items.map(mark).join('')}</div>${vendorItems.length?`<h3 class="contact-vendors-title">${esc(vc.vendors)}</h3><div class="source-contact-links contact-vendor-links">${vendorItems.map(mark).join('')}</div>`:''}${unconfirmed}${!email?`<p class="small muted">${esc(c.noEmail)}</p>`:''}${evidence.length?`<details class="check-links"><summary>${esc(c.evidence)}</summary><ul>${evidence.map(url=>`<li>${link(url,url)}</li>`).join('')}</ul></details>`:''}</section>`;
}
export function portraitMarkup(source,lang='en',placement='profile'){
 const photo=source.portrait;
 if(!photo||!/^(\/assets\/people\/[a-z0-9-]+\.(webp|png|jpg|jpeg)|\/media\/sources\/[a-z0-9-]+\/portrait)$/.test(photo.path||'')||!safeUrl(photo.sourceUrl))return '';
 return `<figure class="source-portrait${placement==='card'?' source-card-portrait':''}"><img src="${esc(photo.path)}" alt="${esc(photo.alt||source.owner||source.name)}" loading="lazy" decoding="async" width="160" height="160"><figcaption>${link(photo.sourceUrl,photo.credit||copy(lang).photoSource)}</figcaption></figure>`;
}
export function linkAuditMarkup(source,lang='en'){
 const a=source.linkAudit;if(!a)return '';
 const c=copy(lang),labels={working:c.checked,redirected:c.redirected,restricted:c.restricted,unreachable:c.unreachable,'not-found':c.missing};
 const status=Object.hasOwn(labels,a.status)?a.status:'unreachable';
 const date=/^\d{4}-\d{2}-\d{2}/.test(a.checkedAt||'')?a.checkedAt.slice(0,10):'';
 const detail=a.note?`<details class="audit-check-detail"><summary>${esc(c.auditDetail)}</summary><p>${esc(a.note)}</p>${a.httpStatus?`<p class="small muted">HTTP ${esc(a.httpStatus)}</p>`:''}</details>`:'';
 return `<div class="source-link-audit"><span class="audit-status audit-status-${status}">${esc(labels[status])}</span>${date?`<span class="small muted">${esc(c.date)} <time datetime="${date}">${new Intl.DateTimeFormat(lang,{dateStyle:'medium',timeZone:'UTC'}).format(new Date(date+'T12:00:00Z'))}</time></span>`:''}${detail}</div>`;
}
export function correctionNotice(lang='en'){
 return `<p class="source-correction">${esc(copy(lang).correction)} <a href="mailto:hello@thinkingaboutpolicing.org">hello@thinkingaboutpolicing.org</a>.</p>`;
}

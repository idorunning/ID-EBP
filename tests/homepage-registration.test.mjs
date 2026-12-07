import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {renderMemberPage} from '../public/members.js';

const page=(lang='en',query='add=1')=>renderMemberPage({path:'/source-workspace',params:new URLSearchParams(query),lang,sources:[]});
test('new institute route opens its form first, without duplicating it',()=>{
 const html=page();
 assert.match(html,/id="add-new-source"[^>]*open/);
 assert.equal((html.match(/id="add-new-source"/g)||[]).length,1);
 assert.ok(html.indexOf('id="add-new-source"')<html.indexOf('<h2>Sources you manage</h2>'));
 assert.match(html,/href="\/register\?next=add-source"/);
  assert.equal(html.includes("${esc(tr(lang,"),false);
});
test('registration route is translated into all three supported interface languages',()=>{
 const translations={
  en:['Add an institute or organisation','Register here to continue.'],
  fr:['Ajouter un institut ou organisme','Inscrivez-vous pour continuer.'],
  es:['Añadir un instituto u organización','Regístrese para continuar.']
 };
 for(const [lang,phrases] of Object.entries(translations)){
  const html=page(lang);
  for(const phrase of phrases)assert.ok(html.includes(phrase),lang+' '+phrase);
  assert.ok(html.includes('href="/register?next=add-source"'));
  assert.equal(html.includes("${esc(tr(lang,"),false);
 }
});
test('homepage keeps its icons and callouts and links out to separate pages instead of one long page',()=>{
 const script=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
 for(const part of ["icon('research')","icon('shield')","icon('people')",'class="container home-explore"','href="/directory?category=','href="/countries"',"tapClaimCallout(button)"])
  assert.ok(script.includes(part),part+' must remain in the homepage');
 // Source carousels and the full country grid now live on their own pages.
 assert.equal(script.includes("homeCategories.map(c=>sourceCollection(c,visible))"),false);
 assert.equal(script.includes('class="country-band"'),false);
 assert.ok(script.includes('sourceOwnerTitle')&&script.includes('sourceVerifyListing'));
});
test('mobile verify action is not hidden under inherited narrow-screen header styles',()=>{
 const css=readFileSync(new URL('../public/home.css',import.meta.url),'utf8');
 assert.match(css,/\.header-actions \.source-register-button\{display:inline-flex!important;/);
});

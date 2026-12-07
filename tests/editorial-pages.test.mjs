import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../dist/worker.mjs';
import {BLOG_POSTS,EDITORIAL_PATHS,blogIndex,blogPostPage,volunteerPage} from '../public/editorial.js';
const get=path=>worker.fetch(new Request('https://www.id-ebp.org'+path));

test('blog and volunteer pages are public, indexable and in the sitemap',async()=>{
 const sitemap=await (await get('/sitemap.xml')).text();
 for(const path of EDITORIAL_PATHS){
  const response=await get(path),html=await response.text();
  assert.equal(response.status,200,path);assert.match(response.headers.get('x-robots-tag'),/^index/,path);
  assert.match(sitemap,new RegExp(`<loc>https://www.id-ebp.org${path}</loc>`),path);
  assert.match(html,/href="\/volunteer"/,path);
 }
 assert.equal((await get('/blog/no-such-post')).status,404);
});

test('blog posts are dated, attributed and kept separate from listings',()=>{
 const slugs=new Set();
 for(const post of BLOG_POSTS){
  assert.match(post.slug,/^[a-z0-9-]+$/);assert.ok(!slugs.has(post.slug));slugs.add(post.slug);
  assert.match(post.date,/^\d{4}-\d{2}-\d{2}$/);
  const html=blogPostPage('/blog/'+post.slug);
  assert.match(html,/Nathan Tracey, editor/);assert.match(html,/posts are not listings/);assert.match(html,new RegExp(`datetime="${post.date}"`));
  assert.match(blogIndex(),new RegExp(post.slug));
 }
});

test('volunteer page offers both roles and keeps outreach within the contact policy',()=>{
 const html=volunteerPage();
 assert.match(html,/id="regional"/);assert.match(html,/id="technical"/);
 assert.match(html,/Do not send bulk or unsolicited emails/);
 assert.match(html,/do not get access to the live database/);
 assert.match(html,/report it privately/);
 assert.doesNotMatch(html,/contact@id-ebp\.org/);
});

// Editor's blog and volunteer pages. Blog posts are the editor's own view and
// are kept apart from directory listings. To add a post, put a new entry at
// the top of BLOG_POSTS; the slug becomes /blog/<slug>.
import {TAP} from './tap.js';

const E=TAP.email;
const mail=`<a href="mailto:${E}">${E}</a>`;
const apply=(subject,label)=>`<a class="button" href="mailto:${E}?subject=${encodeURIComponent(subject)}">${label}</a>`;
const page=(inner,cls='')=>`<article class="container legal-page ${cls}">${inner}</article>`;
const REPO='https://github.com/idorunning/ID-EBP';

export const BLOG_AUTHOR='Nathan Tracey, editor';
export const BLOG_POSTS=[
 {
  slug:'building-id-ebp-in-the-open',
  title:'Know your patch: why ID-EBP needs regional volunteers',
  date:'2026-12-07',displayDate:'7 December 2026',tags:['Build notes','Volunteering'],
  summary:'Nathan argues that some of the most useful policing research is done by people who would never call themselves researchers, and that a directory can only find it with help from people who know their own patch. He asks for passionate regional volunteers and technical volunteers, and sets out what ID-EBP still needs to build.',
  body:`
<p><strong>Some of the most useful work in evidence-based policing is done by people who would never call themselves researchers.</strong></p>
<p>It is the response sergeant who tries a new briefing format for three months and writes up what happened. The analyst who maps repeat calls and finds that a handful of addresses drive most of the demand. The student who spends a summer asking PCSOs what actually works on their ward. The practitioner who blogs about it on a Sunday evening because they think someone else might find it useful.</p>
<p>That work matters. Most of it is almost impossible to find.</p>
<h2>Why I started ID-EBP</h2>
<p>I am a serving police officer. I read research on my rest days because I want to know whether the things we do actually work, and I keep asking the question every copper asks at some point: <em>“Why do we do it like that?”</em></p>
<p>Too often the answer already exists. It is sitting in a dissertation, on a blog, in a society newsletter on the other side of the world, or in a language I cannot read. Nobody has joined the dots.</p>
<p>ID-EBP is my attempt to join them: one free place to find evidence-based policing research from every country. It now lists sources from more than 60 countries. I run it in my own time and pay for it myself. I am not complaining. I would do it anyway.</p>
<p>But one person cannot know every patch.</p>
<h2>Every patch needs someone who knows it</h2>
<p>Any good beat officer will tell you that local knowledge beats a database. They know where the community meetings happen, who runs the residents’ group and who to ring when something changes. A search engine does not know any of that.</p>
<p>People do.</p>
<p>The same is true of research. In every country there is someone who knows the local society, the university doing interesting work, the force that quietly tried something new, and the blogger everyone in the area reads. That person is worth more to this directory than any amount of automated searching.</p>
<blockquote><p><strong>Know your patch. Share your patch.</strong></p></blockquote>
<h2>Passion, not credentials</h2>
<p>I am not looking for professors. You do not need a PhD, a published paper or a job title with “research” in it.</p>
<p>You need to care about policing that works, and be willing to tell people about it.</p>
<p>You might be a constable, a PCSO, a member of police staff, a student, a librarian, a writer or a member of an evidence-based policing society. If you get a little excited when you find a good study, and you cannot help telling colleagues about it, you are exactly who I am looking for.</p>
<p>As a regional volunteer you would:</p>
<ul>
<li><strong>be ID-EBP’s point of contact for your region or country</strong>, the person people there can come to with questions and ideas;</li>
<li><strong>keep an eye out</strong> for research, blogs and projects from your patch, especially work in your own language, and suggest them for the directory;</li>
<li><strong>encourage the people behind that work</strong> to list it and claim their listing;</li>
<li><strong>mention ID-EBP wherever you can</strong>: seminars, training days, society meetings, lectures and your own posts.</li>
</ul>
<p>An hour a month makes a real difference. More if you catch the bug.</p>
<p>One rule matters. Introductions are personal and posts are public: no cold emails and no contact lists. People should hear about ID-EBP from someone they trust, not from a mailing list. That is how it should work anyway.</p>
<h2>Technical volunteers</h2>
<p>I would also love help with the website itself: web developers, database specialists, security testers, accessibility and design specialists, search people, research librarians and anyone with data protection experience.</p>
<p>The code is <a href="${REPO}" target="_blank" rel="noopener noreferrer">public on GitHub</a>. Changes come in as pull requests and are reviewed before they go live, and volunteers do not get access to the live database or anyone’s account by default. Advice is just as welcome as code. If you look at the database design and wince, I want to hear why.</p>
<h2>What still needs building</h2>
<p>The basics are in place: who <a href="/ownership">owns and runs the site</a>, a <a href="/privacy">privacy notice</a>, <a href="/terms">terms of use</a> and a <a href="/listing-policy">listing and contact policy</a>. Next on my list is a page explaining exactly how AI is used, a clear statement of what gets listed and why, a “report a problem” link on every record, an accessibility statement, a page for website owners about the tools that check links, open data with a proper licence, and a security contact.</p>
<p>None of it is glamorous. It is the plumbing. But it is the difference between a hobby site and something a university or a force can point people to with confidence.</p>
<h2>A word on money</h2>
<p>ID-EBP is not a charity. I pay the running costs myself. <a href="/support">Contributions</a> are welcome, and so are donated computing or AI credits, which are often more useful than cash. Neither buys any influence over listings or results. That will not change.</p>
<h2>Get in touch</h2>
<p>The <a href="/volunteer">volunteer page</a> explains both roles and how to get involved. Or just email ${mail} and tell me which patch you know.</p>
<p>I know mine. I need your help with yours.</p>`
 }
];

const tags=t=>t.map(x=>`<span class="tag">${x}</span>`).join(' ');
const blogNav=current=>`<nav class="legal-nav" aria-label="Editor’s blog"><p class="legal-nav-title">Editor’s blog</p><a href="/blog"${current==='/blog'?' aria-current="page"':''}>All posts</a>${BLOG_POSTS.map(p=>`<a href="/blog/${p.slug}"${current==='/blog/'+p.slug?' aria-current="page"':''}>${p.title}</a>`).join('')}<a href="/volunteer"${current==='/volunteer'?' aria-current="page"':''}>Volunteer with ID-EBP</a><a href="/support">Support ID-EBP</a></nav>`;
const blogNote='<p class="small">The editor’s blog is the personal view of the editor. It is separate from the directory: posts are not listings and do not assess any source or study.</p>';

export const blogPostFor=path=>path.startsWith('/blog/')?BLOG_POSTS.find(p=>p.slug===path.slice(6))||null:null;

export function blogIndex(){
 const rows=BLOG_POSTS.map(p=>`<li><a href="/blog/${p.slug}"><strong>${p.title}</strong><span>${p.summary}</span><small>${p.displayDate} · ${p.tags.join(', ')}</small></a></li>`).join('');
 return page(`<header class="legal-head"><p class="eyebrow">${TAP.name}</p><h1>Editor’s blog</h1><p class="legal-summary">Notes from the editor on how ID-EBP is being built, why decisions were made and where help is needed.</p><p class="legal-meta">By ${BLOG_AUTHOR}</p></header><div class="legal-layout"><aside>${blogNav('/blog')}</aside><div class="legal-body"><ul class="legal-list">${rows}</ul>${blogNote}</div></div>`,'blog-page');
}

export function blogPostPage(path){
 const p=blogPostFor(path);if(!p)return '';
 return page(`<header class="legal-head"><p class="eyebrow"><a href="/blog">Editor’s blog</a></p><h1>${p.title}</h1><p class="legal-summary">${p.summary}</p><p class="legal-meta"><time datetime="${p.date}">${p.displayDate}</time> · By ${BLOG_AUTHOR}</p><p>${tags(p.tags)}</p></header><div class="legal-layout"><aside>${blogNav(path)}</aside><div class="legal-body">${p.body}<hr>${blogNote}</div></div>`,'blog-page');
}

export function volunteerPage(){
 const why=[
  ['One editor, every country','ID-EBP aims to list evidence-based policing research from every country in the world. It is run by one person in his spare time, so local knowledge makes the biggest difference.'],
  ['Grassroots work is easy to miss','Practitioner blogs, small research groups, student dissertations, society newsletters and research in languages other than English rarely appear in large databases.'],
  ['The website is open','The code is public. People with technical skills can review it, improve it and help keep the directory reliable and secure.']
 ];
 const regionalDo=[
  ['Be the local point of contact','for ID-EBP: the person practitioners, students and writers in your country can come to with questions, ideas and suggestions.'],
  ['Spot missing research','in your country or region, such as practitioner blogs, local research groups, dissertations and research in your language, and <a href="/source-workspace">suggest it</a> for the directory.'],
  ['Reach out to people you know','who blog, write, study or run projects and societies, and encourage them to sign up, list their work and claim their listing.'],
  ['Promote ID-EBP wherever you can','at seminars, conferences, training days, lectures and society meetings, and in your own public posts and community groups.'],
  ['Check and translate','listings for your region: names, languages, descriptions and links that no longer work.']
 ];
 const regionalRules=[
  'Introduce ID-EBP personally to people you know, or share it in public. Do not send bulk or unsolicited emails, and do not build or keep contact lists for ID-EBP.',
  'Never pass on anyone’s private contact details. If someone wants to be listed, point them to the website so they can sign up themselves.',
  'Say that you are a volunteer, that ID-EBP is independent and that it is not linked to any police force or government body. Do not speak for ID-EBP on anything else or promise that a source will be listed or ranked.',
  'Do not accept payment, gifts or favours connected with the directory.',
  'If you run or work for a listed source, say so. You can still volunteer, but someone else will review your own listing.'
 ];
 const techAreas=[
  ['Web development','JavaScript, Cloudflare Workers, performance and search.'],
  ['Databases','PostgreSQL and Supabase: design, access controls, backups and data quality.'],
  ['Security','Reviewing code and configuration, and testing within agreed limits.'],
  ['Accessibility and design','Testing with assistive technology and improving usability on phones.'],
  ['Research data','Scholarly metadata, DOIs, duplicate records, classification and research librarianship.'],
  ['Data protection and law','Reviewing the privacy notice, terms and how personal information is handled.']
 ];
 const techRules=[
  `The code is public on <a href="${REPO}" target="_blank" rel="noopener noreferrer">GitHub</a>. Changes are made as pull requests and reviewed by the editor before they go live.`,
  'Volunteers do not get access to the live database, member accounts, passwords or keys by default. If a task genuinely needs access, it is agreed in writing beforehand, limited to that task and removed when the task ends.',
  'Advice counts as much as code. A written review of the database design, security or accessibility is a real contribution.',
  `If you find a security weakness, report it privately to ${mail}, not in a public issue, and give us a reasonable time to fix it before discussing it.`
 ];
 const li=items=>`<ul class="tap-principles">${items.map(x=>Array.isArray(x)?`<li><strong>${x[0]}</strong> ${x[1]}</li>`:`<li>${x}</li>`).join('')}</ul>`;
 return page(`<header class="legal-head"><p class="eyebrow">${TAP.name}</p><h1>Volunteer with ID-EBP</h1><p class="legal-summary">Help build the largest free directory of evidence-based policing research. You do not need to be an expert or an academic. We are looking for people who care about policing that works: regional volunteers who will champion ID-EBP in their own country, and technical volunteers who can advise on, build or review the website.</p></header>
<div class="support-grid"><div class="support-copy">
<h2>Why volunteers matter</h2><div class="support-why">${why.map(([h,p])=>`<div><h3>${h}</h3><p>${p}</p></div>`).join('')}</div>
<h2 id="regional">Regional volunteers</h2>
<p><strong>Passion matters more than credentials.</strong> You do not need a PhD, a publication or a research job. You might be a constable, a PCSO, a member of police staff, a student, a librarian, a writer or a member of an evidence-based policing society. What matters is that you care about evidence in policing, you enjoy telling people about good work, and you are willing to reach out.</p><p>Regional volunteers are ID-EBP’s point of contact in their own region or country. With your agreement, we will name you on the website as the volunteer for your country and pass on enquiries from there. An hour a month is enough to make a difference.</p>
<h3>What you would do</h3>${li(regionalDo)}
<h3>The ground rules</h3><p>Introductions are personal and posts are public. People should hear about ID-EBP from someone they trust, not from a mailing list. These rules keep the directory within its <a href="/listing-policy">listing and contact policy</a> and within data protection and email law.</p>${li(regionalRules)}
<h2 id="technical">Technical volunteers</h2>
<p>Technical volunteers help keep the website and its database reliable, secure, accessible and easy to search. You can advise, review or build, as much or as little as suits you.</p>
<h3>Where help is most useful</h3>${li(techAreas)}
<h3>How it works</h3>${li(techRules)}
<h2>What volunteers can expect</h2>
<ul class="support-other"><li>A named contact: the editor, who will reply within ten working days.</li><li>Credit by name on the website, and recognition as the volunteer for your country, if you would like it.</li><li>A letter confirming your contribution, on request, after three months of volunteering.</li><li>Early sight of changes affecting your region or area of expertise.</li></ul>
<p class="small">Volunteering is unpaid and you can stop at any time. Volunteers must be 18 or over. ID-EBP is a project of ${TAP.name}, which is not a registered charity. How we handle volunteers’ information is explained in the <a href="/privacy#information-we-collect">privacy notice</a>.</p>
</div>
<aside class="support-card"><img class="tap-mark" src="/assets/brand/tap-mark.webp" width="56" height="56" alt=""><h2>Get in touch</h2><p>Email ${mail} and tell us:</p><ul class="support-other"><li>your name and where you are based;</li><li>the role that interests you, and your country or area of expertise;</li><li>the languages you work in;</li><li>a line about your background;</li><li>how much time you could give;</li><li>any listed source you run or work for.</li></ul><p>${apply('Volunteer: regional','Regional volunteer')}</p><p>${apply('Volunteer: technical','Technical volunteer')}</p><p class="small">These buttons open your email app with the subject filled in.</p><hr><p class="small">Read the <a href="/blog/building-id-ebp-in-the-open">editor’s post</a> on why volunteers are needed, or <a href="/support">support ID-EBP</a> in other ways.</p></aside></div>`,'support-page volunteer-page');
}

export const EDITORIAL_PATHS=new Set(['/blog','/volunteer',...BLOG_POSTS.map(p=>'/blog/'+p.slug)]);

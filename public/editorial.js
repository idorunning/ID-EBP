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
  title:'Building ID-EBP in the open: what comes next, and how you can help',
  date:'2026-12-07',displayDate:'7 December 2026',tags:['Build notes','Volunteering'],
  summary:'Nathan sets out the pages and policies ID-EBP still needs to become a fully professional open directory, explains why grassroots research is the hardest part to find, and asks for regional and technical volunteers.',
  body:`
<p><strong>A directory is only as useful as people’s trust in it.</strong> Search can be fast and the design can be clean, but if a researcher cannot see who runs the site, how records get in, or what happens to their details, they will not list their work. Fair enough. I wouldn’t either.</p>
<p>ID-EBP started with a simple idea: one free place to find evidence-based policing research from every country. It now lists sources from more than 60 countries. This blog is where I will explain how the site is built and why decisions were made. It is my view as editor. It is kept separate from the directory, so nothing here is a listing or an assessment of anyone’s research.</p>
<h2>The basics are in place</h2>
<p>The site already says <a href="/ownership">who owns and runs it</a>. It has a <a href="/privacy">privacy notice</a>, <a href="/terms">terms of use</a>, a <a href="/cookies">cookies notice</a> and a <a href="/listing-policy">listing and contact policy</a>. Organisations can claim, correct or remove their listing, and every policy change is recorded on the <a href="/legal">legal and policies</a> page.</p>
<p>That is the minimum. It is not the finish line.</p>
<h2>Being honest about the gaps</h2>
<p>These are the next pages on my list:</p>
<ul>
<li><strong>How we use AI.</strong> Research summaries are written with AI and labelled as such, and some checks are automated. I want one page that says exactly what the AI does, what a person checks, and how to tell me when it gets something wrong.</li>
<li><strong>Method and inclusion criteria.</strong> What counts as evidence-based policing for this directory, where records come from, how duplicates are handled and what the verified badge does and does not mean.</li>
<li><strong>A “report a problem” link on every record</strong>, so a correction takes seconds rather than an email.</li>
<li><strong>An accessibility statement</strong>, including where the site still falls short.</li>
<li><strong>A page for website owners</strong> explaining the tool that checks links and finds new research, and how to opt out.</li>
<li><strong>Open data.</strong> A clear licence for the directory’s own data, a “cite ID-EBP” line, a plain-English guide to every field and a coverage map that shows where the gaps are.</li>
<li><strong>A security contact</strong>, so anyone who finds a weakness knows how to report it privately.</li>
</ul>
<p>None of this is glamorous. It is the plumbing. But it is the difference between a hobby site and something a university or a force can point people to with confidence.</p>
<h2>Grassroots research is the hard part</h2>
<p>Large universities are easy to find. The work I worry about missing is smaller: the analyst who writes up a problem-solving project on a blog, the constable finishing a master’s dissertation, the regional society newsletter, the study published in Spanish, Ukrainian or Portuguese that never surfaces in an English search.</p>
<p>Software will not find all of that.</p>
<p>People will.</p>
<h2>Regional volunteers</h2>
<p>I am looking for regional volunteers: people who know the policing research community where they live and work. The role is to spot research the directory is missing, encourage the people behind it to list and claim their work, share ID-EBP in local networks and at events, and help check and translate listings for their region.</p>
<p>It is deliberately light-touch. An hour a month helps. Volunteers do not send bulk emails or build contact lists. They make personal introductions to people they know and share the site in public. That keeps the directory within its own <a href="/listing-policy">contact rules</a> and within the law.</p>
<h2>Technical volunteers</h2>
<p>I would also welcome people who can advise on, build or review the website itself: web developers, database specialists, security testers, accessibility and design specialists, search and information-retrieval people, research librarians and anyone with data protection experience.</p>
<p>The code is <a href="${REPO}" target="_blank" rel="noopener noreferrer">public on GitHub</a>. Changes come in as pull requests and are reviewed before they go live. Volunteers do not get access to the live database or to anyone’s account by default. Advice is just as welcome as code. If you look at the database design and wince, I want to hear why.</p>
<h2>A word on money</h2>
<p>ID-EBP is not a charity. I pay the running costs myself. <a href="/support">Contributions</a> are welcome, and so are donated computing or AI credits, which are often more useful than cash. Neither gives anyone influence over listings or results. That will not change.</p>
<h2>Get involved</h2>
<p>The <a href="/volunteer">volunteer page</a> sets out both roles, the ground rules and how to get in touch. If you would rather just send a thought or a correction, email ${mail}.</p>
<p>Trust is built in the boring pages. I would rather build them in the open, with help.</p>`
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
  ['Spot missing research','in your country or region, such as practitioner blogs, local research groups, dissertations and research in your language, and <a href="/source-workspace">suggest it</a> for the directory.'],
  ['Encourage people you know','who run blogs, research projects or societies to sign up, list their work and claim their listing.'],
  ['Share ID-EBP','at seminars, conferences, training days, society meetings and in public posts and community groups.'],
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
 return page(`<header class="legal-head"><p class="eyebrow">${TAP.name}</p><h1>Volunteer with ID-EBP</h1><p class="legal-summary">Help build the largest free directory of evidence-based policing research. We are looking for regional volunteers who can connect the directory with grassroots researchers and writers, and technical volunteers who can advise on, build or review the website.</p></header>
<div class="support-grid"><div class="support-copy">
<h2>Why volunteers matter</h2><div class="support-why">${why.map(([h,p])=>`<div><h3>${h}</h3><p>${p}</p></div>`).join('')}</div>
<h2 id="regional">Regional volunteers</h2>
<p>Regional volunteers are ID-EBP’s link with the policing research community in their own country or region. You might be a police officer or member of staff, a researcher, a student, a librarian or a member of an evidence-based policing society. An hour a month is enough to help.</p>
<h3>What you would do</h3>${li(regionalDo)}
<h3>The ground rules</h3><p>These keep the directory within its <a href="/listing-policy">listing and contact policy</a> and within data protection and email law.</p>${li(regionalRules)}
<h2 id="technical">Technical volunteers</h2>
<p>Technical volunteers help keep the website and its database reliable, secure, accessible and easy to search. You can advise, review or build, as much or as little as suits you.</p>
<h3>Where help is most useful</h3>${li(techAreas)}
<h3>How it works</h3>${li(techRules)}
<h2>What volunteers can expect</h2>
<ul class="support-other"><li>A named contact: the editor, who will reply within ten working days.</li><li>Credit by name on the website, if you would like it.</li><li>A letter confirming your contribution, on request, after three months of volunteering.</li><li>Early sight of changes affecting your region or area of expertise.</li></ul>
<p class="small">Volunteering is unpaid and you can stop at any time. Volunteers must be 18 or over. ID-EBP is a project of ${TAP.name}, which is not a registered charity. How we handle volunteers’ information is explained in the <a href="/privacy#information-we-collect">privacy notice</a>.</p>
</div>
<aside class="support-card"><img class="tap-mark" src="/assets/brand/tap-mark.webp" width="56" height="56" alt=""><h2>Get in touch</h2><p>Email ${mail} and tell us:</p><ul class="support-other"><li>your name and where you are based;</li><li>the role that interests you, and your country or area of expertise;</li><li>the languages you work in;</li><li>a line about your background;</li><li>how much time you could give;</li><li>any listed source you run or work for.</li></ul><p>${apply('Volunteer: regional','Regional volunteer')}</p><p>${apply('Volunteer: technical','Technical volunteer')}</p><p class="small">These buttons open your email app with the subject filled in.</p><hr><p class="small">Read the <a href="/blog/building-id-ebp-in-the-open">editor’s post</a> on why volunteers are needed, or <a href="/support">support ID-EBP</a> in other ways.</p></aside></div>`,'support-page volunteer-page');
}

export const EDITORIAL_PATHS=new Set(['/blog','/volunteer',...BLOG_POSTS.map(p=>'/blog/'+p.slug)]);

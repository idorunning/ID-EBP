-- Launch content for the explore sections (7 Dec 2026). Each row was checked against
-- the linked pages on 7 Dec 2026. Summaries are original. Re-running is harmless.

insert into public.research_practice(record_id,research_title,research_url,stage,organisation,country_code,summary,evidence_title,evidence_url,evidence_kind,evidence_date,added_by,reviewed_by) values
((select id from public.research_records where id='IDEBP-R11549'),'Hot Spots Policing Program (Programa de Alta Dedicación Operativa) (PADO) (Montevideo, Uruguay)',
 'https://crimesolutions.ojp.gov/ratedprograms/hot-spots-policing-program-programa-de-alta-dedicacion-operativa-pado-montevideo',
 'scaled','Ministerio del Interior, Uruguay','UY',
 'Uruguay''s interior ministry built its PADO hot spots patrol programme on crime-concentration analysis from 2016. The ministry''s final report on its citizen security programme says PADO was judged a success, ran in Montevideo and other cities, and was kept, with changes, after the change of government in 2020.',
 'Programa Integral de Seguridad Ciudadana (BID 3785/OC-UR): resumen de informe final',
 'https://www.gub.uy/ministerio-interior/sites/ministerio-interior/files/2024-03/Subsecretaria_Resumen%20Informe%20Final%203785.1_08Feb.pdf',
 'government document','2024-01-01','editor','Claude (automated evidence review)'),
((select id from public.research_records where id='IDEBP-R5170'),'Checkpoint deferred prosecution scheme, Durham Constabulary, UK',
 'https://popcenter.asu.edu/sites/g/files/litvpz3631/files/19-11_durham_uk_checkpoint_deferred_prosecution.pdf',
 'adopted','Durham Constabulary','GB',
 'Durham Constabulary tested Checkpoint, a deferred prosecution scheme for adults, in a randomised trial run with the University of Cambridge. A briefing for the police and crime commissioner records the scheme continuing beyond the trial and adding a domestic abuse strand in 2017.',
 'Briefing to the Police and Crime Commissioner: out of court disposals and the Checkpoint deferred prosecution scheme',
 'https://global-uploads.webflow.com/5fe0e0d2fc403755e78cbb65/60c903e296921f836657fc17_Out%20of%20Court%20Disposals.pdf',
 'agency document',null,'editor','Claude (automated evidence review)'),
((select id from public.research_records where id='IDEBP-R1544'),'Reducing the Harm of Intimate Partner Violence: Randomized Controlled Trial of the Hampshire Constabulary CARA Experiment',
 'https://doi.org/10.1007/s41887-017-0007-x',
 'scaled','Hampshire Constabulary and Hampton Trust','GB',
 'Hampshire''s randomised trial of conditional cautions with awareness workshops for first domestic abuse offences (Project CARA) led to wider use. An NIHR-funded national evaluation lists CARA running in Hampshire, Avon and Somerset, Dorset, the West Midlands, Leicestershire, West Yorkshire, Cambridgeshire and Norfolk.',
 'A national evaluation of Project CARA awareness raising workshops (NIHR ARC Wessex)',
 'https://www.arc-wx.nihr.ac.uk/research-areas-list/a-national-evaluation-of-project-cautioning-and-relationship-abuse-(%E2%80%98cara%E2%80%99)-awareness-raising-workshops-for-first-time-offenders-of-domestic-violence-and-abuse',
 'evaluation',null,'editor','Claude (automated evidence review)'),
((select id from public.research_records where id='IDEBP-R10434'),'Procedural justice, routine encounters and citizen perceptions of police: main findings from the Queensland Community Engagement Trial (QCET)',
 'https://doi.org/10.1007/s11292-012-9160-1',
 'adopted','Queensland Police Service','AU',
 'The Queensland Community Engagement Trial tested a short procedural justice script at roadside breath tests. The University of Queensland reports that Queensland police went on to build the script into officer training beyond traffic stops.',
 'The power of perception (University of Queensland research news)',
 'https://research.uq.edu.au/article/2019/03/power-of-perception',
 'professional publication','2019-03-01','editor','Claude (automated evidence review)'),
((select id from public.research_records where id='IDEBP-R13774'),'How much time should the police spend at crime hot spots?: Answers from a police agency directed randomized field trial in Sacramento, California',
 'https://doi.org/10.1080/07418825.2012.710645',
 'field-tested','Sacramento Police Department','US',
 'Sacramento Police Department designed and ran its own 90-day randomised trial of short, unpredictable patrol visits to hot spots, with advice from George Mason University and no outside funding. It is an early example of a police agency testing research in its own operations.',
 'Research in Brief: Hot-Spot Randomized Control Works for Sacramento (Police Chief magazine)',
 'https://www.policechiefmagazine.org/?p=19586',
 'professional publication',null,'editor','Claude (automated evidence review)')
on conflict (research_url,evidence_url) do nothing;

insert into public.events(name,organiser,source_slug,starts_on,ends_on,city,country_code,online,kind,url,evidence_url,added_by) values
('EPIC International Policing Conference 2027 (ANZSEBP)','Australia & New Zealand Society of Evidence Based Policing','anzsebp','2027-04-20','2027-04-22','Melbourne','AU',false,'conference',
 'https://anzsebpconference.com.au/','https://policinginsight.com/events/2027-anzsebp-conference-epic-evidence-based-problem-orientated-intelligence-enabled-for-community-safety/','editor'),
('Mannheim PhD Symposium 2027','Mannheim Centre for Criminology, LSE',null,'2027-05-17','2027-05-18','London','GB',false,'symposium',
 'https://www.lse.ac.uk/social-policy/research/research-clusters/mannheim/events/mannheim-phd-symposium-2027','https://www.lse.ac.uk/social-policy/research/research-clusters/mannheim/events/mannheim-phd-symposium-2027','editor'),
('11th Annual ASEBP Conference','American Society of Evidence-Based Policing','asebp','2027-06-14','2027-06-16','Philadelphia','US',false,'conference',
 'https://americansebp.org/events/284300','https://americansebp.org/events/284300','editor'),
('Stockholm Criminology Symposium 2027','Swedish National Council for Crime Prevention (Brå)',null,'2027-06-14','2027-06-16','Stockholm','SE',false,'symposium',
 'https://www.criminologysymposium.com/','https://www.criminologysymposium.com/','editor'),
('EUROCRIM 2027: 27th Annual Conference of the European Society of Criminology','European Society of Criminology',null,'2027-09-15','2027-09-18','Skopje','MK',false,'conference',
 'https://esc-eurocrim.org/v2/upcoming-conferences','https://esc-eurocrim.org/v2/upcoming-conferences','editor')
on conflict (name,starts_on) do nothing;

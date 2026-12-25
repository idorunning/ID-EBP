-- Research search used to read every record and every stored vector on each search. That no longer fits in
-- the database's memory, so a search after a quiet spell took 6 to 12 seconds or failed. This version finds
-- candidates through the existing indexes, scores only those, and loads full records only for the page shown.
-- Matching rules, scoring and the returned fields are unchanged.

-- Load pgvector and pg_trgm in this session so their settings can be attached to the function below.
select '[1]'::extensions.vector;
select extensions.similarity('a','a');

-- Browsing without a query lists titles in order.
create index if not exists research_records_title_id_idx on public.research_records(title,id);
-- Small index of records still waiting for a vector, used to report how many are indexed.
create index if not exists research_search_documents_unembedded_idx on public.research_search_documents(record_id) where embedding is null;

-- Find records by keyword whatever its capitalisation.
create or replace function public.research_lower_tags(tags text[]) returns text[]
 language sql immutable parallel safe set search_path='' as $$ select coalesce(array_agg(lower(t)),'{}') from unnest(tags) t $$;
revoke all on function public.research_lower_tags(text[]) from public;
grant execute on function public.research_lower_tags(text[]) to anon,authenticated,service_role;
create index if not exists research_records_lower_tags_idx on public.research_records using gin(public.research_lower_tags(tags));

create or replace function public.search_research_v2(q text default '',selected_tags text[] default '{}',page_number integer default 1,source_filter text default '',search_plan jsonb default '{}',query_embedding extensions.vector default null,exact_match boolean default false)
 returns jsonb language plpgsql stable security invoker
 set search_path='' set statement_timeout='10s'
 set hnsw.ef_search='400'
 set pg_trgm.strict_word_similarity_threshold='0.649'
as $function$
 declare
 groups jsonb; tag_groups jsonb; filters jsonb; text_query tsquery; literal_query tsquery; intent_query tsquery;
 has_topics boolean; has_text boolean; browse boolean; fuzzy boolean; year_from integer; year_to integer;
 first_group text[]; topic_list text[]; plan_text text; phrase text;
 near_ids text[]:='{}'; near_similarity float8[]:='{}'; near record; misses integer:=0;
 record_filter text:=''; direct_rule text; word_score text; scoring text; similarity_rule text; ranked text; page_ids text[]; page_types text[];
 total bigint; direct bigint; catalogue bigint; page integer; result jsonb;
 begin
 if length(q)>300 or cardinality(selected_tags)>10 or length(search_plan::text)>20000 or length(source_filter)>120 then raise exception 'Search too long';end if;
 filters:=coalesce(search_plan->'filters','{}');
 if jsonb_typeof(filters)<>'object' then raise exception 'Invalid search filters';end if;
 if filters->>'yearFrom' is not null then
 if filters->>'yearFrom' !~ '^[0-9]{4}$' then raise exception 'Invalid start year';end if;
 year_from:=(filters->>'yearFrom')::integer;
 if year_from not between 1000 and 2100 then raise exception 'Invalid start year';end if;
 end if;
 if filters->>'yearTo' is not null then
 if filters->>'yearTo' !~ '^[0-9]{4}$' then raise exception 'Invalid end year';end if;
 year_to:=(filters->>'yearTo')::integer;
 if year_to not between 1000 and 2100 then raise exception 'Invalid end year';end if;
 end if;
 if filters->>'studyType' is not null and filters->>'studyType' not in ('randomised-trial','comparison-study','evaluation','systematic-review','evidence-review') then raise exception 'Invalid study type';end if;
 if year_from>year_to then raise exception 'Invalid year range';end if;
 groups:=coalesce(search_plan->'topicGroups','[]');tag_groups:=coalesce(search_plan->'tagGroups','[]');
 if jsonb_typeof(groups)<>'array' or jsonb_array_length(groups)>12 or jsonb_typeof(tag_groups)<>'array' or jsonb_array_length(tag_groups)>10 then raise exception 'Invalid topic groups';end if;
 has_topics:=jsonb_array_length(groups)>0 and not exact_match;
 plan_text:=search_plan->>'text';
 text_query:=websearch_to_tsquery('english',case when exact_match then q else coalesce(plan_text,q) end);
 literal_query:=websearch_to_tsquery('simple',q);
 intent_query:=websearch_to_tsquery('english',coalesce(search_plan->>'intentText',''));
 has_text:=numnode(text_query)>0;
 browse:=length(trim(q))=0;
 phrase:=public.research_normalise(q);
 if has_topics then
 first_group:=array(select jsonb_array_elements_text(groups->0));
 topic_list:=array(select jsonb_array_elements_text(g) from jsonb_array_elements(groups) g);
 end if;
 select count(*) into catalogue from public.research_records;

 -- The SQL below is assembled only from the fixed fragments in this function. Every value a visitor supplies
 -- is passed as a parameter. In all of it r is a record and d its search document. Parameters:
 -- $1 source, $2 study type, $3 year from, $4 year to, $5 tags, $6 tag topic groups, $7 page size, $8 text query,
 -- $9 literal query, $10 intent query, $11 first topic group, $12 all topic groups, $13 topic list, $14 phrase,
 -- $15 nearby ids, $16 nearby similarities, $17 plan text, $18 query vector, $19 page.
 if source_filter<>'' then record_filter:=record_filter||' and r.source_slug=$1';end if;
 if filters->>'studyType' is not null then record_filter:=record_filter||' and r.study_type=$2';end if;
 if year_from is not null then record_filter:=record_filter||' and public.research_publication_year(r.publication)>=$3';end if;
 if year_to is not null then record_filter:=record_filter||' and public.research_publication_year(r.publication)<=$4';end if;
 -- A chosen keyword matches the record's own keywords or, unless the search is exact, its search topics.
 for n in 1..coalesce(cardinality(selected_tags),0) loop
 record_filter:=record_filter||format(' and r.id in (select k.id from public.research_records k where public.research_lower_tags(k.tags) @> array[lower($5[%s])]'
 ||case when exact_match then '' else ' union all select k.record_id from public.research_search_documents k where k.topic_ids && coalesce(array(select jsonb_array_elements_text($6->%s)),''{}'')' end||')',n,n-1);
 end loop;

 if browse then
 -- No query: titles in order, read straight from an index when nothing is filtered.
 if record_filter='' then total:=catalogue;
 else
 execute 'select count(*) from public.research_records r where true'||record_filter
 into total using source_filter,filters->>'studyType',year_from,year_to,selected_tags,tag_groups;
 end if;
 direct:=total;
 page:=greatest(1,least(coalesce(page_number,1),greatest(1,ceil(total/20.0)::integer)));
 execute 'select array_agg(id order by title,id) from (select r.id,r.title from public.research_records r where true'||record_filter||' order by r.title,r.id limit 20 offset ($7-1)*20) p'
 into page_ids using source_filter,filters->>'studyType',year_from,year_to,selected_tags,tag_groups,page;
 page_types:=array_fill(case when has_topics then 'topic' else 'words' end,array[coalesce(cardinality(page_ids),0)]);
 else
 -- Records close in meaning, nearest first from the vector index, stopping once results are clearly past the cut-off.
 if query_embedding is not null and not exact_match then
 for near in select d.record_id as id,1-(d.embedding operator(extensions.<=>) query_embedding) as similarity
 from public.research_search_documents d where d.embedding is not null
 order by d.embedding operator(extensions.<=>) query_embedding limit 5000 loop
 if near.similarity>=0.72 then near_ids:=near_ids||near.id;near_similarity:=near_similarity||near.similarity;misses:=0;
 else misses:=misses+1;exit when misses>=40;end if;
 end loop;
 -- The index stopped before the cut-off, so a filter applied afterwards could lose records. Measure the filtered ones directly.
 if misses<40 and record_filter<>'' then
 execute 'select coalesce(array_agg(id),''{}''),coalesce(array_agg(similarity),''{}'') from (select d.record_id as id,1-(d.embedding operator(extensions.<=>) $7) as similarity
 from public.research_search_documents d join public.research_records r on r.id=d.record_id where d.embedding is not null'||record_filter||' offset 0) x where similarity>=0.72'
 into near_ids,near_similarity using source_filter,filters->>'studyType',year_from,year_to,selected_tags,tag_groups,query_embedding;
 end if;
 end if;
 fuzzy:=not exact_match and not has_topics and length(coalesce(plan_text,''))>=6 and cardinality(regexp_split_to_array(plan_text,' '))<=3;

 -- What counts as a direct match.
 direct_rule:=case when exact_match then 'd.literal @@ $9'
 when has_topics then 'd.topic_ids && $11 and not exists(select 1 from jsonb_array_elements($12) g where not d.topic_ids && array(select jsonb_array_elements_text(g)))'
 ||case when has_text then ' and d.lexical @@ $8' else '' end
 when has_text then 'd.lexical @@ $8' else 'false' end;
 -- The score before similarity is added. Title words carry weight A in the search document.
 word_score:=case when has_text then '3+ts_rank_cd(d.lexical,$8)' else '0' end;
 scoring:=case when has_topics then '(case when not exists(select 1 from jsonb_array_elements($12) g where not d.topic_ids && array(select jsonb_array_elements_text(g))) then 4 else 0 end)+' else '0+' end
 ||case when numnode(intent_query)>0 then '(case when d.lexical @@ $10 then 2+least(8,ts_rank_cd(d.lexical,$10)*5) else 0 end)+(case when ts_filter(d.lexical,''{a}'') @@ $10 then 4 else 0 end)+' else '0+0+' end
 ||case when has_topics then '(case when exists(select 1 from public.research_search_topics t where t.id=any($13) and d.title_text ~ t.pattern) then 3 else 0 end)'
 when phrase<>'' then '(case when position('' ''||$14||'' '' in '' ''||d.title_text||'' '')>0 then 1 else 0 end)' else '0' end;

 similarity_rule:='coalesce(p.similarity,'||case when query_embedding is null then '' else '(select 1-(e.embedding operator(extensions.<=>) $18) from public.research_search_documents e where e.record_id=p.id),' end||'0)';
 ranked:='with matched as materialized (select d.record_id as id,0 as tier,n.similarity,(('||word_score||')+'||scoring||')::float8 as base
 from public.research_search_documents d left join unnest($15,$16) n(id,similarity) on n.id=d.record_id'||case when record_filter<>'' then ' join public.research_records r on r.id=d.record_id' else '' end
 ||' where '||direct_rule||record_filter||')';
 if cardinality(near_ids)>0 or fuzzy then
 ranked:=ranked||',related as materialized (select d.record_id as id,1 as tier,n.similarity,((case when '||case when has_text then 'd.lexical @@ $8' else 'false' end||' then '||word_score||' else 0 end)+'||scoring||')::float8 as base
 from (select id,max(similarity) as similarity from ('
 ||'select u.id,u.similarity from unnest($15,$16) u(id,similarity)'
 -- Similar wording rescues misspellings, so it is skipped once there are 1,000 direct matches.
 -- The index uses a looser cut-off to find similar wording; the exact rule is applied straight after.
 ||case when fuzzy then ' union all select d.record_id,null::float8 from public.research_search_documents d'||case when record_filter<>'' then ' join public.research_records r on r.id=d.record_id' else '' end
 ||' where (select count(*) from matched)<1000 and $17 operator(extensions.<<%) d.title_text and extensions.strict_word_similarity($17,d.title_text)>=0.65'||record_filter else '' end
 ||') c group by id) n join public.research_search_documents d on d.record_id=n.id'||case when record_filter<>'' then ' join public.research_records r on r.id=d.record_id' else '' end
 ||' where not exists(select 1 from matched m where m.id=n.id)'||record_filter
 ||' and ('||case when fuzzy then 'extensions.strict_word_similarity($17,d.title_text)>=0.65 or ' else '' end||'(true'
 ||case when coalesce((search_plan->>'strictTopics')::boolean,false) then ' and not exists(select 1 from jsonb_array_elements($12) g where not d.topic_ids && array(select jsonb_array_elements_text(g)))' else '' end
 ||case when coalesce((search_plan->>'domesticTopic')::boolean,false) then ' and not (d.topic_ids && array[''burglary'',''residential-burglary''] and not d.topic_ids && array[''domestic-abuse'',''intimate-partner-violence'',''family-violence'',''coercive-control'',''economic-abuse''])' else '' end
 ||case when coalesce((search_plan->>'burglaryTopic')::boolean,false) then ' and not (d.topic_ids && array[''robbery''] and not d.topic_ids && array[''burglary'',''residential-burglary''])' else '' end
 ||')))';
 end if;
 ranked:=ranked||',candidates as (select * from matched'||case when cardinality(near_ids)>0 or fuzzy then ' union all select * from related' else '' end||')
 ,counts as materialized (select count(*) as total,count(*) filter(where tier=0) as direct from candidates)
 ,chosen as materialized (select total,direct,greatest(1,least(coalesce($19,1),greatest(1,ceil(total/$7::numeric)::integer))) as page from counts)
 -- Exact similarity is slow to read, so first score a few more rows than the page needs. A record that cannot
 -- beat the last place among those, even with a perfect similarity of 1, is left out.
 ,probe as materialized (select p.tier,p.base+'||similarity_rule||' as score from (select * from candidates order by tier,base+coalesce(similarity,0) desc limit (select page*$7+100 from chosen)) p)
 ,last_place as materialized (select tier,score from probe order by tier,score desc offset (select least(page*$7,total)-1 from chosen where total>0) limit 1)
 ,contenders as (select p.id,p.tier,p.base,'||similarity_rule||' as similarity from candidates p,last_place l
 where p.tier<l.tier or (p.tier=l.tier and p.base+coalesce(p.similarity,'||case when query_embedding is null then '0' else '1' end||')>=l.score-0.000001))
 ,shown as (select s.id,s.tier,s.similarity,row_number() over(order by s.tier,s.base+s.similarity desc,r.title,r.id) as place
 from contenders s join public.research_records r on r.id=s.id order by place limit $7 offset (select (page-1)*$7 from chosen))
 select c.total,c.direct,c.page,(select array_agg(id order by place) from shown),
 (select array_agg(case when tier=1 then case when similarity>=0.72 then ''meaning'' else ''similar-wording'' end when '||has_topics::text||' then ''topic'' else ''words'' end order by place) from shown) from chosen c';
 execute ranked into total,direct,page,page_ids,page_types
 using source_filter,filters->>'studyType',year_from,year_to,selected_tags,tag_groups,20,text_query,literal_query,intent_query,
 first_group,groups,topic_list,phrase,near_ids,near_similarity,plan_text,query_embedding,page_number;
 end if;

 select jsonb_build_object('total',total,'directTotal',direct,'relatedTotal',total-direct,'catalogueTotal',catalogue,'page',page,
 'results',coalesce((select jsonb_agg(to_jsonb(shown)-'place' order by shown.place) from (
 select p.place,r.id,r.source,r.source_slug,r.title,r.title_en,r.title_en_source,r.title_translations,r.language,r.url,r.authors,r.publication,r.kind,r.study_type,r.summary,
 (select jsonb_strip_nulls(jsonb_build_object('fr',st.fr,'es',st.es)) from public.research_summary_translations st where st.record_id=r.id and st.source_md5=md5(r.summary)) as summary_translations,
 r.access,r.status,r.checked,r.tags,p.match_type,
 (select coalesce(jsonb_agg(t.label order by t.label),'[]') from public.research_search_topics t where t.id=any(d.topic_ids)) as search_topics
 from unnest(page_ids,page_types) with ordinality p(id,match_type,place) join public.research_records r on r.id=p.id join public.research_search_documents d on d.record_id=r.id) shown),'[]'),
 'semanticAvailable',query_embedding is not null,
 -- Every record has exactly one search document, so the indexed total is the catalogue less those still waiting.
 'indexedTotal',catalogue-(select count(*) from public.research_search_documents where embedding is null)) into result;
 return result;
 end;
$function$;

-- From pgvector 0.8 the vector index can keep reading until the similarity cut-off is reached. Older versions
-- stop at the 400 nearest records.
do $$ begin
 if (select string_to_array(extversion,'.')::integer[] from pg_extension where extname='vector')>=array[0,8] then
 alter function public.search_research_v2(text,text[],integer,text,jsonb,extensions.vector,boolean) set hnsw.iterative_scan='relaxed_order';
 alter function public.search_research_v2(text,text[],integer,text,jsonb,extensions.vector,boolean) set hnsw.max_scan_tuples='20000';
 end if;
end $$;

-- Keep the tables tidy as they grow, so counts can be answered from an index.
alter table public.research_records set (autovacuum_vacuum_scale_factor=0.02,autovacuum_vacuum_insert_scale_factor=0.02);
alter table public.research_search_documents set (autovacuum_vacuum_scale_factor=0.02,autovacuum_vacuum_insert_scale_factor=0.02);

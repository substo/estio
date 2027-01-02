-- Real SQL against an isolated PostgreSQL cluster. No credentials, network or providers.
create function pg_temp.pair(w text,actor text,code text,hash text,ready boolean default true) returns uuid language plpgsql as $$
declare r jsonb; h text:=encode(sha256(convert_to(code,'UTF8')),'hex'); d uuid;
begin
 r:=studio.studio_device_pair_start('substo','Test Mac','macOS',h,code);
 perform studio.studio_device_pairing_action(w,'substo',actor,'approve',code,gen_random_uuid());
 r:=studio.studio_device_pair_poll('substo',(r->>'pairingId')::uuid,h,hash);d:=(r->>'deviceId')::uuid;
 update studio.studio_devices set processing_enabled=true,seen_at=clock_timestamp(),
  report=jsonb_build_object('handlers',jsonb_build_array('studio.video_assemble'),'videoAssembly',jsonb_build_object('ready',ready)) where id=d;
 return d;
end $$;
create function pg_temp.fails(sql text,code text) returns boolean language plpgsql as $$
begin execute sql; return false; exception when others then if sqlstate<>code then raise notice 'got % % wanted %',sqlstate,sqlerrm,code; end if; return sqlstate=code; end $$;
do $$
declare preview uuid; dest uuid; claim jsonb; receipt jsonb; w text:='bf000000-0000-4000-8000-0000000000b1'; rec uuid:=gen_random_uuid(); d uuid;
 shot uuid:=gen_random_uuid(); other_take uuid:=gen_random_uuid(); ordinary uuid:=gen_random_uuid(); u studio.studio_uploads%rowtype; bucket text:='studio-test-bucket'; opts jsonb; job jsonb; r jsonb;
begin
 perform studio.studio_create_substo_location(w,'Voice fixture','vo-owner');
 d:=pg_temp.pair(w,'vo-owner','TVMAAAAA',repeat('a',64));
 insert into studio.studio_records(location_id,id,kind,title,payload) values(w,rec,'content','Voiced','{"script":"One."}');
 perform studio.studio_create_voice_upload(w,'substo','vo-owner',shot,rec,'Narration take.wav','audio/wav',96044,bucket);
 perform studio.studio_complete_upload(w,'substo','vo-owner',shot,96044);
 perform studio.studio_create_voice_upload(w,'substo','vo-owner',shot,rec,'Narration take.wav','audio/wav',96044,bucket);
 u:=studio.studio_complete_upload(w,'substo','vo-owner',shot,96044);
 if not u.voice_take or u.transcription_job_id is not null or exists(select 1 from studio.studio_jobs where payload->>'uploadId'=shot::text)
  then raise exception 'Voice take queued transcription'; end if;
 perform studio.studio_create_upload(w,'substo','vo-owner',ordinary,rec,'Narration take.wav','audio/wav',96044,bucket);
 u:=studio.studio_complete_upload(w,'substo','vo-owner',ordinary,96044);
 if u.voice_take or u.transcription_job_id is null then raise exception 'Ordinary upload lost transcription'; end if;
 if not pg_temp.fails(format($q$select studio.studio_create_voice_upload(%L,'substo','vo-owner',%L,%L,'Narration take.wav','audio/wav',96044,%L)$q$,w,ordinary,rec,bucket),'23505') then raise exception 'Reclassified completed upload'; end if;

 if not pg_temp.fails(format($q$select studio.studio_select_voice_take(%L,'substo','vo-owner',%L,1,1,repeat('a',64),%L,%L,'restore',null)$q$,w,rec,gen_random_uuid(),shot),'42501') then raise exception 'Unowned take'; end if;
 perform studio.studio_select_voice_take(w,'substo','vo-owner',rec,1,1,repeat('a',64),shot,shot,'restore',null);
 perform studio.studio_select_voice_take(w,'substo','vo-owner',rec,1,1,repeat('a',64),shot,shot,'restore',null);
 perform studio.studio_create_voice_upload(w,'substo','vo-owner',other_take,rec,'Narration take.wav','audio/wav',96044,bucket);
 perform studio.studio_complete_upload(w,'substo','vo-owner',other_take,96044);
 if not pg_temp.fails(format($q$select studio.studio_select_voice_take(%L,'substo','vo-owner',%L,1,1,repeat('a',64),%L,%L,'original',null)$q$,w,rec,other_take,other_take),'40001') then raise exception 'Lost concurrent selection'; end if;
 opts:=jsonb_build_object('voiceover',true,'recordings',jsonb_build_object('version',1,'ids',jsonb_build_array(shot),'keys',jsonb_build_array(repeat('a',64))));
 if not pg_temp.fails(format($q$select studio.studio_request_video_assembly(%L,'substo','vo-owner',%L,%L)$q$,w,rec,opts),'VA018') then raise exception 'Old device admitted'; end if;
 update studio.studio_devices set report=jsonb_set(report,'{videoAssembly}','{"ready":true,"recordings":1,"reuse":1}') where id=d;
 if not pg_temp.fails(format($q$select studio.studio_request_video_assembly(%L,'substo','vo-owner',%L,%L)$q$,w,rec,jsonb_set(opts,'{recordings,version}','2')),'VA016') then raise exception 'Stale selection'; end if;
 update studio.studio_devices set seen_at=clock_timestamp()-interval '2 minutes' where id=d;
 if not pg_temp.fails(format($q$select studio.studio_request_video_assembly(%L,'substo','vo-owner',%L,%L)$q$,w,rec,opts),'VA018') then raise exception 'Stale heartbeat accepted'; end if;
 update studio.studio_devices set seen_at=clock_timestamp() where id=d;
 if not pg_temp.fails(format($q$select studio.studio_request_take_preview(%L,'substo','vo-owner',%L,%L,'restore',%L)$q$,w,rec,shot,bucket),'VA018') then raise exception 'Old worker admitted'; end if;
 update studio.studio_devices set report=jsonb_set(report,'{videoAssembly,enhance}','1') where id=d;
 if not pg_temp.fails(format($q$select studio.studio_request_take_preview(%L,'substo','vo-owner',%L,%L,'restore',%L)$q$,w,rec,ordinary,bucket),'42501') then raise exception 'Ordinary upload admitted'; end if;
 if not pg_temp.fails(format($q$select studio.studio_request_take_preview(%L,'substo','vo-owner',%L,%L,'restore',%L)$q$,w,gen_random_uuid(),shot,bucket),'42501') then raise exception 'Wrong piece admitted'; end if;
 preview:=studio.studio_request_take_preview(w,'substo','vo-owner',rec,shot,'restore',bucket);
 if preview is distinct from studio.studio_request_take_preview(w,'substo','vo-owner',rec,shot,'restore',bucket) then raise exception 'Duplicate job'; end if;
 claim:=studio.studio_voice_preview_device_command(repeat('a',64),'substo','claim','{"workerId":"mac","limit":1,"leaseSeconds":120,"previewReady":true}');
 if jsonb_array_length(claim)<>0 then raise exception 'TTS worker claimed enhancement'; end if;
 claim:=studio.studio_voice_preview_device_command(repeat('a',64),'substo','claim','{"workerId":"mac","limit":1,"leaseSeconds":120,"enhanceReady":true}');
 if (claim#>>'{0,id}')::uuid is distinct from preview then raise exception 'Preview was not claimed'; end if;
 dest:=(claim#>>'{0,payload,outputId}')::uuid;
 receipt:=jsonb_build_object('workerId','mac','jobId',preview,'leaseToken',claim#>>'{0,lease_token}');
 if not pg_temp.fails(format($q$select studio.studio_voice_preview_device_command(%L,'substo','complete',%L)$q$,repeat('a',64),receipt||'{"result":{"preview":{"outputId":"wrong"}}}'),'22023') then raise exception 'Wrong receipt accepted'; end if;
 receipt:=receipt||jsonb_build_object('result',jsonb_build_object('preview',jsonb_build_object('outputId',dest)));
 if studio.studio_voice_preview_device_command(repeat('a',64),'substo','complete',receipt) is distinct from 'true'::jsonb then raise exception 'No receipt'; end if;
 u:=studio.studio_complete_upload(w,'substo','vo-owner',dest,96044);
 if not u.voice_take or u.transcription_job_id is not null then raise exception 'Transcribed preview'; end if;
 perform studio.studio_select_voice_take(w,'substo','vo-owner',rec,1,1,repeat('a',64),other_take,other_take,'restore',shot);
 if not pg_temp.fails(format($q$select studio.studio_request_video_assembly(%L,'substo','vo-owner',%L,%L)$q$,w,rec,opts),'VA016') then raise exception 'Superseded take accepted'; end if;
 opts:=jsonb_set(opts,'{recordings,ids,0}',to_jsonb(other_take));
 r:=studio.studio_request_video_assembly(w,'substo','vo-owner',rec,opts);
 select payload into strict job from studio.studio_jobs where id=(r->>'jobId')::uuid and device_id=d;
 if job->'media' is distinct from '[]'::jsonb or job#>>'{voice,engine}' is distinct from 'recorded'
  or job#>>'{voice,finishes,0}' is distinct from 'restore' or job#>>'{voice,uploadIds,0}' is distinct from other_take::text then raise exception 'Bad payload %',job; end if;
 if not pg_temp.fails(format($q$select studio.studio_request_video_assembly(%L,'substo','vo-owner',%L,'{}')$q$,w,rec),'VA017') then raise exception 'Wrong request reused'; end if;
 update studio.studio_jobs set status='failed',finished_at=clock_timestamp() where id=(r->>'jobId')::uuid;
 perform studio.studio_select_voice_take(w,'substo','vo-owner',rec,1,1,repeat('a',64),dest,shot,'original',other_take);
 update studio.studio_devices set report=report#-'{videoAssembly,reuse}' where id=d;
 opts:=jsonb_set(opts,'{recordings,ids,0}',to_jsonb(dest));
 r:=studio.studio_request_video_assembly(w,'substo','vo-owner',rec,opts);
 select payload into strict job from studio.studio_jobs where id=(r->>'jobId')::uuid;
 if job#>>'{voice,finishes,0}' is distinct from 'original' or job#>>'{voice,uploadIds,0}' is distinct from dest::text then raise exception 'Double processing'; end if;
end $$;

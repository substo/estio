#!/usr/bin/env bash
set -euo pipefail

socket=$1
scratch=$2
case "$socket" in */estio-studio-test.*/socket) ;; *) exit 2 ;; esac
pg=(env -u PGSERVICE -u PGHOSTADDR -u PGOPTIONS psql -X -h "$socket" -p 55439 -U studio_test
  -d knowledge_erasure_storage -v ON_ERROR_STOP=1)
loc=video-destination-race
account=video-destination-race-owner
record=ec000000-0000-4000-8000-000000000001
subject=$("${pg[@]}" -At <<SQL
SELECT studio.studio_create_substo_location('$loc','Video fixture','$account') \g /dev/null
SELECT studio.studio_save_record('$loc','$record','reference','Two confirmations',
  '{"url":"https://youtu.be/fixture0004","format":"video","description":"An invented storage example."}',0,'$account') \g /dev/null
SELECT studio.studio_create_knowledge_subject('$loc','substo','$account',gen_random_uuid(),'Rack storage','blank','{}')->>'topicId';
SQL
)

submit() {
  local request=$1 kind=$2
  "${pg[@]}" -At -c "SELECT studio.studio_confirm_video_destination('$loc','substo','$account','$record',
    '$request',$kind,'auto',NULL,NULL)->>'bindingId'"
}

existing="jsonb_build_object('kind','existing','id','$subject','expectedPath','Rack storage')"
same_one=ec000000-0000-4000-8000-000000000002
same_two=ec000000-0000-4000-8000-000000000003
submit "$same_one" "$existing" >"$scratch/video-confirm-one" &
one=$!
submit "$same_two" "$existing" >"$scratch/video-confirm-two" &
two=$!
wait "$one"
wait "$two"
cmp "$scratch/video-confirm-one" "$scratch/video-confirm-two"

child="jsonb_build_object('kind','topic','parentId','$subject','expectedParentPath','Rack storage','name','Upper deck')"
submit ec000000-0000-4000-8000-000000000004 "$child" >"$scratch/video-create-one" 2>&1 &
one=$!
submit ec000000-0000-4000-8000-000000000005 "$child" >"$scratch/video-create-two" 2>&1 &
two=$!
one_status=0
two_status=0
wait "$one" || one_status=$?
wait "$two" || two_status=$?
if (( (one_status == 0) == (two_status == 0) )); then
  cat "$scratch/video-create-one" "$scratch/video-create-two"
  exit 1
fi
rg -q 'This destination already exists' "$scratch/video-create-one" "$scratch/video-create-two"
"${pg[@]}" -c "DO \$\$ BEGIN
  ASSERT (SELECT count(*)=2 FROM studio.studio_knowledge_imports WHERE location_id='$loc' AND record_id='$record');
  ASSERT (SELECT count(*)=1 FROM studio.studio_knowledge_destination_paths('$loc') WHERE path='Rack storage / Upper deck');
  ASSERT NOT EXISTS (SELECT FROM studio.studio_jobs WHERE location_id='$loc');
END \$\$;"

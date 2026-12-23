# Source only from a new, isolated restore. The caller verifies the archive,
# restores public and studio, and keeps application connections closed.
restore_dearbuild() (
    set -euo pipefail
    local archive=$1 db=$2 owner=$3
    shift 3
    local -a sql=("$@" psql -XwqAt -v ON_ERROR_STOP=1 -d "$db" -v owner="$owner")
    local -a restore=("$@" pg_restore --single-transaction --exit-on-error --no-owner --no-acl --role="$owner" --dbname="$db")
    local ledger table contents
    ledger=$("${sql[@]}" -c "SELECT migration_name FROM public._prisma_migrations
        WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL AND migration_name ~ '^[0-9]+_dearbuild_'")
    applied() { grep -Fxq -- "$1" <<<"$ledger"; }
    require_data() {
        grep -Fq " TABLE DATA $1 $2 " "$archive/database.toc" &&
        grep -Fq " TABLE DATA $1 $2 " <<<"$contents" || {
            echo "Missing DearBuild archive data for $1.$2" >&2
            exit 1
        }
    }
    # An older archive may predate the pilot. Never run this against a
    # provisioned project or silently fabricate missing private evidence.
    if ! applied 20261220050000_dearbuild_publication_admission; then
        [[ -z $ledger ]] || { echo 'Incomplete DearBuild migration history' >&2; exit 1; }
        ! grep -Fq ' TABLE public BuildProject ' "$archive/database.toc" || exit 1
        return 0
    fi
    # Validate the archive itself as well as the signed-off contents list.
    contents=$("$@" pg_restore --list < "$archive/database.dump")
    applied 20261220070000_dearbuild_guidance_evidence
    applied 20261220090000_dearbuild_publication_map
    for table in original issuance claim; do require_data guidance_evidence "$table"; done
    require_data publication_history observation
    if applied 20261222110000_dearbuild_pin_correction; then require_data public BuildReviewPinCorrection; fi
    if applied 20261223010000_dearbuild_review_plan_link; then require_data public BuildReviewPlanLink; fi
    if applied 20261223020000_dearbuild_atlas_observation; then require_data public BuildAtlasObservation; fi
    if applied 20261223030000_dearbuild_library_link_removal; then require_data public BuildLibraryLinkRemoval; fi
    if applied 20261222100000_dearbuild_routing_audit; then require_data public BuildRoutingAudit; fi
    # The optional discussion archive belongs to a separately enrolled host.
    # Recover its signatures only. Do not recover sender grants or the host.
    local destination=false
    if grep -Fq ' TABLE dearbuild_destination ' "$archive/database.toc" ||
       grep -Fq ' TABLE dearbuild_destination ' <<<"$contents"; then
        applied 20261221160000_dearbuild_routing_dispatch
        require_data dearbuild_destination result
        destination=true
    fi
    "${sql[@]}" <<'SQL'
BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;
DO $$ BEGIN
 IF inet_server_addr() IS NOT NULL OR EXISTS (
   SELECT FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type='client backend'
 ) OR EXISTS (
   SELECT FROM pg_database d, aclexplode(coalesce(d.datacl,acldefault('d',d.datdba))) a
   WHERE datname=current_database() AND a.privilege_type='CONNECT' AND a.grantee<>d.datdba
 ) THEN RAISE EXCEPTION 'DearBuild restore requires an isolated destination'; END IF;
END $$;
CREATE SCHEMA review_admission AUTHORIZATION :"owner";
CREATE SCHEMA guidance_evidence AUTHORIZATION :"owner";
CREATE SCHEMA publication_history AUTHORIZATION :"owner";
COMMIT;
SQL
    # Admission is transient. Never load a challenge, serving generation or nonce.
    "${restore[@]}" --schema-only --schema=review_admission < "$archive/database.dump"
    "${restore[@]}" --schema=guidance_evidence --schema=publication_history < "$archive/database.dump"
    if [[ $destination == true ]]; then
        "${sql[@]}" <<'SQL'
CREATE SCHEMA dearbuild_destination AUTHORIZATION :"owner";
SQL
        "${restore[@]}" --schema=dearbuild_destination --schema-only < "$archive/database.dump"
        "${restore[@]}" --schema=dearbuild_destination --table=result --data-only < "$archive/database.dump"
        "${sql[@]}" <<'SQL'
BEGIN;
SET LOCAL ROLE :"owner";
SET LOCAL search_path = pg_catalog, pg_temp;
REVOKE ALL ON SCHEMA dearbuild_destination FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA dearbuild_destination FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA dearbuild_destination FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS (SELECT FROM dearbuild_destination.enrollment)
    OR to_regprocedure('dearbuild_destination.read_result(text,uuid)') IS NULL
    OR EXISTS (SELECT FROM dearbuild_destination.result r
       LEFT JOIN public."BuildRoutingDispatch" d ON (d."projectId",d."attemptId")=(r.project,r.attempt)
       LEFT JOIN public."BuildRoutingAttempt" a ON (a."projectId",a."attemptId")=(r.project,r.attempt)
       WHERE (r.dispatch,r.signer,r.event::text,r.proof) IS DISTINCT FROM
             (d.digest,d.signer,a."eventId",a."historyProofId"))
    THEN RAISE EXCEPTION 'Unsafe discussion archive'; END IF;
END $$;
COMMIT;
SQL
    fi
    "${sql[@]}" <<'SQL'
BEGIN;
SET LOCAL ROLE :"owner";
SET LOCAL search_path = pg_catalog, pg_temp;
REVOKE ALL ON SCHEMA review_admission, guidance_evidence, publication_history FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA review_admission, guidance_evidence, publication_history FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA review_admission, guidance_evidence, publication_history FROM PUBLIC;
-- ACL-free restores give PUBLIC execute on security definers and trigger functions.
SELECT format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC',p.oid::regprocedure)
FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND left(p.proname,6)='build_'
 AND (p.prosecdef OR p.prorettype='trigger'::regtype OR p.proname='build_guidance_hash') \gexec
DO $$
DECLARE ns oid;
BEGIN
 FOREACH ns IN ARRAY ARRAY['review_admission'::regnamespace,'guidance_evidence'::regnamespace,'publication_history'::regnamespace,to_regnamespace('dearbuild_destination')] LOOP
   CONTINUE WHEN ns IS NULL;
   IF EXISTS (SELECT FROM pg_namespace n, aclexplode(n.nspacl) a WHERE n.oid=ns AND a.grantee<>n.nspowner)
    OR EXISTS (SELECT FROM pg_class t WHERE t.relnamespace=ns AND t.relkind='r' AND (
      NOT t.relrowsecurity OR EXISTS(SELECT FROM pg_policy WHERE polrelid=t.oid)
      OR EXISTS(SELECT FROM aclexplode(t.relacl) WHERE grantee<>t.relowner)))
    OR EXISTS (SELECT FROM pg_proc p, aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      WHERE p.pronamespace=ns AND a.grantee<>p.proowner)
   THEN RAISE EXCEPTION 'Unexpected private access on restored DearBuild data'; END IF;
 END LOOP;
 IF to_regprocedure('review_admission.sample(boolean)') IS NULL
    OR to_regprocedure('review_admission.close_gate()') IS NULL
    OR to_regprocedure('review_admission.open_gate(uuid,text)') IS NULL
    OR to_regprocedure('review_admission.sample_guidance()') IS NULL
    OR to_regprocedure('guidance_evidence.sample_share()') IS NULL
    OR to_regclass('publication_history.observation') IS NULL
    OR EXISTS (SELECT FROM review_admission.gate) OR EXISTS (SELECT FROM public."BuildGuidancePermit")
    OR EXISTS (SELECT FROM guidance_evidence.claim c LEFT JOIN guidance_evidence.issuance i USING (event) WHERE i.event IS NULL)
    OR EXISTS (SELECT FROM public."BuildReviewGuidanceConsent" c LEFT JOIN guidance_evidence.original o
        ON o.project=c."projectId" AND o.consent=c."consentId" WHERE o.consent IS NULL)
 THEN RAISE EXCEPTION 'Unsafe DearBuild state or incomplete evidence'; END IF;
 INSERT INTO review_admission.gate (singleton,database_id) SELECT true,oid FROM pg_database WHERE datname=current_database();
 -- A restored snapshot cannot prove whether T3 accepted later work.
 IF to_regclass('public."BuildChatTurn"') IS NOT NULL THEN
   UPDATE public."BuildChatTurn" SET status='uncertain', claim=NULL WHERE status IN ('queued','sending');
   IF EXISTS (SELECT FROM pg_attribute WHERE attrelid='public."BuildChatTurn"'::regclass
              AND attname='askInput' AND NOT attisdropped) THEN
     UPDATE public."BuildChatTurn" SET "askInput"=NULL WHERE "askInput" IS NOT NULL;
   END IF;
   IF EXISTS (SELECT FROM pg_attribute WHERE attrelid='public."BuildChatTurn"'::regclass
              AND attname='workflow' AND NOT attisdropped) THEN
     UPDATE public."BuildChatTurn" SET workflow=workflow-'inquiry'-'pendingReply'-'waiting'
       WHERE status='uncertain' AND workflow IS NOT NULL;
   END IF;
   -- Never replay an outstanding T3 organization request from a backup.
   IF EXISTS (SELECT FROM pg_attribute WHERE attrelid='public."BuildChatTurn"'::regclass
              AND attname='t3Settlement' AND NOT attisdropped) THEN
     UPDATE public."BuildChatTurn" SET "t3Settlement"='{"state":"review"}'
       WHERE "t3Settlement"->>'state' IN ('auto','requested','checking');
   END IF;
   DELETE FROM public."BuildChatRelay";
 END IF;
 DELETE FROM public."BuildReviewTicket";
 DELETE FROM public."BuildReviewLaunch";
END $$;
COMMIT;
SQL
    if applied 20261221150000_dearbuild_review_ingress; then
        [[ $("${sql[@]}" -c "SELECT count(*) FROM review_admission.ingress") = 0 ]]
        "${sql[@]}" -c "SELECT 'review_admission.claim_ingress(text,text,bigint)'::regprocedure" >/dev/null
    fi
)

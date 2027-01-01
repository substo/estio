#!/usr/bin/env bash
# Isolated model discovery and dispatch on a disposable Unix socket.
set -euo pipefail
cd "$(dirname "$0")/.."
unset DIRECT_URL NODE_OPTIONS PGHOSTADDR PGSERVICE PGSERVICEFILE PGOPTIONS
tmp=$(mktemp -d /tmp/catalog-test.XXXXXX)
export PGHOST="$tmp" PGUSER=catalog_test PGPORT=57346 PGDATABASE=postgres
initdb -D "$tmp/data" -U "$PGUSER" -A trust --no-sync --locale=C -E UTF8 > "$tmp/setup.log"
pg_ctl -D "$tmp/data" -o "-h '' -p $PGPORT -k $tmp -c shared_buffers=12MB -c timezone=UTC" -l "$tmp/server.log" -w start
trap 'pg_ctl -D "$tmp/data" -m fast -w stop && python3 -c "import shutil,sys;shutil.rmtree(sys.argv[1])" "$tmp"' EXIT
export DATABASE_URL="postgresql://$PGUSER@localhost:$PGPORT/postgres?host=$tmp&connection_limit=5"
export NODE_ENV=test DIRECT_URL="$DATABASE_URL"
node_modules/.bin/prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script | psql -X -v ON_ERROR_STOP=1 > "$tmp/tables.log"
cat > "$tmp/cli" <<'JS'
#!/usr/bin/env node
const fs=require("node:fs"),args=process.argv.slice(2);
const account=JSON.parse(fs.readFileSync(process.env.CODEX_HOME+"/auth.json")).tokens.account_id;
if(args.includes("exec")){
    fs.appendFileSync(__dirname+"/arguments",JSON.stringify({account,model:args.includes("-m")?args[args.indexOf("-m")+1]:null,
      effort:args.find(a=>a.startsWith("model_reasoning_effort="))??null})+"\n");
    fs.appendFileSync(__dirname+"/attempts",(args.includes("-m")?args[args.indexOf("-m")+1]:"native-default")+"\n");
    fs.writeFileSync(args.at(-2),"Fixture only");
} else {
    require("node:readline").createInterface({input:process.stdin}).on("line",line=>{
        const {id,method}=JSON.parse(line);
        if(!id) return;
        const names=JSON.parse(fs.readFileSync(__dirname+"/report"));
        const data=names.map((name,i)=>({id:account+"-"+name,displayName:name,isDefault:i===names.length-1,hidden:false,
          inputModalities:["text"],supportedReasoningEfforts:[{reasoningEffort:"medium"},{reasoningEffort:"invalid"}]}));
        const result=method==="model/list"?{data}:method==="account/read"?{account:{type:"chatgpt"}}:{};
        console.log(JSON.stringify({id,result}));
    });
}
JS
chmod 700 "$tmp/cli"
key=$(node -e 'console.log(JSON.stringify({fixture:require("node:crypto").randomBytes(32).toString("base64")}))')
env -i PATH="$PATH" HOME="$tmp" TMPDIR="$tmp" NODE_ENV=test \
    DATABASE_URL="$DATABASE_URL" DIRECT_URL="$DATABASE_URL" \
    SETTINGS_ENCRYPTION_KEYS="$key" SETTINGS_ENCRYPTION_PRIMARY_KEY_ID=fixture \
    CODEX_CLI_PATH="$tmp/cli" CHATGPT_SUBSCRIPTION_TRANSPORT=codex_cli \
    node_modules/.bin/tsx --test lib/ai/subscription-catalog.postgres.ts

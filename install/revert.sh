#!/usr/bin/env bash
# One-shot revert of dsh-tool-lazy-hub from the desktop profile.
set -e
D="${DSH_PROFILE:-/c/Users/Administrator/.dsh/profiles/desktop}"
python - "$D" <<'PY'
import io,json,os,re,sys
d=sys.argv[1]
p=os.path.join(d,'package.json')
j=json.load(io.open(p,encoding='utf-8'))
j['dependencies'].pop('@local/dsh-tool-lazy-hub',None)
io.open(p,'w',encoding='utf-8').write(json.dumps(j,ensure_ascii=False,indent=2)+'\n')
p2=os.path.join(d,'cordis.patch.yml')
s=io.open(p2,encoding='utf-8').read()
s=re.sub(r"\n# dsh-tool-lazy-hub:[\s\S]*?dryRun: false\n", "\n", s)
io.open(p2,'w',encoding='utf-8').write(s)
print('reverted package.json + cordis.patch.yml')
PY
rm -rf "$D/node_modules/@local/dsh-tool-lazy-hub" && echo "removed junction; restart the app"

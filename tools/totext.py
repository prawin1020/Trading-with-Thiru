import json,sys,os,glob,re
subs,out=sys.argv[1],sys.argv[2]
os.makedirs(out,exist_ok=True)
titles={}
for f in glob.glob(os.path.join(os.path.dirname(subs),'list_*.txt')):
    for l in open(f):
        p=l.rstrip('\n').split('|',2)
        if len(p)==3: titles[p[0]]=(p[2],p[1])
n=0
for f in glob.glob(subs+'/*.json3'):
    vid=os.path.basename(f).split('.')[0]
    d=json.load(open(f))
    t=' '.join(s.get('utf8','') for e in d.get('events',[]) for s in (e.get('segs') or []))
    t=re.sub(r'\s+',' ',t).strip()
    ti,du=titles.get(vid,('?','?'))
    open(f'{out}/{vid}.txt','w').write(f'# {ti} | {vid} | {du}s\n{t}\n'); n+=1
print(n)

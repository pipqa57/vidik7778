import subprocess, numpy as np, wave, io, json
FF='.venv/bin/ffmpeg'; SR=48000

# (clip, sentence-boundary times inside clip, sentences with **emphasis**)
SENT = [
 ("v01", [], ["**Не** **листай.**"]),
 ("v02", [], ["Я знаю, **почему** ты не смог **пролистнуть.**"]),
 ("v03", [2.10], ["Я **не дал** тебе выбрать.", "У меня **три секунды.**"]),
 ("v04", [], ["И **я** решаю, **что** ты увидишь."]),
 ("v05", [2.64], ["Я знаю, **на чём** ты задержался.", "И что ты **пересмотрел.** **Дважды.**"]),
 ("v06", [2.10], ["Сейчас **два ночи.**", "А ты **не выспался.**"]),
 ("v07", [2.57], ["Ты думаешь, что **выбираешь ты.**", "Но твой палец **уже готов.**"]),
 ("v08", [2.08, 4.32], ["Я **не читаю** мысли.", "Я **читаю паузы.**", "И паузы говорят **громче слов.**"]),
 ("v09", [3.30], ["Вот только… я **не приложение.**", "Я — **то, что от тебя осталось.**"]),
 ("v10", [3.46], ["Твоё внимание **больше не твоё.**", "**Ты всё ещё здесь.**"]),
]
VOW='аеёиоуыэюя'

def decode(p):
    r=subprocess.run([FF,'-hide_banner','-loglevel','error','-i',p,'-f','wav','-ac','1','-ar',str(SR),'-'],capture_output=True)
    w=wave.open(io.BytesIO(r.stdout)); return np.frombuffer(w.readframes(w.getnframes()),dtype=np.int16).astype(np.float32)/32768

def rms_env(a, hop=240):
    n=len(a)//hop
    return np.array([np.sqrt(np.mean(a[i*hop:(i+1)*hop]**2)) for i in range(n)]), hop

def tighten(seg, max_sil=0.42, new_sil=0.34, pad_in=0.04, pad_out=0.07):
    """trim edges, compress long internal pauses"""
    e,hop=rms_env(seg)
    if len(e)==0: return seg
    thr=max(0.005, e.max()*0.10)
    idx=np.where(e>=thr)[0]
    if len(idx)==0: return seg
    s=max(0,idx[0]*hop-int(pad_in*SR)); t=min(len(seg), idx[-1]*hop+int(pad_out*SR))
    seg=seg[s:t].copy()
    e,hop=rms_env(seg); thr=max(0.005, e.max()*0.10)
    q=e<thr
    out=[]; i=0; last=0
    runs=[]
    i=0
    while i<len(q):
        if q[i]:
            j=i
            while j<len(q) and q[j]: j+=1
            runs.append((i,j)); i=j
        else: i+=1
    res=seg[:int(runs[0][0]*hop)] if runs else seg
    pos=0 if not runs else int(runs[0][0]*hop)
    res=seg[:pos]
    for (i,j) in runs:
        a0=int(i*hop); a1=int(j*hop)
        res=np.concatenate([res, seg[pos:a0]])
        d=(a1-a0)/SR
        keep = new_sil if d>max_sil else d
        if i==0: keep=0
        n=int(keep*SR)
        if keep>0:
            # crossfade tiny fades to avoid clicks
            piece=seg[a0:a0+n].copy()
            f=min(48,n//2)
            if f>0: piece[:f]*=np.linspace(1,1,f)
            res=np.concatenate([res,piece])
        pos=a1
    res=np.concatenate([res, seg[pos:]])
    return res.astype(np.float32)

def syl(w): return max(1,sum(1 for c in w.lower() if c in VOW))

def parse(s):
    return [(t.replace('**',''), t.startswith('**')) for t in s.split(' ')]

pieces=[]; cursor=0.62; clips_meta=[]; prev=None
for ci,(clip,_,sents) in enumerate(SENT):
    a=decode(f'assets/voice/{clip}.mp3'); dur=len(a)/SR
    bnds=[0.0]+[ [2.10] and b for b in _ ]+[dur]
    if prev is not None: cursor+=0.20
    for si,sent in enumerate(sents):
        if si>0: cursor+=0.20
        seg=a[int(bnds[si]*SR):int(bnds[si+1]*SR)]
        seg=tighten(seg)
        for ch in (0,2):
            pass
        pieces.append((cursor,seg))
        words=parse(sent); W=[syl(w) for w,_ in words]; W[-1]*=1.3
        d=len(seg)/SR; acc=0.0; tot=sum(W); tw=[]
        for (w,em),ww in zip(words,W):
            dd=d*ww/tot
            tw.append({'w':w,'em':em,'t0':round(cursor+acc,3),'t1':round(cursor+acc+dd,3)}); acc+=dd
        clips_meta.append({'ci':ci,'si':si,'t0':round(cursor,3),'t1':round(cursor+d,3),
                           'text':sent.replace('**',''),'words':tw,'clip':clip})
        cursor+=d
    prev=clip

VOICE_END=cursor
timeline={'sr':SR,'clips':clips_meta,'voice_end':round(VOICE_END,3),'total':round(VOICE_END+2.40,3)}
total=timeline['total']
buf=np.zeros(int((total+0.6)*SR),np.float32)
for t,seg in pieces:
    i=int(t*SR); buf[i:i+len(seg)]+=seg
buf*=0.92/max(np.abs(buf).max(),1e-6)
with wave.open('build/voice.wav','wb') as w:
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR); w.writeframes((np.clip(buf,-1,1)*32767).astype(np.int16).tobytes())
json.dump(timeline,open('build/timeline.json','w'),ensure_ascii=False,indent=1)
for c in clips_meta: print(f"{c['ci']}.{c['si']} {c['t0']:6.2f}-{c['t1']:6.2f} ({c['t1']-c['t0']:.2f})  {c['text']}")
print('VOICE_END',timeline['voice_end'],'TOTAL',timeline['total'])

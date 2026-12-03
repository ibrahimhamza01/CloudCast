"""CloudCast Box-Jenkins identification, LM estimation and validation.
Run from root: python scripts/11_box_jenkins.py. Day 5 is never read.
G=B/F, H=C/D (B is numerator polynomial, not the backshift symbol).
All transformations and parameters estimated on Days 1-3 only.
"""
from pathlib import Path
import argparse, json, warnings
import numpy as np
import pandas as pd
from scipy.signal import lfilter
from scipy.optimize import least_squares
from scipy.stats import chi2, t as student_t
from statsmodels.tsa.stattools import adfuller, kpss
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.patches import Rectangle

N=4320; END=5760; BURN=120; HORIZONS=(1,15,30,60)
INPUT='conversation_request_count'; TARGET='total_generated_tokens'
# Orders: delay, numerator degree, transfer denominator degree, noise AR degree, noise MA degree.
G_ORDERS=((0,0,0),(0,1,0),(0,1,1),(0,2,1),(1,0,0),(1,1,1))
H_ORDERS=((0,1),(1,1),(2,1),(0,2))

def acf(x, K):
    x=np.asarray(x)-np.mean(x); den=x@x
    return np.array([x[k:]@x[:len(x)-k]/den for k in range(K+1)])

def ccf(e,u,K):
    e=np.asarray(e)-np.mean(e); u=np.asarray(u)-np.mean(u); den=np.sqrt((e@e)*(u@u)); n=len(e)
    return np.array([(e[k:]@u[:n-k] if k>=0 else e[:n+k]@u[-k:])/den for k in range(-K,K+1)])

def gpac(values, causal=False, rows=8, cols=7):
    def r(k): return 0. if causal and k<0 else values[abs(k)]
    a=np.full((rows,cols),np.nan)
    for j in range(rows):
        for k in range(1,cols+1):
            m=np.array([[r(j+i-c) for c in range(k)] for i in range(k)]); b=np.array([r(j+i+1) for i in range(k)])
            if np.linalg.cond(m)<1e10: a[j,k-1]=np.linalg.solve(m,b)[-1]
    return a

def stable(z):
    # Reflection-coefficient parameterization of stable lag polynomial.
    a=np.empty(0)
    for k in .995*np.tanh(z): a=np.r_[a-k*a[::-1],k]
    return np.r_[1.,-a]

def unpack(z,s):
    delay,nb,nf,nd,nc=s; i=nb+1
    b=z[:i]; f=stable(z[i:i+nf]); i+=nf
    d=stable(z[i:i+nd]); i+=nd; c=stable(z[i:i+nc])
    return np.r_[np.zeros(delay),b],f,c,d

def physical(z,s):
    b,f,c,d=unpack(z,s); return np.r_[b[s[0]:],f[1:],c[1:],d[1:]]

def from_physical(v,s):
    delay,nb,nf,nd,nc=s; i=nb+1
    b=np.r_[np.zeros(delay),v[:i]]; f=np.r_[1.,v[i:i+nf]]; i+=nf
    c=np.r_[1.,v[i:i+nc]]; i+=nc; d=np.r_[1.,v[i:i+nd]]
    return b,f,c,d

def names(s):
    delay,nb,nf,nd,nc=s
    return [f'b{i}' for i in range(nb+1)]+[f'f{i}' for i in range(1,nf+1)]+[f'c{i}' for i in range(1,nc+1)]+[f'd{i}' for i in range(1,nd+1)]

def filt(y,u,polys):
    b,f,c,d=polys; g=lfilter(b,f,u); v=y-g; e=lfilter(d,c,v); return g,v,e

def jac(fun,x):
    cols=[]
    for j in range(len(x)):
        h=1e-5*max(1,abs(x[j])); a=x.copy(); b=x.copy(); a[j]+=h; b[j]-=h
        cols.append((fun(a)-fun(b))/(2*h))
    return np.column_stack(cols)

def fit(y,u,s,starts=2):
    delay,nb,nf,nd,nc=s; k=nb+1+nf+nd+nc
    def fun(z): return filt(y,u,unpack(z,s))[2][BURN:]
    # Initial FIR estimate, then two distinct stable noise starts.
    X=np.column_stack([np.r_[np.zeros(delay+j),u[:len(u)-delay-j]] for j in range(nb+1)])
    z=np.zeros(k); z[:nb+1]=np.linalg.lstsq(X[BURN:],y[BURN:],rcond=None)[0]
    runs=[]; best=None
    for i in range(starts):
        x=z.copy()
        if i and nc: x[-nc]=np.arctanh(.5/.995)
        if i and nf: x[nb+1]=np.arctanh(.2/.995)
        r=least_squares(fun,x,method='lm',max_nfev=180,ftol=1e-8,xtol=1e-8,gtol=1e-8)
        ss=float(r.fun@r.fun); runs.append(dict(start=i+1,SSE=ss,success=bool(r.success),nfev=r.nfev,message=r.message))
        if best is None or (not best.success and r.success) or (r.success==best.success and ss<best.fun@best.fun): best=r
    p=physical(best.x,s); polys=from_physical(p,s); e=filt(y,u,polys)[2][BURN:]; n=len(e); ss=e@e
    J=jac(lambda v:filt(y,u,from_physical(v,s))[2][BURN:],p)
    _,sv,vt=np.linalg.svd(J,full_matrices=False); rank=np.linalg.matrix_rank(J); cond=np.linalg.cond(J)
    reliable=bool(best.success and rank==k and cond<1e6 and np.max(np.abs(best.x[nb+1:]),initial=0)<3)
    cov=(vt.T*(1/sv**2))@vt*ss/(n-k) if rank==k else np.full((k,k),np.nan)
    se=np.sqrt(np.diag(cov)); t=student_t.ppf(.975,n-k)
    return dict(polys=polys,p=p,se=se,lo=p-t*se,hi=p+t*se,cov=cov,runs=runs,success=bool(best.success),reliable=reliable,rank=rank,condition=cond,SSE=ss,variance=ss/(n-k),BIC=n*np.log(ss/n)+k*np.log(n),n=n,k=k)

def input_fit(u):
    # AR and ARMA prewhitening candidates, common sample, BIC selection.
    rows=[]; candidates=[]; n=len(u)-BURN
    def add(ar,ma,p,q,ok):
        e=lfilter(ar,ma,u)[BURN:]; bic=n*np.log(e@e/n)+(p+q)*np.log(n)
        Q=n*np.sum(acf(e,60)[1:]**2); pv=chi2.sf(Q,60-p-q)
        rows.append(dict(p=p,q=q,BIC=bic,stable_converged=ok,Q60=Q,Q60_p=pv))
        if ok: candidates.append((bic,pv,ar,ma))
    for p in range(21):
        X=np.column_stack([u[BURN-j:len(u)-j] for j in range(1,p+1)]) if p else np.empty((n,0))
        a=np.linalg.lstsq(X,u[BURN:],rcond=None)[0] if p else np.empty(0); ar=np.r_[1.,-a]
        add(ar,np.array([1.]),p,0,bool(np.all(np.abs(np.roots(ar))<1)))
    for p,q in [(0,1),(0,2),(1,1),(1,2),(2,1),(2,2),(5,1),(10,1)]:
        def fun(z): return lfilter(stable(z[:p]),stable(z[p:]),u)[BURN:]
        best=None
        for start in (0.,.5):
            z=np.zeros(p+q); z[p]=np.arctanh(start/.995)
            r=least_squares(fun,z,method='lm',max_nfev=200)
            if best is None or (r.success and not best.success) or (r.success==best.success and r.cost<best.cost): best=r
        add(stable(best.x[:p]),stable(best.x[p:]),p,q,bool(best.success))
    # Prefer candidates that pass the training Q60 diagnostic; otherwise minimum BIC.
    passing=[r for r in candidates if r[1]>=.05]; best=min(passing or candidates,key=lambda r:r[0])
    tab=pd.DataFrame(rows); tab['selected']=(tab.p==len(best[2])-1)&(tab.q==len(best[3])-1)
    return best[2],best[3],tab

def predict(y,u,polys,ap,origins,maxh=60,am=None):
    b,f,c,d=polys; g,v,e=filt(y,u,polys); origins=np.asarray(origins)
    U=[]; G=[]; V=[]
    am=np.array([1.]) if am is None else am; ue=lfilter(ap,am,u)
    def lag(arr,seq,h,j):
        k=h-j
        return seq[k-1] if k>0 else arr[origins+k]
    for h in range(1,maxh+1):
        uu=sum((-a*lag(u,U,h,j) for j,a in enumerate(ap[1:],1)),np.zeros(len(origins))); uu+=sum((a*ue[origins+h-j] for j,a in enumerate(am[1:],1) if h-j<=0),np.zeros(len(origins))); U.append(uu)
        gg=sum((a*lag(u,U,h,j) for j,a in enumerate(b)),np.zeros(len(origins)))-sum((a*lag(g,G,h,j) for j,a in enumerate(f[1:],1)),np.zeros(len(origins))); G.append(gg)
        vv=-sum((a*lag(v,V,h,j) for j,a in enumerate(d[1:],1)),np.zeros(len(origins)))+sum((a*e[origins+h-j] for j,a in enumerate(c[1:],1) if h-j<=0),np.zeros(len(origins))); V.append(vv)
    return np.asarray(G)+np.asarray(V)

def q_s(e,u,s,split):
    # BP Q and S on prewhitened input. Positive k: input precedes residual.
    n=len(e); r=acf(e,120); cross=ccf(e,u,120); rows=[]
    for K in (20,60,120):
        Q=n*np.sum(r[1:K+1]**2); LB=n*(n+2)*np.sum(r[1:K+1]**2/(n-np.arange(1,K+1)))
        S=n*np.sum(cross[120:120+K+1]**2); S2=n*np.sum(cross[120-K:120+K+1]**2)
        # Approximate course-style df correction on fitted data; held-out uses nominal df.
        nq=s[3]+s[4] if split=='fit' else 0; ng=s[1]+1+s[2] if split=='fit' else 0
        qdf=K-nq; sdf=K+1-ng
        rows.append(dict(split=split,lag=K,n=n,Q=Q,Q_df=qdf,Q_p=chi2.sf(Q,qdf) if qdf>0 else np.nan,Ljung_Box=LB,LB_p=chi2.sf(LB,qdf) if qdf>0 else np.nan,S=S,S_df=sdf,S_p=chi2.sf(S,sdf) if sdf>0 else np.nan,S_two_sided=S2,S_two_sided_p_nominal=chi2.sf(S2,2*K+1),residual_mean=np.mean(e),residual_variance=np.var(e,ddof=1)))
    return rows

def self_test():
    rng=np.random.default_rng(2026); n=8500; u=lfilter([1],[1,-.4],rng.normal(size=n)); e=rng.normal(size=n)*.35
    s=(1,1,1,1,1); p=np.array([.8,.2,-.35,.3,-.4]); pol=from_physical(p,s)
    y=lfilter(pol[0],pol[1],u)+lfilter(pol[2],pol[3],e)
    r=fit(y,u,s); assert r['success'] and np.max(np.abs(r['p']-p))<.13,(r['p'],p)
    # Check forecasts against a separate future-zero simulation with known history.
    origin=6000; ap=np.array([1.,-.4]); pred=predict(y,u,pol,ap,[origin],60)[:,0]
    uf=np.r_[u[:origin+1],u[origin]*.4**np.arange(1,61)]; ef=np.r_[filt(y,u,pol)[2][:origin+1],np.zeros(60)]
    ref=lfilter(pol[0],pol[1],uf)+lfilter(pol[2],pol[3],ef)
    np.testing.assert_allclose(pred,ref[-60:],atol=1e-10)
    am=np.array([1.,.3]); ue=lfilter(ap,am,u); uf=lfilter(am,ap,np.r_[ue[:origin+1],np.zeros(60)]); ref=lfilter(pol[0],pol[1],uf)+lfilter(pol[2],pol[3],ef); np.testing.assert_allclose(predict(y,u,pol,ap,[origin],am=am)[:,0],ref[-60:],atol=1e-10)
    # GPAC on known first-order transfer function and AR(1) correlation.
    assert abs(gpac(.6**np.arange(30),True)[0,0]-.6)<1e-12
    assert abs(gpac(.6**np.arange(30))[0,0]-.6)<1e-12
    assert np.all(np.linalg.eigvalsh(r['cov'])>0)
    print('Self-test PASS: BJ recovery, GPAC, covariance, recursive forecast')

# Compare the original log-difference model to ordinary first differences.
# Greedy sparse AR input prewhitening is fitted ONLY on the identification sample.
def refine_input(u,cut):
    ut=u[:cut]; n=cut-BURN; L=90
    ar,ma,old=input_fit(ut); rows=[]; options=[]
    def add(label,a,m,lags,k):
        e=lfilter(a,m,ut)[BURN:]; rr=acf(e,120); ss=e@e
        q={K:chi2.sf(n*np.sum(rr[1:K+1]**2),K-k) if K>k else np.nan for K in (20,60,120)}
        bic=n*np.log(ss/n)+k*np.log(n); ok=bool(np.all(np.abs(np.roots(a))<1) and np.all(np.abs(np.roots(m))<1));
        rows.append(dict(input_model=label,nonzero_parameters=k,max_AR_lag=len(a)-1,AR_lags=' '.join(map(str,lags)),BIC=bic,stable=ok,Q20_p=q[20],Q60_p=q[60],Q120_p=q[120]));
        if ok: options.append((label,a,m,bic,q[60],q[120],k))
    add(f'ARMA({len(ar)-1},{len(ma)-1}) original search',ar,ma,list(range(1,len(ar))),len(ar)+len(ma)-2)
    X=np.column_stack([ut[BURN-j:cut-j] for j in range(1,L+1)]); t=ut[BURN:]
    def fit_lags(lags,label):
        a=np.r_[1.,np.zeros(max(lags))]; a[lags]=-np.linalg.lstsq(X[:,np.array(lags)-1],t,rcond=None)[0]; add(label,a,np.array([1.]),lags,len(lags))
    for k in (10,20,30,40,50,60,75,90): fit_lags(list(range(1,k+1)),f'AR({k})')
    lags=list(range(1,6)); rest=[i for i in range(1,L+1) if i not in lags]; Q,_=np.linalg.qr(X[:,:5]); R=X-Q@(Q.T@X); res=t-Q@(Q.T@t)
    for _ in range(40):
        ix=np.array(rest)-1; score=(R[:,ix].T@res)**2/np.maximum(np.sum(R[:,ix]**2,axis=0),1e-12); k=rest[int(np.argmax(score))]; lags.append(k); rest.remove(k); v=R[:,k-1]; norm=np.linalg.norm(v)
        if norm<1e-10: break
        v=v/norm; res-=v*(v@res); R-=np.outer(v,v@R)
        if len(lags) in (10,15,20,25,30,35,40,45): fit_lags(sorted(lags),f'Sparse AR ({len(lags)} terms)')
    if not options: raise RuntimeError('No stable input prewhitening model')
    passed=[r for r in options if r[4]>=.05 and r[5]>=.05]; best=min(passed or options,key=lambda r:r[3]); label,a,m,_,_,_,k=best
    tab=pd.DataFrame(rows); tab['selected']=tab.input_model==label
    alpha=lfilter(a,m,u); checks=[]
    for split,sl in [('fit',slice(BURN,cut)),('validation',slice(cut,None))]:
        e=alpha[sl]; rr=acf(e,120)
        for K in (20,60,120):
            df=K-k if split=='fit' else K; q=len(e)*np.sum(rr[1:K+1]**2); checks.append(dict(split=split,lag=K,n=len(e),Q=q,df=df,p=chi2.sf(q,df) if df>0 else np.nan))
    return a,m,alpha,tab,checks,label

def main():
    parser=argparse.ArgumentParser(); root=Path(__file__).resolve().parent.parent
    if not (root/'data').exists(): root=Path.cwd()
    parser.add_argument('--input',type=Path,default=root/'data/processed/azure_llm_one_minute.csv'); parser.add_argument('--out',type=Path,default=root/'outputs/box_jenkins'); args=parser.parse_args(); self_test()
    df=pd.read_csv(args.input,usecols=['minute',INPUT,TARGET],nrows=END); df.minute=pd.to_datetime(df.minute,utc=True)
    if len(df)!=END or not df.minute.diff().iloc[1:].eq(pd.Timedelta(minutes=1)).all() or not np.isfinite(df[[INPUT,TARGET]]).all().all() or (df[[INPUT,TARGET]]<0).any().any(): raise ValueError('Expected 5760 consecutive valid minute rows')
    out=args.out; out.mkdir(parents=True,exist_ok=True); levels=df[TARGET].to_numpy(float); input_levels=df[INPUT].to_numpy(float); cut=N-1
    all_rows={k:[] for k in ['stationarity','input_prewhitening','input_whiteness','impulse_response','prewhitened_ccf','parameter_estimates','parameter_covariance','multistart_results','fit_diagnostics','residual_tests','validation_metrics','validation_forecasts','conditional_innovations','candidate_comparison']}; summaries={}; figs={}; diagnostic={}
    def save(name,scale,rows): all_rows[name].extend(dict(scale=scale,**r) for r in rows)
    # Candidate grid: simple instantaneous and short FIR G; low-order and modestly expanded H.
    orders=[go+ho for go in [(0,0,0),(0,1,0),(0,2,0),(0,1,1)] for ho in [(0,1),(1,1),(0,2),(5,1),(10,1)]]
    origins=np.arange(cut-1,len(df)-2)
    for scale in ('raw','log'):
        x=np.diff(input_levels if scale=='raw' else np.log1p(input_levels)); z=np.diff(levels if scale=='raw' else np.log1p(levels)); xm,xs=x[:cut].mean(),x[:cut].std(); ym,ys=z[:cut].mean(),z[:cut].std()
        if min(xs,ys)<=0: raise ValueError('Constant transformed series')
        u=(x-xm)/xs; y=(z-ym)/ys; ut=u[:cut]; yt=y[:cut]
        for label,a in [('input',ut),('output',yt)]:
            with warnings.catch_warnings():
                warnings.simplefilter('ignore'); ad=adfuller(a,maxlag=30,autolag='AIC'); kp=kpss(a,nlags='auto')
            save('stationarity',scale,[dict(series=label,ADF_p=ad[1],KPSS_p=kp[1],n=len(a))])
        ap,am,alpha,tab,icheck,label=refine_input(u,cut); save('input_prewhitening',scale,tab.to_dict('records')); save('input_whiteness',scale,icheck)
        iw={r['lag']:r['p'] for r in icheck if r['split']=='fit'}; input_ok=iw[60]>=.05 and iw[120]>=.05
        print('\nSCALE:',scale,'| input model:',label,'| fit Q60 / Q120:',iw[60],iw[120],flush=True)
        yw=lfilter(ap,am,yt); L=40; X=np.column_stack([alpha[BURN-j:cut-j] for j in range(L+1)]); g=np.linalg.lstsq(X,yw[BURN:],rcond=None)[0]; v=yt-lfilter(g,[1.],ut); ga=gpac(g,True); ha=gpac(acf(v[BURN:],40)); cross=ccf(yw[BURN:],alpha[BURN:cut],60)
        for name,a in [('g_gpac',ga),('h_gpac',ha)]: pd.DataFrame(a,index=pd.Index(range(8),name='j'),columns=range(1,8)).to_csv(out/f'{name}_{scale}.csv')
        print('G-GPAC\n',pd.DataFrame(ga,columns=range(1,8)).round(3),'\nH-GPAC\n',pd.DataFrame(ha,columns=range(1,8)).round(3))
        save('impulse_response',scale,[dict(lag=i,impulse=v) for i,v in enumerate(g)]); save('prewhitened_ccf',scale,[dict(lag=i,CCF=v) for i,v in zip(range(-60,61),cross)])
        figs[scale]=(ga,ha,acf(alpha[BURN:cut],120),cross,g)
        fits={}; scores=[]
        for s in orders:
            key='BJ'+str(s).replace(' ',''); r=fit(yt,ut,s); fits[key]=r; e=filt(y,u,r['polys'])[2]; tr=q_s(e[BURN:cut],alpha[BURN:cut],s,'fit'); va=q_s(e[cut:],alpha[cut:],s,'validation')
            for group,sl in [(tr,slice(BURN,cut)),(va,slice(cut,None))]:
                rawcc=ccf(e[sl],u[sl],120)
                for row in group:
                    K=row['lag']; row['raw_input_S_nominal']=len(e[sl])*np.sum(rawcc[120:120+K+1]**2); row['raw_input_S_p_nominal']=chi2.sf(row['raw_input_S_nominal'],K+1)
            save('residual_tests',scale,[dict(model=key,**row) for row in tr+va]); save('fit_diagnostics',scale,[dict(model=key,delay=s[0],nb_degree=s[1],nf=s[2],nd=s[3],nc=s[4],**{k:r[k] for k in ('success','reliable','rank','condition','SSE','variance','BIC','n','k')})]); save('multistart_results',scale,[dict(model=key,**v) for v in r['runs']])
            for j,name in enumerate(names(s)):
                save('parameter_estimates',scale,[dict(model=key,parameter=name,estimate=r['p'][j],std_error=r['se'][j],CI_low=r['lo'][j],CI_high=r['hi'][j],CI_reliable_local=r['reliable'])]); save('parameter_covariance',scale,[dict(model=key,parameter=name,parameter2=n2,covariance=r['cov'][j,k]) for k,n2 in enumerate(names(s))])
            pred=predict(y,u,r['polys'],ap,origins,am=am); base=levels[origins+1]; path=(base if scale=='raw' else np.log1p(base))[None,:]+np.cumsum(pred*ys+ym,axis=0)
            rm={}
            for h in HORIZONS:
                o=origins[:len(y)-h-(cut-1)]; target=o+h+1; actual=levels[target]; yh=path[h-1,:len(o)] if scale=='raw' else np.expm1(path[h-1,:len(o)]); error=actual-yh; rm[h]=np.sqrt(np.mean(error**2));
                save('validation_metrics',scale,[dict(model=key,horizon=h,n=len(o),RMSE=rm[h],MAE=np.mean(abs(error)),sMAPE=100*np.mean(2*abs(error)/np.maximum(abs(actual)+abs(yh),1e-12)),Bias=np.mean(error))]); save('validation_forecasts',scale,[dict(model=key,horizon=h,origin_minute=df.minute.iloc[i+1],target_minute=df.minute.iloc[j],actual=a,forecast=b) for i,j,a,b in zip(o,target,actual,yh)])
            # Screening uses all predeclared lags; validation is reported, not used to choose training BIC representative.
            def ok(rows): return all(min(v['Q_p'],v['LB_p'],v['S_p'])>=.05 for v in rows)
            row=dict(model=key,BIC=r['BIC'],n_parameters=r['k'],success=r['success'],reliable=r['reliable'],input_fit_pass=input_ok,fit_pass=ok(tr),validation_pass=ok(va),RMSE_1=rm[1],RMSE_15=rm[15],RMSE_30=rm[30],RMSE_60=rm[60]);
            for prefix,group in [('fit',tr),('val',va)]:
                for a in group:
                    for k in ('Q_p','LB_p','S_p','S_two_sided_p_nominal'): row[f'{prefix}_{k}_{a["lag"]}']=a[k]
            scores.append(row); print(key,'BIC',round(r['BIC'],2),'fit pass',row['fit_pass'],'val pass',row['validation_pass'],'RMSE15',round(rm[15],2),flush=True)
        save('candidate_comparison',scale,scores); good=[r for r in scores if r['success'] and r['reliable'] and r['fit_pass']]; valid=[r for r in scores if r['success'] and r['reliable']]; chosen=min(good or valid or [r for r in scores if r['success']] or scores,key=lambda r:r['BIC']); key=chosen['model']; r=fits[key]
        e=filt(y,u,r['polys'])[2]; diagnostic[scale]=(key,e,alpha,u); summaries[scale]=dict(input_model=label,input_AR=ap.tolist(),input_MA=am.tolist(),input_mean=xm,input_std=xs,output_mean=ym,output_std=ys,training_representative=key,training_pass=bool(good),input_fit_pass=bool(input_ok),polynomials={k:[a.tolist() for a in r['polys']] for k,r in fits.items()})
        for split,sl in [('fit',slice(BURN,cut)),('validation',slice(cut,None))]:
            save('conditional_innovations',scale,[dict(model=key,split=split,minute=df.minute.iloc[i+1],innovation=e[i],input_standardized=u[i],input_prewhitened=alpha[i]) for i in np.arange(len(y))[sl]])
        o=cut+100; y2=y.copy(); u2=u.copy(); y2[o+1:]+=10; u2[o+1:]-=10; np.testing.assert_allclose(predict(y,u,r['polys'],ap,[o],am=am),predict(y2,u2,r['polys'],ap,[o],am=am),atol=1e-10)
    ses=lfilter([.2],[1,-.8],levels,zi=[.8*levels[0]])[0]
    for h in HORIZONS:
        tar=np.arange(N+h-1,END); actual=levels[tar]
        for label,ph in [('Naive',levels[tar-h]),('SES 0.2',ses[tar-h]),('Seasonal naive',levels[tar-1440])]:
            err=actual-ph; save('validation_metrics','baseline',[dict(model=label,horizon=h,n=len(tar),RMSE=np.sqrt(np.mean(err**2)),MAE=np.mean(abs(err)),sMAPE=100*np.mean(2*abs(err)/np.maximum(abs(actual)+abs(ph),1e-12)),Bias=np.mean(err))])
    for name,rows in all_rows.items(): pd.DataFrame(rows).to_csv(out/f'{name}.csv',index=False)
    comp=pd.DataFrame(all_rows['candidate_comparison']); cols=['scale','model','BIC','input_fit_pass','fit_pass','validation_pass','RMSE_15','fit_Q_p_20','fit_S_p_60','val_Q_p_20','val_S_p_60']; print('\nTraining-screened representatives:',{k:v['training_representative'] for k,v in summaries.items()}); print(comp[cols].sort_values(['scale','BIC']).to_string(index=False)); print('\nStationarity:\n',pd.DataFrame(all_rows['stationarity']).to_string(index=False)); print('\nInput whiteness:\n',pd.DataFrame(all_rows['input_whiteness']).to_string(index=False)); print('\nRepresentative parameters:\n',pd.DataFrame(all_rows['parameter_estimates']).loc[lambda a:a.apply(lambda r:r.model==summaries[r.scale]['training_representative'],axis=1)].to_string(index=False)); print('\nBaseline RMSE:\n',pd.DataFrame(all_rows['validation_metrics']).query('scale=="baseline"').pivot(index='model',columns='horizon',values='RMSE').to_string())
    fig,axs=plt.subplots(2,2,figsize=(13,9),layout='constrained')
    for i,scale in enumerate(('raw','log')):
        for j,(a,title) in enumerate(zip(figs[scale][:2],('G-GPAC','H-GPAC'))):
            ax=axs[i,j]; im=ax.imshow(a,cmap='RdBu_r',vmin=-1,vmax=1,aspect='auto'); ax.set_xticks(range(7),range(1,8)); ax.set_yticks(range(8)); ax.set(title=f'{scale} — {title}',xlabel='k (denominator column)',ylabel='j (row)');
            for ii in range(8):
                for jj in range(7): ax.text(jj,ii,f'{a[ii,jj]:.2f}' if np.isfinite(a[ii,jj]) else 'NA',ha='center',va='center',fontsize=7,color='white' if abs(a[ii,jj])>.65 else 'black')
    fig.colorbar(im,ax=axs,label='Coefficient (color clipped)'); fig.savefig(out/'gpac_tables.png',dpi=160); plt.close(fig)
    fig,axs=plt.subplots(2,3,figsize=(15,7),layout='constrained')
    for i,scale in enumerate(('raw','log')):
        _,_,rr,cc,g=figs[scale]
        for ax,lag,val,title in zip(axs[i],[np.arange(1,121),np.arange(-60,61),np.arange(41)],[rr[1:],cc,g],['Input innovation ACF','Prewhitened input/output CCF','Impulse response']): ax.stem(lag,val,markerfmt='.',basefmt=' '); ax.set(title=f'{scale}: {title}',xlabel='Lag (minutes)')
    fig.savefig(out/'input_identification.png',dpi=160); plt.close(fig)
    fig,axs=plt.subplots(4,2,figsize=(13,11),layout='constrained')
    for i,scale in enumerate(('raw','log')):
        key,e,alpha,u=diagnostic[scale]
        for j,(split,sl) in enumerate([('fit',slice(BURN,cut)),('validation',slice(cut,None))]):
            r=acf(e[sl],120); cc=ccf(e[sl],alpha[sl],120); bound=1.96/np.sqrt(len(e[sl]));
            for ax,lag,val,title in [(axs[2*i+j,0],np.arange(1,121),r[1:],'Innovation ACF'),(axs[2*i+j,1],np.arange(-120,121),cc,'Input–innovation CCF')]: ax.stem(lag,val,markerfmt='.',basefmt=' '); ax.axhline(bound,ls='--',c='gray'); ax.axhline(-bound,ls='--',c='gray'); ax.set(title=f'{scale} {key} {split}: {title}',xlabel='Lag (minutes)')
    fig.savefig(out/'residual_diagnostics.png',dpi=160); plt.close(fig)
    fig,ax=plt.subplots(figsize=(10,5),layout='constrained'); a=pd.DataFrame(all_rows['validation_metrics']); a=a[(a.horizon==15)&((a.scale=='baseline')|a.apply(lambda r:r.scale in summaries and r.model==summaries[r.scale]['training_representative'],axis=1))].sort_values('RMSE',ascending=False); ax.barh(a.scale+': '+a.model,a.RMSE); ax.set(title='Training-screened representatives: Day 4 15-minute RMSE',xlabel='RMSE (tokens/minute)'); fig.savefig(out/'validation_rmse.png',dpi=160); plt.close(fig)
    # Compact report figures; H marker denotes screened order, not a unique cutoff.
    key,e,alpha,u=diagnostic['raw']; row=comp[(comp.scale=='raw') & (comp.model==key)].iloc[0]
    order=next(o for o in orders if 'BJ'+str(o).replace(' ','')==key)
    ga,ha,_,_,_=figs['raw']
    fig,axs=plt.subplots(1,2,figsize=(12,5.5),layout='constrained')
    for ax,a,title in zip(axs,(ga,ha),('G-GPAC: transfer dynamics','H-GPAC: noise dynamics')):
        im=ax.imshow(a,cmap='RdBu_r',vmin=-1,vmax=1,aspect='auto')
        ax.set(xticks=range(7),xticklabels=range(1,8),yticks=range(8),xlabel='k (denominator column)',ylabel='j (row)',title=title)
        for i in range(8):
            for j in range(7):
                ax.text(j,i,f'{a[i,j]:.2f}' if np.isfinite(a[i,j]) else 'NA',ha='center',va='center',fontsize=8,color='white' if abs(a[i,j])>.65 else 'black')
    if order[:3]==(0,0,0):
        axs[0].add_patch(Rectangle((-.5,-.5),7,1,fill=False,edgecolor='#16803d',lw=2.5))
        axs[0].set_title('G-GPAC: near-zero row 0; static gain')
    if 1<=order[3]<=7 and order[4]<=7:
        axs[1].add_patch(Rectangle((order[3]-1.5,order[4]-.5),1,1,fill=False,edgecolor='#e69500',lw=3))
    axs[1].set_title(f'H-GPAC: screened ARMA({order[3]},{order[4]}) order')
    fig.colorbar(im,ax=axs,label='Coefficient (color clipped)')
    fig.suptitle(f'Raw differences: {key} — H marker is not a unique GPAC cutoff')
    fig.savefig(out/'gpac_selected_raw.png',dpi=180); plt.close(fig)
    fig,axs=plt.subplots(2,2,figsize=(12,7),layout='constrained')
    for j,(split,sl) in enumerate([('fit',slice(BURN,cut)),('validation',slice(cut,None))]):
        r=acf(e[sl],120); cc=ccf(e[sl],alpha[sl],120); bound=1.96/np.sqrt(len(e[sl]))
        for ax,lag,val,title in [(axs[j,0],np.arange(1,121),r[1:],'Conditional innovation ACF'),(axs[j,1],np.arange(-120,121),cc,'Prewhitened input–innovation CCF')]:
            ax.stem(lag,val,markerfmt='.',basefmt=' '); ax.axhline(bound,ls='--',c='gray'); ax.axhline(-bound,ls='--',c='gray'); ax.set(title=f'{split}: {title}',xlabel='Lag (minutes)')
        axs[j,1].axvline(0,c='gray',lw=.8); axs[j,1].axvspan(0,120,color='gray',alpha=.07)
    fig.suptitle(f'Raw {key}: positive CCF lag means input precedes innovation; nominal bounds')
    fig.savefig(out/'residual_selected_raw.png',dpi=180); plt.close(fig)
    summaries['raw']['retained_for_comparison']=key
    summaries['raw']['one_sided_output_screen_pass']=bool(row.fit_pass and row.validation_pass)
    summaries['raw']['two_sided_S60_fit_p']=float(row.fit_S_two_sided_p_nominal_60)
    summaries['raw']['two_sided_S60_validation_p']=float(row.val_S_two_sided_p_nominal_60)
    summaries['raw']['validation_input_whiteness_p']={str(r['lag']):float(r['p']) for r in all_rows['input_whiteness'] if r['scale']=='raw' and r['split']=='validation'}
    (out/'summary.json').write_text(json.dumps(dict(input=INPUT,fit_rows=N,validation_rows=END-N,test_read=False,causality='PASS',scales=summaries,notes=['Diagnostic refinement prompted by first Day 4 results; validation is reused and not independent confirmation.','Input sparse AR lag search uses training only. BIC is comparable within a scale, not across transformations. Q/S reference p-values approximate, especially after lag selection; no proof of independence.','Conditional innovations use observed contemporaneous input; operational forecasts predict it.','Log inverse uncorrected. Raw representative retained for comparison, not an overall forecasting winner. The output screen is one-sided; two-sided S and validation input whiteness may reject.']),indent=2)); print('Causality perturbation PASS. Outputs:',out)
if __name__=='__main__': main()

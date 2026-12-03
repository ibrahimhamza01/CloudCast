"""CloudCast section 16 residual diagnostics and model simplification. Run after Scripts 10 and 11.
No Day 5 data read; no prior outputs changed. Uses saved fitted parameters and
checks their SSE. Cancellation trials are refitted on a common fitting sample.
"""
from pathlib import Path
import argparse, importlib.util, sys, json
from dataclasses import dataclass
import numpy as np
import pandas as pd
from scipy.signal import lfilter
from scipy.optimize import least_squares
from scipy.stats import chi2, norm, t as student_t
from statsmodels.stats.diagnostic import acorr_ljungbox
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt

N=4320; END=5760; S=1440; HS=(1,15,30,60); LAGS=(20,60,120)
TARGET='total_generated_tokens'; INPUT='conversation_request_count'
ROOT=Path(__file__).resolve().parent.parent

def load_module(name,path):
    spec=importlib.util.spec_from_file_location(name,path)
    mod=importlib.util.module_from_spec(spec); sys.modules[name]=mod; spec.loader.exec_module(mod)
    return mod

def whiteness(e,k):
    tab=acorr_ljungbox(e,lags=list(LAGS),model_df=k,boxpierce=True,return_df=True)
    return [dict(lag=int(i),n=len(e),df=int(i)-k,Q=r.bp_stat,Q_p=r.bp_pvalue,Ljung_Box=r.lb_stat,LB_p=r.lb_pvalue) for i,r in tab.iterrows()]

def error_stats(e,h=1):
    e=np.asarray(e,float); n=len(e); m=e.mean(); z=e-m
    L=min(n-1,max(60,h-1)); lr=z@z/n
    for k in range(1,L+1): lr+=2*(1-k/(L+1))*(z[k:]@z[:-k])/n
    se=np.sqrt(max(lr,0)/n); p=2*norm.sf(abs(m/se)) if se>0 else (1. if m==0 else 0.)
    return dict(n=n,mean=m,variance=e.var(ddof=1),MSE=np.mean(e**2),RMSE=np.sqrt(np.mean(e**2)),MAE=np.mean(abs(e)),HAC_lags=L,HAC_mean_SE=se,HAC_mean_p=p,mean_CI_low=m-1.96*se,mean_CI_high=m+1.96*se)

def root_pairs(a,c):
    # np.roots of ascending-lag coefficient list yields roots in z-plane,
    # i.e. reciprocal lag-polynomial roots. Trim exact trailing zeros first.
    a=np.trim_zeros(a,'b'); c=np.trim_zeros(c,'b')
    p=np.roots(a); z=np.roots(c)
    if not len(p) or not len(z): return p,z,None
    ij=np.unravel_index(np.argmin(abs(p[:,None]-z[None,:])),(len(p),len(z)))
    return p,z,(p[ij[0]],z[ij[1]],float(abs(p[ij[0]]-z[ij[1]])))

def cov_from_jac(J,e):
    n,k=J.shape; rank=np.linalg.matrix_rank(J)
    if not k: return np.empty((0,0)),True
    if rank<k: return np.full((k,k),np.nan),False
    _,sv,vt=np.linalg.svd(J,full_matrices=False)
    return (vt.T*((e@e/(n-k))/sv**2))@vt, bool(sv[0]/sv[-1]<1e6)

def self_test():
    rng=np.random.default_rng(4242); x=rng.normal(size=5000)
    assert abs(error_stats(x)['MSE']-((len(x)-1)/len(x)*x.var(ddof=1)+x.mean()**2))<1e-12
    p,z,pair=root_pairs([1,-.4],[1,-.4]); assert pair[2]<1e-12
    np.testing.assert_allclose(lfilter([1,-.4],[1,-.4],x),x)
    assert root_pairs([1,-.1],[1,-.8])[2][2]>.1
    e=lfilter([1],[1,-.8],x); assert whiteness(e,0)[0]['Q_p']<1e-10
    r=whiteness(x,0)[0]; ac=np.array([(x[k:]-x.mean())@(x[:-k]-x.mean())/sum((x-x.mean())**2) for k in range(1,21)])
    np.testing.assert_allclose(r['Q'],len(x)*sum(ac**2),rtol=1e-12)
    assert abs(r['Q_p']-chi2.sf(r['Q'],20))<1e-12
    J=rng.normal(size=(100,3)); e=rng.normal(size=100); cov,ok=cov_from_jac(J,e)
    np.testing.assert_allclose(cov,(e@e/97)*np.linalg.inv(J.T@J)); assert ok
    print('Self-test PASS: chi-square Q, variance identity, covariance, pole-zero convention/cancellation')

def main():
    parser=argparse.ArgumentParser(description=__doc__); parser.add_argument('--root',type=Path,default=ROOT); parser.add_argument('--self-test',action='store_true'); args=parser.parse_args(); self_test()
    if args.self_test:return
    root=args.root.resolve(); out=root/'outputs/residual_diagnostics'; out.mkdir(parents=True,exist_ok=True)
    lm=load_module('cloudcast_lm10',root/'scripts/10_lm_estimation.py'); bj=load_module('cloudcast_bj11',root/'scripts/11_box_jenkins.py')
    lp=root/'outputs/lm_estimation'; bp=root/'outputs/box_jenkins'
    df=pd.read_csv(root/'data/processed/azure_llm_one_minute.csv',usecols=['minute',TARGET,INPUT],nrows=END)
    ts=pd.to_datetime(df.minute,utc=True); levels=df[TARGET].to_numpy(float); inputs=df[INPUT].to_numpy(float)
    if len(df)!=END or not ts.diff().dropna().eq(pd.Timedelta(minutes=1)).all() or ts.iloc[0]!=ts.iloc[0].normalize() or not np.isfinite(df[[TARGET,INPUT]]).all().all() or (df[[TARGET,INPUT]]<0).any().any(): raise ValueError('Expected 5760 complete valid minute observations')
    pe=pd.read_csv(lp/'parameter_estimates.csv'); fd=pd.read_csv(lp/'fit_diagnostics.csv'); pc=pd.read_csv(lp/'parameter_covariance.csv')
    bs=json.loads((bp/'summary.json').read_text(encoding='utf-8'))['scales']['raw']; bkey=bs['retained_for_comparison']; order=tuple(map(int,bkey[3:-1].split(',')))
    if order!=(0,0,0,5,1): raise ValueError(f'Expected retained BJ(0,0,0,5,1), got {bkey}; review selection before proceeding')
    bpe=pd.read_csv(bp/'parameter_estimates.csv'); bfd=pd.read_csv(bp/'fit_diagnostics.csv'); bpc=pd.read_csv(bp/'parameter_covariance.csv')
    rows={n:[] for n in ['whiteness_tests','error_variance_bias','parameter_covariance','parameter_intervals','innovation_statistics','pole_zero_pairs','simplification_comparison','validation_forecasts','bj_input_tests','variance_ratios','cancellation_polynomials']}
    cache={}; pole_cache={}; innovation_cache={}
    def add(table,meta,records):rows[table].extend(dict(**meta,**r) for r in records)
    def param(meta,names,b,cov,n,ok):
        se=np.sqrt(np.diag(cov)); crit=student_t.ppf(.975,n-len(b)); lo=b-crit*se; hi=b+crit*se
        add('parameter_intervals',meta,[dict(parameter=a,estimate=b[i],std_error=se[i],CI_low=lo[i],CI_high=hi[i],zero_in_CI=bool(lo[i]<=0<=hi[i]),CI_reliable_local=ok) for i,a in enumerate(names)])
        add('parameter_covariance',meta,[dict(parameter_i=a,parameter_j=d,covariance=cov[i,j]) for i,a in enumerate(names) for j,d in enumerate(names)])
    def innovation(meta,e,start,k,unit,ok):
        n=len(e); innovation_cache[(meta['scale'],meta['model'],meta['variant'])]=(np.asarray(e).copy(),unit); add('innovation_statistics',meta,[dict(n=n,first_minute=ts.iloc[start],last_minute=ts.iloc[N-1],unit=unit,SSE=e@e,estimated_error_variance=e@e/(n-k),conditional_BIC=n*np.log(e@e/n)+k*np.log(n),CI_reliable_local=ok,mean=e.mean(),sample_variance=e.var(ddof=1))]); add('whiteness_tests',meta,[dict(series='training_innovations',unit=unit,**r) for r in whiteness(e,k)])
    def forecasts(meta,train_start,train_pred,pathfun,k,cond=None):
        e=levels[train_start:N]-train_pred; cache[(meta['scale'],meta['model'],meta['variant'])]=(e,None)
        add('error_variance_bias',meta,[dict(series='training_one_step_fitted',horizon=1,unit='tokens/minute',**error_stats(e))])
        if cond is not None:add('error_variance_bias',meta,[dict(series='training_conditional_one_step',horizon=1,unit='tokens/minute',**error_stats(cond))])
        origins=np.arange(N-1,END-1); paths=pathfun(origins,60)
        for h in HS:
            o=origins[:END-N-h+1]; t=o+h; pred=paths[h-1,:len(o)]; er=levels[t]-pred
            if not np.isfinite(pred).all():raise ValueError(f'Nonfinite forecasts {meta}')
            add('error_variance_bias',meta,[dict(series='validation_operational',horizon=h,unit='tokens/minute',**error_stats(er,h))]); add('variance_ratios',meta,[dict(horizon=h,training_one_step_variance=e.var(ddof=1),validation_variance=er.var(ddof=1),ratio=er.var(ddof=1)/e.var(ddof=1),matched_horizon=(h==1))])
            add('validation_forecasts',meta,[dict(horizon=h,origin_minute=ts.iloc[i],target_minute=ts.iloc[j],actual=levels[j],prediction=v) for i,j,v in zip(o,t,pred)])
            if h==1:
                cache[(meta['scale'],meta['model'],meta['variant'])]=(e,er); add('whiteness_tests',meta,[dict(series='validation_operational_one_step',unit='tokens/minute',**r) for r in whiteness(er,0)])
        return e,paths
    def record_cancel(meta,trial,factor,A,C,ar,ma):
        add('cancellation_polynomials',meta,[dict(trial=trial['model'],factor=factor,constrained_denominator=json.dumps(list(map(float,A))),constrained_numerator=json.dumps(list(map(float,C))),reduced_denominator=json.dumps(list(map(float,ar))),reduced_numerator=json.dumps(list(map(float,ma))))])
    def pairs(meta,a,c,factor='stationary'):
        p,z,pair=root_pairs(a,c); pole_cache[(meta['scale'],meta['model'],meta['variant'],factor)]=(p,z)
        d=dict(factor=factor,pole_count=len(p),zero_count=len(z),pole_real=np.nan,pole_imag=np.nan,zero_real=np.nan,zero_imag=np.nan,distance=np.nan,near_pair=False)
        if pair:
            aa,bb,dist=pair; d.update(pole_real=aa.real,pole_imag=aa.imag,zero_real=bb.real,zero_imag=bb.imag,distance=dist,near_pair=dist<=.10)
        add('pole_zero_pairs',meta,[d]); return pair
    def original_cov(tab,scale,key,names,cols):
        sub=tab[(tab.scale==scale)&(tab.model==key)]; return sub.pivot(index=cols[0],columns=cols[1],values='covariance').loc[list(names),list(names)].to_numpy(float)
    def uni(meta,spec,b,start,cov,ok,check=None):
        x,z=lm.transform(levels,meta['scale'],spec); e=lm.innovations(spec,z,b); et=e[start-spec.offset:N-spec.offset]; k=len(b)
        if check is not None:np.testing.assert_allclose(et@et,check,rtol=2e-8,atol=1e-8)
        unit='log1p difference' if meta['scale']=='log' else 'tokens/minute'
        innovation(meta,et,start,k,unit,ok);param(meta,spec.names,b,cov,len(et),ok)
        native_pred=x[start:N]-et; tp=np.expm1(native_pred) if meta['scale']=='log' else native_pred
        f=lambda o,h:lm.forecast_paths(spec,x,z,b,o,h,meta['scale']); forecasts(meta,start,tp,f,k)
        # Validate reconstructed fitted one-step innovations against forecast function.
        o=np.arange(max(start,2*spec.s+2) if spec.D else max(start,spec.s+2) if spec.P or spec.Q else start,N)-1
        if len(o):np.testing.assert_allclose(f(o,1)[0],tp[o+1-start],rtol=1e-9,atol=1e-6)
        o=N+200; changed=levels.copy();changed[o+1:]*=1.5;xx,zz=lm.transform(changed,meta['scale'],spec);np.testing.assert_allclose(f([o],15),lm.forecast_paths(spec,xx,zz,b,[o],15,meta['scale']),rtol=1e-10,atol=1e-6)
        return x,z,e
    def compare(meta,trial,parent_e,trial_e,near,valid,reason):
        n=len(parent_e); assert len(trial_e)==n
        a=parent_e@parent_e; b=trial_e@trial_e
        kp=sum(1 for r in rows['parameter_intervals'] if all(r[k]==v for k,v in meta.items())); kt=sum(1 for r in rows['parameter_intervals'] if all(r[k]==v for k,v in trial.items()))
        delta=n*np.log(b/a)+(kt-kp)*np.log(n)
        def get(tab,m):return [r for r in rows[tab] if all(r[k]==v for k,v in m.items())]
        pp=next(r for r in get('error_variance_bias',meta) if r['series']=='validation_operational' and r['horizon']==15)['RMSE']; tt=next(r for r in get('error_variance_bias',trial) if r['series']=='validation_operational' and r['horizon']==15)['RMSE']
        q0=min(r['LB_p'] for r in get('whiteness_tests',meta) if r['series']=='training_innovations'); q1=min(r['LB_p'] for r in get('whiteness_tests',trial) if r['series']=='training_innovations')
        # Conservative screen: a close pair, stable reliable fit, lower common-sample BIC,
        # no meaningful 15-min validation loss, no new whiteness rejection.
        accepted=bool(near and valid and delta<0 and tt<=1.01*pp and (q1>=.05 or q1>=q0))
        add('simplification_comparison',meta,[dict(trial=trial['model'],trial_variant=trial['variant'],reason=reason,near_pair=near,fit_reliable=valid,n_common=n,parent_SSE=a,trial_SSE=b,delta_BIC=delta,parent_RMSE15=pp,trial_RMSE15=tt,parent_min_LB_p=q0,trial_min_LB_p=q1,accept_cancellation=accepted)])
    @dataclass(frozen=True)
    class CommonSpec(lm.Spec):
        common_burn:int=60
        @property
        def burn(self):return self.common_burn
    for scale in ('raw','log'):
        for spec in lm.SPECS:
            key=spec.label; sub=pe[(pe.scale==scale)&(pe.model==key)].set_index('parameter').loc[list(spec.names)]; b=sub.estimate.to_numpy(float); d=fd[(fd.scale==scale)&(fd.model==key)].iloc[0]; cov=original_cov(pc,scale,key,spec.names,('parameter_i','parameter_j')); np.testing.assert_allclose(np.sqrt(np.diag(cov)),sub.std_error,rtol=1e-8)
            meta=dict(scale=scale,model=key,variant='original'); start=spec.offset+spec.burn
            x,z,e=uni(meta,spec,b,start,cov,bool(d.CI_reliable_local),d.SSE); parent=e[start-spec.offset:N-spec.offset]
            pars=dict(zip(spec.names,b)); a=np.array([1.,-pars['phi1']]) if spec.p else np.ones(1); c=np.array([1.,pars['theta1']]); pair=pairs(meta,a,c,'nonseasonal stationary')
            # Unit-root cancellation is distinct from cancellation of stationary factors.
            pairs(meta,[1.,-1.],c,'nonseasonal integration (not automatically removable)')
            if spec.P:pairs(meta,[1.,-pars['Phi1']],[1.],'seasonal factors in w=z^1440')
            if spec.Q:spair=pairs(meta,[1.,-1.],[1.,pars['Theta1']],'seasonal integration in w=z^1440')
            if spec.p:
                trial=dict(scale=scale,model='ARIMA(0,1,0)',variant='ARMA pair cancellation trial'); ss=CommonSpec(q=0,common_burn=start-1); bb=np.empty(0); _,_,ee=uni(trial,ss,bb,start,np.empty((0,0)),True); compare(meta,trial,parent,ee[start-1:N-1],pair[2]<=.10,True,'Constrain equal AR/MA factor and cancel both; random-walk sensitivity'); record_cancel(meta,trial,'stationary ARMA',a,a,[1.],[1.])
            if spec.Q:
                trial=dict(scale=scale,model='ARIMA(0,1,1)',variant='seasonal pair cancellation trial'); ss=CommonSpec(common_burn=start-1); _,zz=lm.transform(levels,scale,ss); ft=min((lm.lm(ss,zz[:N-1],v) for v in lm.starts(ss)),key=lambda r:r['SSE']); pp,cc,st,_=lm.inference(ss,zz[:N-1],ft); _,_,ee=uni(trial,ss,ft['b'],start,cc,st['CI_reliable_local']); compare(meta,trial,parent,ee[start-1:N-1],spair[2]<=.10,st['CI_reliable_local'],'Constrain seasonal MA to -1 and cancel seasonal difference; refit remaining MA on common dates'); record_cancel(meta,trial,'seasonal w=z^1440',[1.,-1.],[1.,-1.],[1.],[1.])
    # Retained BJ model: conditional innovations use observed inputs; operational forecasts do not.
    xm,xs,ym,ys=(bs[k] for k in ('input_mean','input_std','output_mean','output_std'))
    np.testing.assert_allclose([np.diff(inputs)[:N-1].mean(),np.diff(inputs)[:N-1].std(),np.diff(levels)[:N-1].mean(),np.diff(levels)[:N-1].std()],[xm,xs,ym,ys],rtol=1e-9,atol=1e-9)
    u=(np.diff(inputs)-xm)/xs; y=(np.diff(levels)-ym)/ys; ap=np.array(bs['input_AR']); am=np.array(bs['input_MA']); alpha=lfilter(ap,am,u); cut=N-1; burn=bj.BURN; start=burn+1
    sub=bpe[(bpe.scale=='raw')&(bpe.model==bkey)].set_index('parameter').loc[bj.names(order)]; b=sub.estimate.to_numpy(float); cov=original_cov(bpc,'raw',bkey,bj.names(order),('parameter','parameter2')); d=bfd[(bfd.scale=='raw')&(bfd.model==bkey)].iloc[0]; np.testing.assert_allclose(np.sqrt(np.diag(cov)),sub.std_error,rtol=1e-8); pol=bj.from_physical(b,order)
    for a,b0 in zip(pol,bs['polynomials'][bkey]):np.testing.assert_allclose(a,b0,rtol=1e-9,atol=1e-9)
    def bj_eval(meta,order,pol,b,cov,ok,check=None):
        e=bj.filt(y,u,pol)[2]; et=e[burn:cut]
        if check is not None:np.testing.assert_allclose(et@et,check,rtol=1e-8)
        innovation(meta,et,start,len(b),'standardized first difference',ok); param(meta,bj.names(order),b,cov,len(et),ok)
        # Use noise parameter count for course-style Q degrees of freedom, same as Script 11.
        for r in rows['whiteness_tests']:
            if all(r[k]==v for k,v in meta.items()) and r['series']=='training_innovations':
                r.update(next(q for q in whiteness(et,order[3]+order[4]) if q['lag']==r['lag']))
        for split,sl in [('fit',slice(burn,cut)),('validation',slice(cut,None))]:add('bj_input_tests',meta,bj.q_s(e[sl],alpha[sl],order,split))
        def f(o,h):return levels[o][None,:]+np.cumsum(bj.predict(y,u,pol,ap,o-1,maxh=h,am=am)*ys+ym,axis=0)
        tp=f(np.arange(start,N)-1,1)[0]; forecasts(meta,start,tp,f,len(b),et*ys)
        add('error_variance_bias',meta,[dict(series='validation_conditional_one_step',horizon=1,unit='tokens/minute',**error_stats(e[cut:]*ys))])
        o=N+200; yy=y.copy();uu=u.copy();yy[o:]+=10;uu[o:]-=10;np.testing.assert_allclose(bj.predict(y,u,pol,ap,[o-1],maxh=15,am=am),bj.predict(yy,uu,pol,ap,[o-1],maxh=15,am=am),rtol=1e-10,atol=1e-8)
        return et
    meta=dict(scale='raw',model=bkey,variant='original'); parent=bj_eval(meta,order,pol,b,cov,bool(d.reliable),d.SSE); pair=pairs(meta,pol[3],pol[2],'noise H'); pairs(meta,pol[1],pol[0],'input G')
    # Actual polynomial division removes a real noise pole and the MA zero.
    # If they do not coincide this is only a constrained lower-order trial.
    p=np.roots(pol[3]); z=np.roots(pol[2]); real=p[np.abs(p.imag)<1e-7].real
    if len(real) and len(z)==1 and abs(z[0].imag)<1e-7:
        pole=real[np.argmin(abs(real-z[0].real))]; zero=z[0].real
        q,rem=np.polynomial.polynomial.polydiv(pol[3],[1.,-pole]); np.testing.assert_allclose(rem,0,atol=1e-7)
        trial_order=(0,0,0,4,0); trial=dict(scale='raw',model='BJ(0,0,0,4,0)',variant='noise pair cancellation trial')
        # After division, fit the reduced model with the same stable LM implementation.
        record_cancel(meta,trial,'noise H',pol[3],[1.,-pole],q,[1.]); rr=bj.fit(y[:cut],u[:cut],trial_order); ee=bj_eval(trial,trial_order,rr['polys'],rr['p'],rr['cov'],rr['reliable']); compare(meta,trial,parent,ee,abs(pole-zero)<=.10,rr['reliable'],f'Noise polynomial division by real pole {pole:.6g} and zero {zero:.6g}; refit reduced AR(4) noise')
    else: add('simplification_comparison',meta,[dict(trial='none',reason='No real pole available to pair with single real MA zero',accept_cancellation=False)])
    # Separate non-significant-lag pruning, not a pole-zero cancellation.
    # D(q)=1+d1*q+d5*q^5, retain b0,c1,d1,d5. Direct physical LM; stability verified after fit.
    trial=dict(scale='raw',model='BJ sparse D(1,5), C(1)',variant='coefficient pruning trial'); idx=[0,1,2,6]
    def expand(v):
        a=np.zeros(7);a[idx]=v;return a
    def fun(v):return bj.filt(y[:cut],u[:cut],bj.from_physical(expand(v),order))[2][burn:]
    def safe_fun(v):
        a=expand(v)
        if abs(a[1])>=.999 or np.max(abs(np.roots(np.r_[1.,a[2:]])))>=.999:return np.full(cut-burn,1e6+np.linalg.norm(v))
        return fun(v)
    r=least_squares(safe_fun,b[idx],method='lm',max_nfev=200); v=expand(r.x); pol2=bj.from_physical(v,order); ee=fun(r.x); J=bj.jac(fun,r.x); cc,ok=cov_from_jac(J,ee); ok=bool(ok and r.success and abs(v[1])<.999 and np.max(abs(np.roots(pol2[3])))<.999)
    if ok:
        innovation(trial,ee,start,4,'standardized first difference',ok);
        for row in rows['whiteness_tests']:
            if all(row[k]==v for k,v in trial.items()) and row['series']=='training_innovations':row.update(next(q for q in whiteness(ee,3) if q['lag']==row['lag']))
        param(trial,['b0','c1','d1','d5'],r.x,cc,len(ee),ok)
        ef=bj.filt(y,u,pol2)[2]
        for split,sl in [('fit',slice(burn,cut)),('validation',slice(cut,None))]:add('bj_input_tests',trial,bj.q_s(ef[sl],alpha[sl],(0,0,0,2,1),split))
        def f(o,h):return levels[o][None,:]+np.cumsum(bj.predict(y,u,pol2,ap,o-1,maxh=h,am=am)*ys+ym,axis=0)
        forecasts(trial,start,f(np.arange(start,N)-1,1)[0],f,4,ee*ys); add('error_variance_bias',trial,[dict(series='validation_conditional_one_step',horizon=1,unit='tokens/minute',**error_stats(ef[cut:]*ys))]); compare(meta,trial,parent,ee,False,ok,'Non-significant coefficient pruning only; not pole-zero cancellation')
        rr=rows['simplification_comparison'][-1]; st=[q for q in rows['bj_input_tests'] if all(q[k]==v for k,v in trial.items())]; rr['recommend_pruning']=bool(rr['delta_BIC']<0 and rr['trial_RMSE15']<=1.01*rr['parent_RMSE15'] and all(min(q['Q_p'],q['LB_p'],q['S_p'])>=.05 for q in st)); rr['pruning_one_sided_screen_pass']=bool(all(min(q['Q_p'],q['LB_p'],q['S_p'])>=.05 for q in st)); rr['pruning_two_sided_screen_pass']=bool(all(q['S_two_sided_p_nominal']>=.05 for q in st))
    else:add('simplification_comparison',meta,[dict(trial=trial['model'],reason='Sparse coefficient-pruning fit unstable or unreliable; not retained',accept_cancellation=False)])
    # Saved forecast audit against the previous stages (original candidates only).
    forecasts_df=pd.DataFrame(rows['validation_forecasts']); a=pd.read_csv(lp/'validation_forecasts.csv'); a=a[(a.scale!='baseline')&(a.protocol=='rolling')]; old=a[['scale','model','horizon','origin_minute','target_minute','actual','prediction']]; new=forecasts_df[(forecasts_df.variant=='original')&~forecasts_df.model.str.startswith('BJ')]
    def audit(a,b):
        keys=['scale','model','horizon','origin_minute','target_minute']; a=a.copy();b=b.copy()
        for d in (a,b):
            for k in keys[-2:]:d[k]=pd.to_datetime(d[k],utc=True)
        m=a.merge(b,on=keys,validate='one_to_one',suffixes=('_old','_new')); assert len(m)==len(a)==len(b)
        for c in ['actual','prediction']:np.testing.assert_allclose(m[c+'_old'],m[c+'_new'],rtol=1e-9,atol=1e-6)
    audit(old,new); a=pd.read_csv(bp/'validation_forecasts.csv'); a=a[(a.scale=='raw')&(a.model==bkey)].rename(columns={'forecast':'prediction'}); audit(a,forecasts_df[(forecasts_df.variant=='original')&(forecasts_df.model==bkey)])
    # Final intervals for retained originals and any accepted cancellation (no Day 5 tuning).
    comp=pd.DataFrame(rows['simplification_comparison']); accepted=comp[comp.accept_cancellation==True]; final=pd.DataFrame(rows['parameter_intervals']); original=final[final.variant=='original'].copy(); keep=[]
    for (sc,mo),g in original.groupby(['scale','model'],sort=False):
        a=accepted[(accepted.scale==sc)&(accepted.model==mo)]
        if len(a):
            rr=a.iloc[0]; gg=final[(final.scale==sc)&(final.model==rr.trial)&(final.variant==rr.trial_variant)].copy(); gg['parent_model']=mo
            if gg.empty:keep.append(pd.DataFrame([dict(scale=sc,model=rr.trial,variant=rr.trial_variant,parent_model=mo,parameter='none (no estimated dynamic coefficients)')]))
            else:keep.append(gg)
        else:g=g.copy();g['parent_model']=mo;keep.append(g)
    pd.concat(keep,ignore_index=True).to_csv(out/'retained_parameter_intervals.csv',index=False)
    for name,r in rows.items():pd.DataFrame(r).to_csv(out/f'{name}.csv',index=False)
    # Plot the same training innovations and validation operational errors tested for whiteness.
    orig=[(k,v) for k,v in cache.items() if k[2]=='original']
    wanted=[('raw','ARIMA(1,1,1)'),('raw','SARIMA(0,1,1)(1,0,0)[1440]'),('log','SARIMA(0,1,1)(0,1,1)[1440]'),('raw',bkey)]
    shown=[(key,cache[(*key,'original')][1]) for key in wanted]
    fig,axs=plt.subplots(len(shown),2,figsize=(12,2.5*len(shown)),layout='constrained')
    for i,(key,er) in enumerate(shown):
        e,unit=innovation_cache[(*key,'original')]
        for ax,arr,title in zip(axs[i],(e,er),(f'training innovations ({unit})','validation operational errors')):
            r=bj.acf(arr,120);ax.stem(np.arange(1,121),r[1:],markerfmt='.',basefmt=' ');bd=1.96/np.sqrt(len(arr));ax.axhline(bd,c='gray',ls='--');ax.axhline(-bd,c='gray',ls='--');ax.set(title=f'{key[0]} {key[1]} — {title}',xlabel='Lag (minutes)',ylabel='ACF')
    fig.savefig(out/'residual_acf.png',dpi=140);plt.close(fig)
    fig,axs=plt.subplots(2,3,figsize=(12,8),layout='constrained'); selections=[(k,v) for k,v in pole_cache.items() if (k[3]=='nonseasonal stationary' and 'ARIMA(1,1,1)'==k[1]) or k[3]=='noise H' or k[3]=='seasonal integration in w=z^1440']
    for ax,(key,(p,z)) in zip(axs.flat,selections):
        ax.add_patch(plt.Circle((0,0),1,fill=False,ls='--',color='gray'));ax.scatter(p.real,p.imag,marker='x',label='Poles');ax.scatter(z.real,z.imag,facecolors='none',edgecolors='tab:orange',label='Zeros');ax.axhline(0,c='gray',lw=.5);ax.axvline(0,c='gray',lw=.5);ax.set(xlim=(-1.15,1.15),ylim=(-1.15,1.15),aspect='equal',title=f'{key[0]} {key[1]}\n{key[3]}',xlabel='Real',ylabel='Imaginary');ax.legend(fontsize=7)
    for ax in list(axs.flat)[len(selections):]:ax.axis('off')
    fig.savefig(out/'pole_zero.png',dpi=160);plt.close(fig)
    vv=pd.DataFrame(rows['variance_ratios']); vv=vv[(vv.variant=='original')&(vv.horizon==1)];fig,ax=plt.subplots(figsize=(10,5),layout='constrained'); labels=vv.scale+': '+vv.model; xx=np.arange(len(vv));ax.bar(xx-.18,vv.training_one_step_variance/1e6,.36,label='Training fitted');ax.bar(xx+.18,vv.validation_variance/1e6,.36,label='Validation forecast');ax.set(xticks=xx,xticklabels=labels,ylabel='Variance (million squared tokens/minute)',title='One-step error variance on the original scale');plt.setp(ax.get_xticklabels(),rotation=35,ha='right');ax.legend();fig.savefig(out/'variance_comparison.png',dpi=160);plt.close(fig)
    (out/'summary.json').write_text(json.dumps(dict(fit_rows=N,validation_rows=END-N,test_read=False,original_models=len(orig),cancellations_accepted=len(accepted),saved_forecast_audit='PASS',causality_check='PASS',notes=['Parameter covariance and intervals are conditional local estimates, not proof of parameter unbiasedness.','Mean error HAC test is approximate; no proof of unbiased estimator.','One-step variance ratios are matched horizon, not necessarily identical workload regimes; multi-step ratios descriptive only.','BJ conditional errors use observed input, operational forecasts predict input.','Near-pair threshold 0.10 in reciprocal-root plane or seasonal factor plane is heuristic; seasonal phase roots are not treated as close solely due to long period.','Day 4 reused; Day 5 not read. Coefficient pruning recommendation is separate from accepted cancellation and is not automatically adopted.']),indent=2),encoding='utf-8')
    print('\nSAVED FORECAST AUDIT PASS; FORECAST CAUSALITY PASS\n');print('INNOVATION STATISTICS\n',pd.DataFrame(rows['innovation_statistics']).to_string(index=False));print('\nWHITENESS\n',pd.DataFrame(rows['whiteness_tests']).query('variant=="original"').to_string(index=False));print('\nONE-STEP VARIANCE AND BIAS\n',pd.DataFrame(rows['error_variance_bias']).query('horizon==1 and variant=="original"').to_string(index=False));print('\nSIMPLIFICATION\n',comp.to_string(index=False));print('\nRETAINED INTERVALS\n',pd.concat(keep,ignore_index=True).to_string(index=False));print('\nOutputs:',out)

if __name__=='__main__':main()

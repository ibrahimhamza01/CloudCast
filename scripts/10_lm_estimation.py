"""CloudCast Section 14: explicit Levenberg-Marquardt parameter estimation.
Run from project root: python scripts/10_lm_estimation.py
Fits Days 1-3; validates Day 4 only; never reads Day 5.
Conditional sum of squared innovations, zero presample innovations, no drift.
ARMA on differenced data and the corresponding integrated model share estimates.
"""
from __future__ import annotations
import argparse
import json
from dataclasses import dataclass
from pathlib import Path
import numpy as np
import pandas as pd
from scipy.signal import lfilter
from scipy.stats import t as student_t
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt

S = 1440
N_FIT = 3*S
N_READ = 4*S
HORIZONS = (1, 15, 30, 60)
BOUND = .999
TARGET = 'total_generated_tokens'

@dataclass(frozen=True)
class Spec:
    p: int = 0
    q: int = 1
    P: int = 0
    D: int = 0
    Q: int = 0
    s: int = S
    @property
    def names(self):
        return tuple(n for n, flag in [('phi1', self.p), ('theta1', self.q), ('Phi1', self.P), ('Theta1', self.Q)] if flag)
    @property
    def label(self):
        if self.P or self.D or self.Q:
            return f'SARIMA({self.p},1,{self.q})({self.P},{self.D},{self.Q})[{self.s}]'
        return f'ARIMA({self.p},1,{self.q})'
    @property
    def burn(self):
        return max(60, self.s if self.P or self.Q else 0)
    @property
    def offset(self):
        return 1+self.D*self.s

SPECS = (Spec(), Spec(p=1), Spec(P=1), Spec(D=1,Q=1))


def polynomials(spec, b):
    """A(B)=phi(B)Phi(B^s), C(B)=theta(B)Theta(B^s).
    Return factors, products and exact derivatives of products."""
    par = dict(zip(spec.names, b))
    a = np.array([1., -par['phi1']]) if spec.p else np.ones(1)
    c = np.array([1., par['theta1']]) if spec.q else np.ones(1)
    aa = np.r_[1., np.zeros(spec.s-1), -par['Phi1']] if spec.P else np.ones(1)
    cc = np.r_[1., np.zeros(spec.s-1), par['Theta1']] if spec.Q else np.ones(1)
    A, C = np.convolve(a, aa), np.convolve(c, cc)
    deriv = {}
    if spec.p: deriv['phi1'] = (np.convolve([0.,-1.],aa), np.zeros(1))
    if spec.q: deriv['theta1'] = (np.zeros(1), np.convolve([0.,1.],cc))
    if spec.P: deriv['Phi1'] = (np.convolve(a,np.r_[np.zeros(spec.s),-1.]), np.zeros(1))
    if spec.Q: deriv['Theta1'] = (np.zeros(1), np.convolve(c,np.r_[np.zeros(spec.s),1.]))
    return A, C, c, cc, deriv


def apply_poly(poly, x):
    out = np.zeros_like(x, dtype=float)
    for k in np.flatnonzero(poly):
        if k == 0: out += poly[k]*x
        elif k < len(x): out[k:] += poly[k]*x[:-k]
    return out


def inverse_ma(x, c, cc):
    # The seasonal MA inverse operates independently on each seasonal phase.
    # Block recursion avoids allocating a huge state-space covariance matrix.
    v = lfilter([1.], c, x)
    if len(cc)>1:
        s = len(cc)-1
        for start in range(s,len(v),s):
            stop=min(start+s,len(v))
            v[start:stop] -= cc[-1]*v[start-s:stop-s]
    return v


def innovations(spec, z, b, jac=False):
    A,C,c,cc,deriv = polynomials(spec,b)
    e = inverse_ma(apply_poly(A,z),c,cc)
    if not jac: return e
    # From C e = A z: C de/db = (dA/db)z - (dC/db)e.
    J = np.column_stack([inverse_ma(apply_poly(deriv[n][0],z)-apply_poly(deriv[n][1],e),c,cc) for n in spec.names])
    return e,J


def lm(spec,z,start,max_iter=160):
    """Explicit damped Gauss-Newton/LM, feasible trial steps only.
    J is derivative of residual, so update solves (J'J+mu D)delta=-J'e.
    D is diagonal curvature scaling. No optimizer used to fit actual models.
    """
    scale=float(np.std(z))
    if not np.isfinite(scale) or scale<=0: raise ValueError('Constant/invalid transformed series')
    z=z/scale
    b=np.array(start,dtype=float); mu=1e-3; history=[]; accepted=0
    e,J=innovations(spec,z,b,True); e=e[spec.burn:]; J=J[spec.burn:]; sse=float(e@e)
    history.append(dict(iteration=0,SSE=sse*scale**2,mu=mu,accepted=True,reason='initial'))
    status='max_iterations'
    for i in range(1,max_iter+1):
        G=J.T@J; g=J.T@e
        grad=float(np.max(np.abs(g))/len(e))
        if grad<1e-9:
            status='gradient_converged'; break
        diag=np.maximum(np.diag(G),1e-12)
        delta=np.linalg.solve(G+mu*np.diag(diag),-g)
        trial=b+delta
        feasible=np.all(np.abs(trial)<BOUND)
        if feasible:
            ee=innovations(spec,z,trial)[spec.burn:]; ss=float(ee@ee)
        else: ss=np.inf
        if np.isfinite(ss) and ss<sse:
            rel=(sse-ss)/max(sse,1e-15)
            b=trial; sse=ss; accepted+=1; mu=max(mu/3,1e-12)
            e,J=innovations(spec,z,b,True); e=e[spec.burn:]; J=J[spec.burn:]
            history.append(dict(iteration=i,SSE=sse*scale**2,mu=mu,accepted=True,reason='SSE decreased'))
            if rel<1e-12 and np.max(np.abs(delta))<1e-6 and grad<1e-6:
                status='step_converged'; break
        else:
            mu*=10
            history.append(dict(iteration=i,SSE=sse*scale**2,mu=mu,accepted=False,reason='SSE not decreased' if feasible else 'outside admissible region'))
            if mu>1e14:
                status='damping_limit'; break
    e,J=innovations(spec,z,b,True); e=e[spec.burn:]; J=J[spec.burn:]
    grad=float(np.max(np.abs(J.T@e))/len(e))
    near_boundary=bool(np.max(np.abs(b))>BOUND-.005)
    if near_boundary: status='near_boundary'
    elif grad<1e-6 and status in ('damping_limit','max_iterations'): status='gradient_converged'
    return dict(b=b,SSE=float(e@e)*scale**2,history=history,status=status,accepted=accepted,gradient=grad,near_boundary=near_boundary)


def starts(spec):
    seeds=[{'phi1':0.,'theta1':-.5,'Phi1':0.,'Theta1':-.4},
           {'phi1':.35,'theta1':-.75,'Phi1':.25,'Theta1':-.8},
           {'phi1':-.35,'theta1':-.2,'Phi1':-.25,'Theta1':.2},
           {'phi1':.65,'theta1':-.9,'Phi1':.05,'Theta1':-.95}]
    return [[seed[n] for n in spec.names] for seed in seeds]


def transform(y,scale,spec):
    x=np.log1p(y) if scale=='log' else np.asarray(y,float)
    z=np.diff(x)
    if spec.D: z=z[spec.s:]-z[:-spec.s]
    return x,z


def inference(spec,z,fit):
    b=fit['b']; e,J=innovations(spec,z,b,True); e=e[spec.burn:]; J=J[spec.burn:]
    n,k=J.shape; df=n-k; SSE=float(e@e); sigma2=SSE/df
    # SVD avoids squaring the numerical condition number in the inversion.
    _,sv,Vt=np.linalg.svd(J,full_matrices=False)
    rank=int(np.sum(sv>sv[0]*max(J.shape)*np.finfo(float).eps)); cond=float(sv[0]/sv[-1]) if sv[-1]>0 else np.inf
    cov=np.full((k,k),np.nan)
    if rank==k: cov=(Vt.T*(sigma2/sv**2))@Vt
    se=np.sqrt(np.diag(cov)); crit=student_t.ppf(.975,df)
    reliable=(rank==k and cond<1e6 and not fit['near_boundary'] and fit['status'] in ('gradient_converged','step_converged'))
    rows=[]
    for i,name in enumerate(spec.names):
        rows.append(dict(parameter=name,estimate=b[i],std_error=se[i],CI_low=b[i]-crit*se[i],CI_high=b[i]+crit*se[i],zero_in_CI=bool(b[i]-crit*se[i]<=0<=b[i]+crit*se[i]) if np.isfinite(se[i]) else None,CI_reliable_local=reliable))
    return rows,cov,dict(n_fit=len(z),burn_in=spec.burn,n_effective=n,df=df,SSE=SSE,error_variance=sigma2,residual_mean=float(e.mean()),residual_variance=float(e.var(ddof=1)),jacobian_rank=rank,jacobian_condition=cond,CI_reliable_local=reliable),e


def forecast_paths(spec,x,z,b,origins,max_h,scale):
    """Causal forecasts; origins index the undifferenced x. Future errors are zero.
    h<=s, so all seasonal integration terms are already observed at origin."""
    origins=np.asarray(origins,int); zi=origins-spec.offset
    if np.any(zi<0) or max_h>spec.s: raise ValueError('Invalid forecast origin or horizon')
    A,C,_,_,_=polynomials(spec,b); e=innovations(spec,z,b)
    ar=[(int(i),A[i]) for i in np.flatnonzero(A) if i>0]
    ma=[(int(i),C[i]) for i in np.flatnonzero(C) if i>0]
    paths=np.zeros((max_h+1,len(origins)))
    for j in range(1,max_h+1):
        v=np.zeros(len(origins))
        for lag,coef in ar:
            if j>lag: v-=coef*paths[j-lag]
            else:
                idx=zi+j-lag
                if np.any(idx<0): raise ValueError('Insufficient AR history')
                v-=coef*z[idx]
        for lag,coef in ma:
            if j<=lag:
                idx=zi+j-lag
                if np.any(idx<0): raise ValueError('Insufficient MA history')
                v+=coef*e[idx]
        paths[j]=v
    level=x[origins][None,:]+np.cumsum(paths[1:],axis=0)
    if spec.D:
        steps=np.arange(1,max_h+1)[:,None]
        level+=x[origins[None,:]+steps-spec.s]-x[origins-spec.s][None,:]
    return np.expm1(level) if scale=='log' else level


def metrics(y,p):
    e=y-p
    return dict(n=len(e),MAE=float(np.mean(np.abs(e))),RMSE=float(np.sqrt(np.mean(e**2))),sMAPE=float(200*np.mean(np.divide(np.abs(e),np.abs(y)+np.abs(p),out=np.zeros_like(e),where=(np.abs(y)+np.abs(p))>0))),Bias=float(np.mean(e)),negative_predictions=int(np.sum(p<0)))


def self_test():
    rng=np.random.default_rng(781)
    for spec,truth in [(Spec(s=12),[-.65]),(Spec(p=1,s=12),[.45,-.65]),(Spec(P=1,s=12),[-.6,.4]),(Spec(D=1,Q=1,s=12),[-.6,-.45])]:
        A,C,_,_,_=polynomials(spec,truth)
        z=lfilter(C,A,rng.normal(size=12000))[300:]
        e,J=innovations(spec,z,np.array(truth),True)
        assert np.allclose(e,lfilter(A,C,z),rtol=1e-9,atol=1e-9)
        for i in range(len(truth)):
            b=np.array(truth); d=np.zeros(len(b));d[i]=1e-6
            numeric=(innovations(spec,z,b+d)-innovations(spec,z,b-d))/(2e-6)
            assert np.allclose(J[:,i],numeric,rtol=1e-5,atol=1e-7)
        fit=min((lm(spec,z,b) for b in starts(spec)),key=lambda f:f['SSE'])
        assert np.max(np.abs(fit['b']-truth))<.085,(spec,fit['b'],truth)
        rows,cov,stats,_=inference(spec,z,fit)
        assert np.all(np.linalg.eigvalsh(cov)>0) and stats['CI_reliable_local']
        assert np.allclose(np.sqrt(np.diag(cov)),[r['std_error'] for r in rows])
        # Construct integrated series and check recursive forecasts vs explicit polynomial recurrence.
        x=np.cumsum(np.r_[10.,z])
        if spec.D:
            x=np.r_[np.zeros(spec.s),x];
            for i in range(spec.s,len(x)): x[i]+=x[i-spec.s]
        zz=np.diff(x); zz=zz[spec.s:]-zz[:-spec.s] if spec.D else zz
        o=len(x)-20; h=10; f=forecast_paths(spec,x,zz,fit['b'],[o],h,'raw')[:,0]
        # Independently extend the innovation sequence by zero and filter C/A.
        ei=innovations(spec,zz,fit['b']); idx=o-spec.offset
        aa,cc,_,_,_=polynomials(spec,fit['b'])
        extended=lfilter(cc,aa,np.r_[ei[:idx+1],np.zeros(h)])[-h:]
        expected=x[o]+np.cumsum(extended)
        if spec.D: expected+=x[o+np.arange(1,h+1)-spec.s]-x[o-spec.s]
        assert np.allclose(f,expected,atol=1e-7)
        xx=x.copy();xx[o+1:]+=rng.normal(size=len(xx)-o-1)*100
        z2=np.diff(xx);z2=z2[spec.s:]-z2[:-spec.s] if spec.D else z2
        assert np.allclose(f,forecast_paths(spec,xx,z2,fit['b'],[o],h,'raw')[:,0])
    print('Self-test: PASS (parameter recovery, analytic Jacobian, covariance, polynomial recursion, forecast causality)')


def main():
    root=Path(__file__).resolve().parents[1] if Path(__file__).resolve().parent.name=='scripts' else Path.cwd()
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--input-file',type=Path,default=root/'data/processed/azure_llm_one_minute.csv')
    ap.add_argument('--output-dir',type=Path,default=root/'outputs/lm_estimation')
    ap.add_argument('--self-test',action='store_true'); args=ap.parse_args()
    self_test()
    if args.self_test: return
    df=pd.read_csv(args.input_file,usecols=['minute',TARGET],nrows=N_READ)
    ts=pd.to_datetime(df.minute,utc=True,errors='raise'); y=pd.to_numeric(df[TARGET],errors='raise').to_numpy(float)
    if len(y)!=N_READ or ts.isna().any() or not ts.diff().dropna().eq(pd.Timedelta(minutes=1)).all() or ts.iloc[0]!=ts.iloc[0].normalize() or not np.isfinite(y).all() or np.any(y<0) or np.std(y)==0: raise ValueError('Expected four complete chronological days of finite nonnegative nonconstant one-minute data')
    out=args.output_dir;out.mkdir(parents=True,exist_ok=True)
    print(f'Fitting {N_FIT} observations; validation {N_READ-N_FIT}; Day 5 not loaded.\nFit through {ts.iloc[N_FIT-1]}; validation through {ts.iloc[-1]}')
    params=[]; covs=[]; fits=[]; traces=[]; multistart=[]; validation=[]; predictions=[]; resid=[]
    def score(scale,label,protocol,h,origins,targets,p):
        actual=y[targets]; row=dict(scale=scale,model=label,protocol=protocol,horizon=h,**metrics(actual,p));validation.append(row)
        predictions.extend(pd.DataFrame(dict(scale=scale,model=label,protocol=protocol,horizon=h,origin_minute=ts.iloc[origins].to_numpy(),target_minute=ts.iloc[targets].to_numpy(),actual=actual,prediction=p)).to_dict('records'))
    for scale in ('log','raw'):
        for spec in SPECS:
            x,z=transform(y,scale,spec); zfit=z[:N_FIT-spec.offset]; label=spec.label
            results=[lm(spec,zfit,b) for b in starts(spec)]
            best=min(range(len(results)),key=lambda i:results[i]['SSE']); fit=results[best]
            for i,r in enumerate(results):
                multistart.append(dict(scale=scale,model=label,start=i+1,selected=i==best,initial=json.dumps(starts(spec)[i]),estimate=json.dumps(r['b'].tolist()),SSE=r['SSE'],status=r['status'],gradient=r['gradient'],accepted_steps=r['accepted']))
            pp,cov,stats,e=inference(spec,zfit,fit)
            meta=dict(scale=scale,model=label)
            params.extend([dict(**meta,**r) for r in pp])
            for i,a in enumerate(spec.names):
                for j,b in enumerate(spec.names): covs.append(dict(**meta,parameter_i=a,parameter_j=b,covariance=cov[i,j]))
            fits.append(dict(**meta,ARMA_equivalent=f'ARMA({spec.p},{spec.q})' if not(spec.P or spec.Q or spec.D) else '',**stats,status=fit['status'],gradient=fit['gradient'],selected_start=best+1,accepted_steps=fit['accepted'],near_boundary=fit['near_boundary']))
            traces.extend(dict(**meta,**r) for r in fit['history'])
            resid.extend(pd.DataFrame(dict(**meta,minute=ts.iloc[spec.offset+spec.burn:N_FIT].to_numpy(),innovation=e)).to_dict('records'))
            origins=np.arange(N_FIT-1,N_READ-1); paths=forecast_paths(spec,x,z,fit['b'],origins,max(HORIZONS),scale)
            for h in HORIZONS:
                oo=origins[:N_READ-N_FIT-h+1];score(scale,label,'rolling',h,oo,oo+h,paths[h-1,:len(oo)])
            path=forecast_paths(spec,x,z,fit['b'],[N_FIT-1],S,scale)[:,0]
            score(scale,label,'fixed_origin',S,np.full(S,N_FIT-1),np.arange(N_FIT,N_READ),path)
            # Explicit causality check for 15-step predictions with perturbed future.
            o=N_FIT+200; yp=y.copy();yp[o+1:]*=1.5; xp,zp=transform(yp,scale,spec)
            assert np.allclose(forecast_paths(spec,x,z,fit['b'],[o],15,scale),forecast_paths(spec,xp,zp,fit['b'],[o],15,scale),rtol=1e-10,atol=1e-7)
            print(f'{scale:3} {label:35} {fit["status"]:20} params={np.round(fit["b"],5)}',flush=True)
    ses=lfilter([.2],[1,-.8],y,zi=[.8*y[0]])[0]
    for h in HORIZONS:
        oo=np.arange(N_FIT-1,N_READ-h); tt=oo+h
        for name,p in [('Naive',y[oo]),('SES 0.2',ses[oo]),('Seasonal naive',y[tt-S])]: score('baseline',name,'rolling',h,oo,tt,p)
    tt=np.arange(N_FIT,N_READ); oo=np.full(S,N_FIT-1)
    for name,p in [('Naive',y[oo]),('Seasonal naive',y[tt-S])]:score('baseline',name,'fixed_origin',S,oo,tt,p)
    tables={'parameter_estimates':params,'parameter_covariance':covs,'fit_diagnostics':fits,'lm_iterations':traces,'multistart_results':multistart,'validation_metrics':validation,'validation_forecasts':predictions,'training_innovations':resid}
    for name,rows in tables.items(): pd.DataFrame(rows).to_csv(out/f'{name}.csv',index=False)
    f=pd.DataFrame(fits); p=pd.DataFrame(params); v=pd.DataFrame(validation); tr=pd.DataFrame(traces)
    print('\nPARAMETER ESTIMATES (conditional 95% t intervals)\n',p.to_string(index=False,float_format=lambda x:f'{x:.6g}'))
    print('\nFIT DIAGNOSTICS\n',f.to_string(index=False,float_format=lambda x:f'{x:.6g}'))
    print('\nVALIDATION RMSE (original token scale; strict origins)\n',v.pivot(index=['scale','model'],columns='horizon',values='RMSE').round(2).to_string())
    fig,axs=plt.subplots(1,2,figsize=(12,5),layout='constrained')
    for ax,scale in zip(axs,['log','raw']):
        for name,g in tr[tr.scale==scale].groupby('model',sort=False):
            ax.plot(g.iteration,g.SSE/g.SSE.iloc[0],label=name)
        ax.set(title=f'{scale} scale',xlabel='LM trial iteration',ylabel='SSE / initial SSE');ax.grid(alpha=.25);ax.legend(fontsize=7)
    fig.suptitle('Levenberg–Marquardt convergence (selected starts)');fig.savefig(out/'lm_convergence.png',dpi=160);plt.close(fig)
    fig,axs=plt.subplots(1,2,figsize=(13,6),layout='constrained')
    for ax,scale in zip(axs,['log','raw']):
        sub=p[p.scale==scale].reset_index(drop=True)
        for i,r in sub.iterrows():
            color='tab:blue' if r.CI_reliable_local else 'tab:orange'
            if np.isfinite(r.std_error):ax.errorbar(r.estimate,i,xerr=[[r.estimate-r.CI_low],[r.CI_high-r.estimate]],fmt='o',color=color,capsize=3)
            else:ax.plot(r.estimate,i,'x',color=color)
        ax.set_yticks(range(len(sub)),[f'{r.model}: {r.parameter}' for _,r in sub.iterrows()],fontsize=8);ax.invert_yaxis();ax.axvline(0,color='gray',ls='--');ax.set(xlabel='Coefficient and local 95% CI',title=f'{scale} scale');ax.grid(axis='x',alpha=.2)
    fig.suptitle('LM estimates (orange: convergence/boundary/conditioning warning)');fig.savefig(out/'parameter_intervals.png',dpi=160);plt.close(fig)
    fig,ax=plt.subplots(figsize=(11,6),layout='constrained')
    sub=v[(v.protocol=='rolling')&(v.horizon==15)].sort_values('RMSE');ax.barh([f'{r.scale}: {r.model}' for _,r in sub.iterrows()],sub.RMSE);ax.invert_yaxis();ax.set(title='Day 4: 15-minute validation forecasts',xlabel='RMSE (generated tokens/minute)',ylabel='Model');ax.grid(axis='x',alpha=.2);fig.savefig(out/'validation_rmse.png',dpi=160);plt.close(fig)
    summary=dict(fit_rows=N_FIT,validation_rows=S,test_read=False,seasonal_period=S,coefficient_bound=BOUND,no_drift=True,method='Explicit LM conditional SSE; analytic residual Jacobian; four starts; no parameter selection on test',notes=['ARMA on differences and ARIMA on levels share estimates.','Log inverse uses expm1 without bias correction.','Seasonal burn-in leaves only 1439 effective observations for D=1; covariance is local and approximate.','SSE and innovation variance cannot be compared across different scales or effective samples.','No model selected; use validation plus diagnostic evidence.','Local confidence intervals reflect conditional least squares under working innovation assumptions; residual adequacy is not established.','Fixed-origin horizon 1440 denotes the full path, not only the endpoint.','Convergence traces are normalized by each selected start, not comparable as absolute fit criteria.'],causality_check='PASS')
    (out/'summary.json').write_text(json.dumps(summary,indent=2),encoding='utf-8')
    print('\nCausality checks: PASS. Outputs:',out.resolve())

if __name__=='__main__': main()

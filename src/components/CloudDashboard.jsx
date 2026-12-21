import React, { useEffect, useRef, useState } from 'react';
import { Activity, AlertTriangle, ClipboardList, Gauge } from 'lucide-react';
import { LineChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis, CartesianGrid } from 'recharts';
import Sidebar from './Sidebar';
import { requestJson } from '../services/imsApi';

const scenarios = {
  normal: 'Normal operation', bearing: 'Bearing degradation', vibration: 'Warning · elevated vibration',
  thermal: 'Thermal overload', current: 'Excessive current', rpm: 'RPM instability', combined: 'Critical · combined faults'
};
const metrics = {
  vibration_rms: ['Vibration', 'mm/s'], temperature_celsius: ['Temperature', '°C'],
  current_amps: ['Current', 'A'], rpm: ['Speed', 'RPM']
};
const button = 'rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold text-xs px-4 py-2.5';
const field = 'rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-2 text-sm';
const level = risk => risk >= 75 ? 'Critical' : risk >= 35 ? 'Warning' : 'Normal';

function Workflow({ alerts, busy, submit }) {
  return <section className="saas-card p-5 space-y-4">
    <h2 className="font-bold">Alerts, maintenance tasks & work orders</h2>
    {!alerts.length && <p className="text-sm">No alerts recorded.</p>}
    {alerts.map(a => {
      const path = '/api/demo/orders/' + a.work_order;
      const update = status => submit(path, { status }, 'PATCH');
      return <article key={a.id} className="border-t dark:border-slate-700 pt-3 flex flex-wrap justify-between gap-3">
        <div className="text-sm">
          <strong>{a.machine} · {a.resolved_at ? 'Resolved' : a.severity} · Alert #{a.id}</strong>
          <p>{a.recommendation}</p>
          {a.task && <p>Task #{a.task} · {a.action}</p>}
          {a.work_order && <p>Work order #{a.work_order} · {a.status}</p>}
        </div>
        {!a.resolved_at && <fieldset disabled={busy} className="flex flex-wrap items-center gap-2">
          {!a.task ? <button className={button} onClick={() => submit('/api/demo/alerts/' + a.id + '/task')}>Create task</button>
            : !a.work_order ? <button className={button} onClick={() => submit('/api/demo/tasks/' + a.task + '/order')}>Create work order</button>
            : <>
              {a.status === 'OPEN' && <button className={button} onClick={() => update('SCHEDULED')}>Schedule</button>}
              {a.status === 'IN_PROGRESS'
                ? <button className={button} onClick={() => update('COMPLETED')}>Complete work</button>
                : <button className={button} onClick={() => update('IN_PROGRESS')}>Start work</button>}
              <button className="text-xs text-rose-500" onClick={() => update('CANCELLED')}>Cancel order</button>
            </>}
        </fieldset>}
      </article>;
    })}
  </section>;
}

export default function CloudDashboard() {
  const [tab, navigate] = useState('overview');
  const [dark, setDark] = useState(false);
  const [data, setData] = useState({ histories: [], alerts: [] });
  const [machine, select] = useState('DEMO-01');
  const [scenario, choose] = useState('normal');
  const [metric, plot] = useState('risk');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [question, ask] = useState('condition');
  const latestRequest = useRef(0);
  const history = data.histories.find(h => h.machine === machine);
  const rows = history?.rows || [];
  const last = rows.at(-1);
  const alerts = data.alerts.filter(a => !a.resolved_at);
  const step = rows.filter(r => r.scenario === scenario).length;
  const series = rows.map(r => ({ ...r.sensors, risk: r.risk, time: new Date(r.recorded_at).toLocaleTimeString() }));

  async function refresh() {
    const id = ++latestRequest.current;
    try {
      const response = await requestJson('/api/demo');
      if (latestRequest.current === id) setData(response);
    } catch (e) {
      if (latestRequest.current === id) setError(e.message);
    }
  }
  useEffect(() => {
    refresh();
    const timer = setInterval(() => { if (!document.hidden) refresh(); }, 15000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => { document.documentElement.classList.toggle('dark', dark); }, [dark]);

  async function submit(path, payload = {}, method = 'POST') {
    setBusy(true);
    setError('');
    try {
      await requestJson(path, { method, body: JSON.stringify(payload) });
      await refresh();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  function changeTab(next) {
    navigate(next);
    plot(next === 'telemetry' ? 'vibration_rms' : 'risk');
  }
  const cards = [
    [Activity, 'Health index', last ? (100 - last.risk) + ' / 100' : '—'],
    [Gauge, 'Risk index', last ? last.risk + ' · ' + level(last.risk) : '—'],
    [AlertTriangle, 'Open fleet alerts', alerts.length],
    [ClipboardList, 'RUL estimate', history?.rulEstimateDays != null ? history.rulEstimateDays + ' days' : 'Insufficient history']
  ];
  return <div className="min-h-screen bg-[#f8fafc] dark:bg-[#0b0f19] text-slate-800 dark:text-slate-100 flex flex-col lg:flex-row">
    <Sidebar cloud activeTab={tab} setActiveTab={changeTab} isDarkMode={dark} setIsDarkMode={setDark}
      onOpenInjector={() => { choose('combined'); changeTab('simulator'); }} activeAlertCount={alerts.length} />
    <main className="flex-1 min-w-0 w-full max-w-7xl mx-auto px-4 lg:px-8 py-6 space-y-5">
      <p className="text-xs font-bold text-indigo-700 dark:text-indigo-300">Demonstration Mode — Synthetic Sensor Data with Live ML Inference</p>
      {error && <p role="alert" className="text-sm text-rose-600">{error} <button onClick={() => { setError(''); refresh(); }}>Refresh</button></p>}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {cards.map(([Icon, label, value]) => <div key={label} className="saas-card p-5">
          <div className="flex justify-between items-center text-xs font-bold uppercase text-slate-500 dark:text-slate-400">{label}<Icon size={19}/></div>
          <p className="mt-2 text-lg font-black">{value}</p>
        </div>)}
      </div>
      {tab === 'ims' ? <section className="saas-card p-6 space-y-3">
        <h1 className="font-bold">IMS Risk Analysis · Local research only</h1>
        <p>Historical bearing recordings and the eight-channel research model stay in the local research environment. The synthetic motor simulator uses a separate model.</p>
        <button className={button} onClick={() => changeTab('simulator')}>Open simulator</button>
      </section> : <>
        <section className="saas-card p-5 space-y-4">
          <h1 className="font-black text-lg">{tab === 'overview' ? 'Fleet overview' : tab === 'telemetry' ? 'Real-time telemetry' : 'Synthetic motor simulator'}</h1>
          <fieldset className="flex flex-wrap gap-3" disabled={busy}>
            <select className={field} aria-label="Motor" value={machine} onChange={e => select(e.target.value)}>
              {data.histories.map(h => <option key={h.machine}>{h.machine}</option>)}
            </select>
            <select className={field + ' max-w-full'} aria-label="Scenario" value={scenario} onChange={e => choose(e.target.value)}>
              {Object.entries(scenarios).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
            </select>
            <button disabled={!history} className={button} onClick={() => submit('/api/demo/simulate', { device_uuid: machine, scenario, step })}>
              {busy ? 'Processing…' : 'Run simulation'}
            </button>
          </fieldset>
          <p className="text-xs">Each run generates one measurement and scores it with Isolation Forest. Repeat bearing degradation to increase simulated wear.</p>
          {!last ? <p>Run a simulation to record the first reading.</p> : <>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              {Object.entries(metrics).map(([key, [name,unit]]) => <button key={key} onClick={() => plot(key)}
                className="text-left p-3 rounded-xl bg-slate-100 dark:bg-slate-800">
                <span className="text-xs">{name}</span><strong className="block text-base">{last.sensors[key]} {unit}</strong>
              </button>)}
            </div>
            <p className="text-xs">{last.version} · {new Date(last.recorded_at).toLocaleString()} · {scenarios[last.scenario] || 'Custom synthetic input'}</p>
            <p className="text-sm"><strong>Anomaly score {last.anomaly.toFixed(4)}</strong> · Risk and health are relative indices. No calibrated failure probability or industrial accuracy is claimed.</p>
            <p className="font-semibold text-sm">{last.recommendation}</p>
          </>}
        </section>
        {tab === 'copilot' && <section className="saas-card p-5 space-y-3">
          <h2 className="font-bold">FactoryGPT · Demo reading guide</h2>
          <select className={field} value={question} onChange={e => ask(e.target.value)}>
            <option value="condition">What should I inspect?</option><option value="risk">How is risk calculated?</option>
          </select>
          <p>{question === 'condition' ? last?.recommendation || 'Record a reading first.' : 'The model combines joint and single-sensor anomaly scores. The risk index reaches warning at 35 and critical at 75.'}</p>
        </section>}
        {tab === 'energy' && <section className="saas-card p-5">
          <h2 className="font-bold">Energy insights · Simulated current</h2>
          <p>{last ? last.sensors.current_amps + ' A' : 'Awaiting a measurement'}. Energy use requires voltage, power factor and elapsed time.</p>
        </section>}
        {tab === 'iot' && <section className="saas-card p-5 space-y-2 text-sm">
          <h2 className="font-bold">IoT ingestion · Synthetic inputs only</h2>
          <code>POST /api/v1/telemetry/ingest</code>
          <p>Requires operator authorization. Use simulation=true, device_uuid DEMO-01 or DEMO-02 and numeric vibration_rms, temperature_celsius, current_amps and rpm.</p>
        </section>}
        {last && <section className="saas-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-bold">{machine} · {tab === 'analytics' ? 'Recorded observations' : 'Sensor & risk trends'}</h2>
            <select className={field} aria-label="Trend" value={metric} onChange={e => plot(e.target.value)}>
              <option value="risk">Risk index</option>
              {Object.entries(metrics).map(([key,[name,unit]]) => <option value={key} key={key}>{name} ({unit})</option>)}
            </select>
          </div>
          <ResponsiveContainer width="100%" height={190}><LineChart data={series}>
            <CartesianGrid strokeDasharray="4 4" vertical={false}/><XAxis dataKey="time" fontSize={10} minTickGap={35}/>
            <YAxis width={40} fontSize={11} domain={metric === 'risk' ? [0,100] : ['auto','auto']}/>
            <Tooltip contentStyle={{ color: '#1e293b' }}/><Line dataKey={metric} stroke="#6366f1" strokeWidth={2.5} isAnimationActive={false}/>
          </LineChart></ResponsiveContainer>
          {tab === 'analytics' && rows.slice(-10).reverse().map(r => <p key={r.id} className="text-xs">{new Date(r.recorded_at).toLocaleString()} · {r.scenario} · risk {r.risk} · score {r.anomaly}</p>)}
        </section>}
        <Workflow alerts={data.alerts} busy={busy} submit={submit}/>
      </>}
    </main>
  </div>;
}

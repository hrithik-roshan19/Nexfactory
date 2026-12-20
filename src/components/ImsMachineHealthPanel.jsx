import React, { useEffect, useRef, useState } from 'react';
import { Activity, Cpu, Gauge, HeartPulse, Play, RefreshCw, Save, ShieldAlert, Square, Thermometer, Zap } from 'lucide-react';
import {
  fetchLatestMachineTelemetry,
  fetchSensorThresholds,
  fetchSimulatorStatus,
  saveSensorThresholds,
  startImsSimulation,
  stopImsSimulation
} from '../services/telemetryApi';

const MACHINE_ID = 'SIM-IMS-001';
const DATASETS = ['1st_test', '2nd_test', '3rd_test'];
const SPEEDS = [1, 10, 100];
const LIMIT_FIELDS = {
  vibration: ['warning', 'critical'],
  temperature: ['warning', 'critical'],
  current: ['warning', 'critical', 'baseline', 'warningRatio', 'criticalRatio'],
  rpm: ['min', 'max', 'warningMin', 'warningMax']
};
const SENSOR_META = {
  vibration: { label: 'Vibration RMS', unit: 'sensor units', icon: Activity },
  temperature: { label: 'Temperature', unit: '°C', icon: Thermometer },
  current: { label: 'Motor current', unit: 'A', icon: Zap },
  rpm: { label: 'Motor speed', unit: 'RPM', icon: Gauge }
};
const statusTone = {
  NORMAL: 'text-emerald-700 bg-emerald-50 dark:text-emerald-300 dark:bg-emerald-950/40',
  LOW: 'text-emerald-700 bg-emerald-50 dark:text-emerald-300 dark:bg-emerald-950/40',
  WARNING: 'text-amber-700 bg-amber-50 dark:text-amber-300 dark:bg-amber-950/40',
  MEDIUM: 'text-amber-700 bg-amber-50 dark:text-amber-300 dark:bg-amber-950/40',
  HIGH: 'text-orange-700 bg-orange-50 dark:text-orange-300 dark:bg-orange-950/40',
  CRITICAL: 'text-rose-700 bg-rose-50 dark:text-rose-300 dark:bg-rose-950/40',
  UNCONFIGURED: 'text-slate-600 bg-slate-100 dark:text-slate-300 dark:bg-slate-800',
  UNAVAILABLE: 'text-slate-600 bg-slate-100 dark:text-slate-300 dark:bg-slate-800'
};

function emptyLimits() {
  return Object.fromEntries(Object.entries(LIMIT_FIELDS).map(([sensor, fields]) => [
    sensor, Object.fromEntries(fields.map((field) => [field, '']))
  ]));
}

function formatValue(value, digits = 2) {
  return value === null || value === undefined || !Number.isFinite(Number(value)) ? '--' : Number(value).toFixed(digits);
}

function formatTimestamp(value) {
  if (!value) return '--';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function StatusPill({ value }) {
  const status = value || 'UNAVAILABLE';
  return <span className={`inline-flex rounded-full px-2.5 py-1 text-[10px] font-black uppercase tracking-wide ${statusTone[status] || statusTone.UNCONFIGURED}`}>{status.replaceAll('_', ' ')}</span>;
}

function SensorCard({ name, value, unit, status, icon: Icon, score }) {
  return (
    <article className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-950">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2 text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400"><Icon className="h-4 w-4 text-indigo-500" />{name}</div>
        <StatusPill value={status} />
      </div>
      <div className="mt-4 font-mono-numbers text-2xl font-black text-slate-900 dark:text-white">{formatValue(value)} <span className="text-xs font-bold text-slate-400">{unit}</span></div>
      {score !== undefined && <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">Component risk {formatValue(score, 0)} / 100</div>}
    </article>
  );
}

export default function ImsMachineHealthPanel() {
  const [simulation, setSimulation] = useState(null);
  const [telemetry, setTelemetry] = useState(null);
  const [dataset, setDataset] = useState('1st_test');
  const [speed, setSpeed] = useState(1);
  const [limits, setLimits] = useState(emptyLimits);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [savingLimits, setSavingLimits] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const limitsLoaded = useRef(false);

  useEffect(() => {
    let mounted = true;
    let failures = 0;
    let timer;
    const refresh = async () => {
      try {
        const [nextSimulation, nextTelemetry] = await Promise.all([
          fetchSimulatorStatus(),
          fetchLatestMachineTelemetry(MACHINE_ID)
        ]);
        if (!mounted) return;
        failures = 0;
        setSimulation(nextSimulation);
        setTelemetry(nextTelemetry);
        setError(null);
        if (nextTelemetry && !limitsLoaded.current) {
          try {
            const saved = await fetchSensorThresholds(MACHINE_ID);
            if (mounted) setLimits(Object.fromEntries(Object.entries(emptyLimits()).map(([sensor, fields]) => [
              sensor, Object.fromEntries(Object.keys(fields).map((field) => [field, saved?.[sensor]?.[field] ?? '']))
            ])));
            limitsLoaded.current = true;
          } catch {
            // The simulator has not registered this machine yet.
          }
        }
      } catch (loadError) {
        failures++;
        if (mounted) setError(loadError.message || 'Unable to load simulator and machine data.');
      } finally {
        if (mounted) setLoading(false);
        if (mounted && failures < 3) timer = setTimeout(refresh, 2000);
      }
    };
    refresh();
    return () => {
      mounted = false;
      clearTimeout(timer);
    };
  }, [refreshKey]);

  const runSimulationAction = async (action) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const next = await action();
      setSimulation(next);
      setNotice(next.active ? `Replaying ${next.dataset} vibration data at ${next.speed}x.` : 'Simulation stopped.');
    } catch (actionError) {
      setError(actionError.message || 'Simulator action failed.');
    } finally {
      setBusy(false);
    }
  };

  const saveLimits = async (event) => {
    event.preventDefault();
    setSavingLimits(true);
    setError(null);
    setNotice(null);
    const thresholds = {};
    for (const [sensor, fields] of Object.entries(limits)) {
      const configured = Object.fromEntries(Object.entries(fields)
        .filter(([, value]) => value !== '')
        .map(([key, value]) => [key, Number(value)]));
      if (Object.keys(configured).length) thresholds[sensor] = configured;
    }
    try {
      const saved = await saveSensorThresholds(MACHINE_ID, thresholds);
      setLimits(Object.fromEntries(Object.entries(emptyLimits()).map(([sensor, fields]) => [
        sensor, Object.fromEntries(Object.keys(fields).map((field) => [field, saved?.[sensor]?.[field] ?? '']))
      ])));
      limitsLoaded.current = true;
      setNotice('Machine-specific sensor limits saved.');
      const latest = await fetchLatestMachineTelemetry(MACHINE_ID);
      setTelemetry(latest);
    } catch (saveError) {
      setError(saveError.message || 'Sensor limits could not be saved.');
    } finally {
      setSavingLimits(false);
    }
  };

  const components = telemetry?.risk?.components || {};
  const sensors = telemetry?.sensors || {};
  const vibration = sensors.vibration || {};
  const temperature = sensors.temperature || {};
  const current = sensors.current || {};
  const voltage = sensors.voltage || {};
  const rpm = sensors.rpm || {};
  const inference = telemetry?.vibrationInference;

  return (
    <section className="space-y-4" aria-labelledby="multi-sensor-health-title">
      <div className="saas-card overflow-hidden">
        <div className="flex flex-col gap-4 border-b border-slate-100 p-5 dark:border-slate-800 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex items-center gap-2 text-cyan-600 dark:text-cyan-400"><Cpu className="h-4 w-4" /><span className="text-[10px] font-black uppercase tracking-[0.2em]">Sensor input architecture</span></div>
            <h3 id="multi-sensor-health-title" className="mt-1 text-lg font-black text-slate-900 dark:text-white">Multi-sensor machine health</h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">IMS vibration inference feeds the existing risk workflow alongside configurable thermal, current, and RPM limits.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className={`rounded-full px-3 py-1.5 text-[10px] font-black uppercase ${simulation?.active ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'}`}>
              {simulation?.status || 'SIMULATION STOPPED'}
            </span>
            {simulation?.active
              ? <button onClick={() => runSimulationAction(stopImsSimulation)} disabled={busy} className="inline-flex items-center gap-2 rounded-xl border border-rose-200 px-3 py-2 text-xs font-bold text-rose-700 hover:bg-rose-50 disabled:opacity-50 dark:border-rose-900 dark:text-rose-300 dark:hover:bg-rose-950/40"><Square className="h-3.5 w-3.5" />Stop simulation</button>
              : <button onClick={() => runSimulationAction(() => startImsSimulation({ dataset, speed }))} disabled={busy} className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-bold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-50"><Play className="h-3.5 w-3.5" />Start simulation</button>}
          </div>
        </div>

        <div className="space-y-5 p-5">
          <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <label className="text-[10px] font-black uppercase tracking-wider text-slate-500">Dataset
                <select value={dataset} onChange={(event) => setDataset(event.target.value)} disabled={simulation?.active} className="saas-input mt-1 block w-full text-xs normal-case">
                  {DATASETS.map((value) => <option key={value}>{value}</option>)}
                </select>
              </label>
              <label className="text-[10px] font-black uppercase tracking-wider text-slate-500">Speed
                <select value={speed} onChange={(event) => setSpeed(Number(event.target.value))} disabled={simulation?.active} className="saas-input mt-1 block w-full text-xs normal-case">
                  {SPEEDS.map((value) => <option key={value} value={value}>{value}x</option>)}
                </select>
              </label>
              <div className="col-span-2 self-end text-[11px] text-slate-500 dark:text-slate-400 sm:col-span-1">
                <div>Machine <strong className="font-mono text-slate-800 dark:text-slate-200">{simulation?.machineId || MACHINE_ID}</strong></div>
                <div>Processed {simulation?.processed || 0}{simulation?.total ? ` / ${simulation.total}` : ''} samples</div>
              </div>
            </div>
            <div className="text-right text-[11px] text-slate-500 dark:text-slate-400">
              <div>Source: <strong className="text-slate-700 dark:text-slate-200">{telemetry?.source || 'Awaiting simulator'}</strong> · Simulation: <strong>{telemetry ? (telemetry.simulation ? 'ON' : 'OFF') : '--'}</strong></div>
              <div>Latest reading: {formatTimestamp(telemetry?.timestamp || simulation?.lastTimestamp)}</div>
            </div>
          </div>

          {error && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-300">{error}</div>}
          {notice && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300">{notice}</div>}

          {loading && !telemetry ? <div className="rounded-xl bg-slate-50 p-6 text-center text-xs text-slate-500 dark:bg-slate-950">Loading machine telemetry...</div> : !telemetry ? (
            <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">No simulator telemetry yet. Start a dataset replay to populate the machine health view.</div>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <SensorCard name={SENSOR_META.vibration.label} value={vibration.rms} unit={vibration.unit || SENSOR_META.vibration.unit} status={components.vibration?.status || 'UNAVAILABLE'} score={components.vibration?.riskScore} icon={Activity} />
                <SensorCard name={SENSOR_META.temperature.label} value={temperature.value} unit={temperature.unit || '°C'} status={components.temperature?.status} score={components.temperature?.riskScore} icon={Thermometer} />
                <SensorCard name={SENSOR_META.current.label} value={current.value} unit={current.unit || 'A'} status={components.current?.status} score={components.current?.riskScore} icon={Zap} />
                <SensorCard name={SENSOR_META.rpm.label} value={rpm.value} unit={rpm.unit || 'RPM'} status={components.rpm?.status} score={components.rpm?.riskScore} icon={Gauge} />
              </div>
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-[1.2fr_1fr]">
                <div className="rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                  <div className="flex items-center gap-2 text-[10px] font-black uppercase tracking-wider text-slate-500"><ShieldAlert className="h-4 w-4 text-indigo-500" />Overall machine risk</div>
                  <div className="mt-3 flex flex-wrap items-end gap-x-6 gap-y-2">
                    <div><div className="text-[10px] text-slate-500">Risk score</div><div className="font-mono-numbers text-2xl font-black text-slate-900 dark:text-white">{formatValue(telemetry.risk?.riskScore, 0)}<span className="text-xs text-slate-400"> / 100</span></div></div>
                    <div><div className="text-[10px] text-slate-500">Risk level</div><div className="mt-1"><StatusPill value={telemetry.risk?.riskLevel} /></div></div>
                    <div><div className="text-[10px] text-slate-500">Health index</div><div className="font-mono-numbers text-xl font-black text-emerald-600 dark:text-emerald-400">{formatValue(telemetry.risk?.healthIndex, 0)}</div></div>
                    <div><div className="text-[10px] text-slate-500">Voltage</div><div className="font-mono-numbers text-xl font-black text-slate-900 dark:text-white">{formatValue(voltage.value)} <span className="text-xs text-slate-400">{voltage.unit || 'V'}</span></div></div>
                  </div>
                  <div className="mt-3 text-xs leading-relaxed text-slate-700 dark:text-slate-300"><strong>Recommended action:</strong> {telemetry.risk?.recommendedAction || 'Configure limits or provide an IMS-compatible vibration window.'}</div>
                </div>
                <div className="rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                  <div className="flex items-center gap-2 text-[10px] font-black uppercase tracking-wider text-slate-500"><HeartPulse className="h-4 w-4 text-rose-500" />Vibration model status</div>
                  <div className="mt-3"><StatusPill value={inference?.status === 'complete' ? telemetry.risk?.components?.vibration?.status : inference?.status?.toUpperCase()} /></div>
                  <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400">{inference?.message || `${inference?.result?.model_name || 'IMS Isolation Forest'} supplied the vibration result.`}</p>
                  {inference?.result && <p className="mt-2 text-[11px] text-slate-500">Anomaly score {formatValue(inference.result.anomaly_score, 5)} · {inference.result.sample_count} samples · {inference.result.feature_count} features</p>}
                </div>
              </div>
            </>
          )}

          <details className="rounded-2xl border border-slate-200 dark:border-slate-800">
            <summary className="cursor-pointer px-4 py-3 text-xs font-bold text-slate-700 dark:text-slate-200">Configure machine-specific sensor limits</summary>
            <form onSubmit={saveLimits} className="space-y-4 border-t border-slate-100 p-4 dark:border-slate-800">
              <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">Limits are unconfigured by default. Set values for the connected motor and its sensor ratings; no general-purpose industrial limits are assumed.</p>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
                {Object.entries(LIMIT_FIELDS).map(([sensor, fields]) => (
                  <fieldset key={sensor} className="rounded-xl bg-slate-50 p-3 dark:bg-slate-950">
                    <legend className="px-1 text-[10px] font-black uppercase tracking-wider text-slate-600 dark:text-slate-300">{sensor} limits</legend>
                    <div className="space-y-2">
                      {fields.map((field) => <label key={field} className="block text-[10px] font-semibold text-slate-500">{field.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`)}
                        <input type="number" step="any" min="0" value={limits[sensor][field]} onChange={(event) => setLimits((currentLimits) => ({
                          ...currentLimits,
                          [sensor]: { ...currentLimits[sensor], [field]: event.target.value }
                        }))} className="saas-input mt-1 w-full text-xs" />
                      </label>)}
                    </div>
                  </fieldset>
                ))}
              </div>
              <div className="flex justify-end"><button type="submit" disabled={savingLimits || !telemetry} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 hover:border-indigo-300 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200"><Save className="h-3.5 w-3.5" />{savingLimits ? 'Saving...' : 'Save limits'}</button></div>
            </form>
          </details>

          <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400">
            <span>{simulation?.lastError || 'Readings refresh every 2 seconds while this panel is mounted.'}</span>
            <button onClick={() => setRefreshKey(key => key + 1)} disabled={loading} className="inline-flex items-center gap-1.5 font-bold hover:text-indigo-600"><RefreshCw className="h-3 w-3" />Refresh</button>
          </div>
        </div>
      </div>
    </section>
  );
}

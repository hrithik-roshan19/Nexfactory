import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Database,
  HeartPulse,
  RefreshCw,
  ShieldAlert,
  TrendingDown,
  TrendingUp
} from 'lucide-react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts';
import { fetchImsDashboardData, predictImsVibration } from '../services/imsApi';
import ImsMaintenanceWorkflow from './ImsMaintenanceWorkflow';
import ImsMachineHealthPanel from './ImsMachineHealthPanel';

const riskTone = {
  LOW: 'text-emerald-600 dark:text-emerald-400',
  MEDIUM: 'text-amber-600 dark:text-amber-400',
  HIGH: 'text-orange-600 dark:text-orange-400',
  CRITICAL: 'text-rose-600 dark:text-rose-400'
};

const riskSurface = {
  LOW: 'bg-emerald-50 border-emerald-200 dark:bg-emerald-950/30 dark:border-emerald-900',
  MEDIUM: 'bg-amber-50 border-amber-200 dark:bg-amber-950/30 dark:border-amber-900',
  HIGH: 'bg-orange-50 border-orange-200 dark:bg-orange-950/30 dark:border-orange-900',
  CRITICAL: 'bg-rose-50 border-rose-200 dark:bg-rose-950/30 dark:border-rose-900'
};

function formatNumber(value, digits = 1) {
  return value != null && Number.isFinite(Number(value)) ? Number(value).toFixed(digits) : '--';
}

function formatPercent(value) {
  return value != null && Number.isFinite(Number(value)) ? `${(Number(value) * 100).toFixed(1)}%` : '--';
}

function formatTimestamp(value) {
  if (!value) return '--';
  const timestamp = new Date(value.replace(' ', 'T'));
  return Number.isNaN(timestamp.getTime()) ? value : timestamp.toLocaleString();
}

function EmptyState({ message }) {
  return (
    <div className="flex min-h-32 items-center justify-center rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 text-sm text-slate-500 dark:text-slate-400">
      {message}
    </div>
  );
}

  function parseVibrationText(value) {
    const trimmed = value.trim();
    if (!trimmed) throw new Error('Provide a vibration window before analyzing.');

    let parsed;
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      parsed = JSON.parse(trimmed);
      parsed = parsed.vibration || parsed;
    } else {
      parsed = trimmed.split(/\r?\n/).filter(Boolean).map((line) => line.trim().split(/[\s,]+/).map(Number));
    }

    if (!Array.isArray(parsed) || parsed.length < 32) {
      throw new Error('The window must contain at least 32 samples.');
    }
    if (parsed.some((row) => !Array.isArray(row) || row.length !== 8 || row.some((value) => !Number.isFinite(Number(value))))) {
      throw new Error('Each sample must contain exactly 8 finite numeric channel values.');
    }
    return parsed.map((row) => row.map(Number));
  }

function MetricCard({ label, value, icon: Icon, tone = 'text-slate-900 dark:text-white', subtext }) {
  return (
    <div className="saas-card p-5">
      <div className="flex items-start justify-between gap-3">
        <span className="text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-slate-400">{label}</span>
        <Icon className="h-4 w-4 text-indigo-500" />
      </div>
      <div className={`mt-3 text-2xl font-black font-mono-numbers ${tone}`}>{value}</div>
      {subtext && <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">{subtext}</div>}
    </div>
  );
}

export default function ImsRiskDashboard() {
  const [data, setData] = useState(null);
  const [selectedDataset, setSelectedDataset] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [liveText, setLiveText] = useState('');
  const [liveFileName, setLiveFileName] = useState('');
  const [livePrediction, setLivePrediction] = useState(null);
  const [liveError, setLiveError] = useState(null);
  const [isLiveLoading, setIsLiveLoading] = useState(false);

  const loadData = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const nextData = await fetchImsDashboardData();
      setData(nextData);
      setError(nextData.warning);
      setSelectedDataset((current) => current || nextData.datasetSummary[0]?.dataset || '');
      setLastUpdated(new Date());
    } catch (loadError) {
      setError(loadError.message || 'Unable to load IMS risk data.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const selectedTrend = useMemo(() => {
    if (!data) return [];
    return data.trends
      .filter((point) => point.dataset === selectedDataset)
      .map((point) => ({
        ...point,
        label: formatTimestamp(point.timestamp)
      }));
  }, [data, selectedDataset]);

  const handleLiveFile = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setLiveFileName(file.name);
    setLiveError(null);
    setLivePrediction(null);
    setLiveText(await file.text());
  };

  const handleLivePrediction = async () => {
    setIsLiveLoading(true);
    setLiveError(null);
    setLivePrediction(null);
    try {
      const vibration = parseVibrationText(liveText);
      const result = await predictImsVibration(vibration);
      setLivePrediction(result);
    } catch (predictionError) {
      setLiveError(predictionError.message || 'Unable to analyze this vibration window.');
    } finally {
      setIsLiveLoading(false);
    }
  };

  if (isLoading && !data) {
    return <div className="saas-card p-8 text-center text-sm text-slate-500 dark:text-slate-400">Loading IMS predictive-maintenance data...</div>;
  }

  if (error && !data) {
    return (
      <div className="saas-card border-rose-200 bg-rose-50 p-8 text-center dark:border-rose-900 dark:bg-rose-950/30">
        <AlertTriangle className="mx-auto h-8 w-8 text-rose-500" />
        <p className="mt-3 text-sm font-bold text-rose-700 dark:text-rose-300">IMS data unavailable</p>
        <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">{error}</p>
        <button onClick={loadData} className="mt-4 inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-700">
          <RefreshCw className="h-3.5 w-3.5" /> Retry
        </button>
      </div>
    );
  }

  if (!data || !data.current || data.datasetSummary.length === 0) {
    return <EmptyState message="No IMS risk data is available." />;
  }

  const { current } = data;
  const currentLevel = current.riskLevel;
  const gaugeValue = Math.max(0, Math.min(100, current.riskScore));

  return (
    <section className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex items-center gap-2 text-indigo-600 dark:text-indigo-400">
            <Database className="h-4 w-4" />
            <span className="text-[10px] font-black uppercase tracking-[0.2em]">IMS Reliability Intelligence</span>
          </div>
          <h2 className="mt-2 text-2xl font-black text-slate-900 dark:text-white">Historical Machine Risk</h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Temporal vibration risk, anomaly history, and maintenance guidance from IMS analysis.</p>
        </div>
        <button onClick={loadData} disabled={isLoading} className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-bold text-slate-700 shadow-sm hover:border-indigo-300 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
          <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          Refresh IMS data
        </button>
      </div>

      {error && <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold text-amber-700 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300">{error}</div>}

      <div className={`grid grid-cols-1 gap-5 rounded-2xl border p-5 lg:grid-cols-[1.25fr_1fr_1fr] ${riskSurface[currentLevel] || riskSurface.LOW}`}>
        <div className="flex items-center gap-5">
          <div className="relative h-28 w-28 shrink-0 rounded-full p-2" style={{ background: `conic-gradient(#f43f5e ${gaugeValue}%, rgba(148,163,184,.2) 0)` }}>
            <div className="flex h-full w-full items-center justify-center rounded-full bg-white dark:bg-slate-950">
              <span className={`text-2xl font-black font-mono-numbers ${riskTone[currentLevel] || riskTone.LOW}`}>{formatNumber(current.riskScore, 0)}</span>
            </div>
          </div>
          <div>
            <div className="text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-slate-400">Current machine risk</div>
            <div className={`mt-1 text-2xl font-black ${riskTone[currentLevel] || riskTone.LOW}`}>{current.riskLevel || '--'}</div>
            <div className="mt-2 text-xs text-slate-600 dark:text-slate-300">Dataset: <strong>{current.dataset || '--'}</strong></div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">{formatTimestamp(current.latestTimestamp)}</div>
          </div>
        </div>
        <MetricCard label="Health index" value={formatNumber(current.healthIndex)} icon={HeartPulse} tone="text-emerald-600 dark:text-emerald-400" />
        <div className="flex flex-col justify-center rounded-xl bg-white/70 p-4 dark:bg-slate-950/40">
          <div className="text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-slate-400">Recommended action</div>
          <div className="mt-2 text-sm font-bold leading-relaxed text-slate-800 dark:text-slate-100">{current.recommendedAction || 'No recommendation available.'}</div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <MetricCard label="Risk score" value={`${formatNumber(current.riskScore)} / 100`} icon={ShieldAlert} tone={riskTone[currentLevel] || riskTone.LOW} />
        <MetricCard label="Degradation score" value={formatNumber(current.degradationScore)} icon={TrendingDown} subtext="Normalized historical signal" />
        <MetricCard label="Rolling anomaly rate" value={formatPercent(current.rollingAnomalyRate)} icon={Activity} subtext="Prediction signal over time" />
      </div>

      <ImsMachineHealthPanel />

      <ImsMaintenanceWorkflow />

      <div className="saas-card p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <div className="flex items-center gap-2"><Activity className="h-4 w-4 text-indigo-500" /><h3 className="text-sm font-black uppercase tracking-wider text-slate-900 dark:text-white">Live vibration analysis</h3></div>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-500 dark:text-slate-400">Submit a window with one row per sample and eight channel values per row. The saved IMS model will calculate features, anomaly status, risk, health, and action.</p>
          </div>
          <label className="inline-flex cursor-pointer items-center justify-center rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:border-indigo-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
            Upload CSV / JSON
            <input type="file" accept=".csv,.txt,.json" className="sr-only" onChange={handleLiveFile} />
          </label>
        </div>
        <textarea value={liveText} onChange={(event) => { setLiveText(event.target.value); setLiveFileName(''); }} placeholder="Paste JSON [[ch1,...,ch8], ...] or CSV rows with 8 values per row" className="saas-input mt-4 min-h-28 w-full resize-y font-mono text-[11px]" aria-label="IMS vibration window" />
        <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">{liveFileName || 'Minimum 32 samples; 8 channels per sample.'}</span>
          <button onClick={handleLivePrediction} disabled={isLiveLoading || !liveText.trim()} className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-bold text-white shadow-md shadow-indigo-500/20 hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50">
            <Activity className="h-3.5 w-3.5" />
            {isLiveLoading ? 'Analyzing...' : 'Analyze vibration'}
          </button>
        </div>
        {liveError && <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-300">{liveError}</div>}
        {livePrediction && <div className="mt-4 grid grid-cols-2 gap-3 rounded-2xl border border-indigo-100 bg-indigo-50/60 p-4 sm:grid-cols-4 dark:border-indigo-900 dark:bg-indigo-950/30">
          <div><span className="text-[10px] font-black uppercase tracking-wider text-slate-500">Prediction</span><strong className={`mt-1 block text-sm ${livePrediction.is_anomaly ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}`}>{livePrediction.is_anomaly ? 'ANOMALY' : 'NORMAL'}</strong></div>
          <div><span className="text-[10px] font-black uppercase tracking-wider text-slate-500">Anomaly score</span><strong className="mt-1 block font-mono-numbers text-sm text-slate-900 dark:text-white">{Number(livePrediction.anomaly_score).toFixed(5)}</strong></div>
          <div><span className="text-[10px] font-black uppercase tracking-wider text-slate-500">Risk / health</span><strong className="mt-1 block font-mono-numbers text-sm text-slate-900 dark:text-white">{livePrediction.risk_score} / {livePrediction.health_index}</strong></div>
          <div><span className="text-[10px] font-black uppercase tracking-wider text-slate-500">Risk level</span><strong className={`mt-1 block text-sm ${riskTone[livePrediction.risk_level] || riskTone.LOW}`}>{livePrediction.risk_level}</strong></div>
          <div className="col-span-2 border-t border-indigo-100 pt-3 text-xs text-slate-700 sm:col-span-4 dark:border-indigo-900 dark:text-slate-200"><strong>Recommended action:</strong> {livePrediction.recommended_action}</div>
          <div className="col-span-2 text-[10px] text-slate-500 sm:col-span-4">{livePrediction.model_name} · {livePrediction.sample_count} samples · {livePrediction.feature_count} features</div>
        </div>}
      </div>

      <div className="saas-card p-5">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-sm font-black uppercase tracking-wider text-slate-900 dark:text-white">Dataset summary</h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Risk posture across the available IMS bearing test datasets.</p>
          </div>
          <select value={selectedDataset} onChange={(event) => setSelectedDataset(event.target.value)} className="saas-input text-xs font-bold">
            {data.datasetSummary.map((item) => <option key={item.dataset} value={item.dataset}>{item.dataset}</option>)}
          </select>
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {data.datasetSummary.map((item) => (
            <div key={item.dataset} className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-black text-slate-900 dark:text-white">{item.dataset}</span>
                <span className={`text-[10px] font-black uppercase ${riskTone[item.finalRiskLevel] || riskTone.LOW}`}>{item.finalRiskLevel || '--'}</span>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-3 text-xs">
                <div><span className="text-slate-500">Observations</span><strong className="mt-1 block text-slate-900 dark:text-white">{item.observations}</strong></div>
                <div><span className="text-slate-500">Average risk</span><strong className="mt-1 block text-slate-900 dark:text-white">{formatNumber(item.averageRisk)}</strong></div>
                <div><span className="text-slate-500">Maximum risk</span><strong className="mt-1 block text-slate-900 dark:text-white">{formatNumber(item.maximumRisk)}</strong></div>
                <div><span className="text-slate-500">Final risk</span><strong className="mt-1 block text-slate-900 dark:text-white">{formatNumber(item.finalRisk)}</strong></div>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <div className="saas-card p-5">
          <div className="mb-4 flex items-center gap-2"><TrendingDown className="h-4 w-4 text-emerald-500" /><h3 className="text-sm font-black uppercase tracking-wider text-slate-900 dark:text-white">Health trend</h3></div>
          <div className="h-72 min-h-[18rem]">
            {selectedTrend.length ? <ResponsiveContainer width="100%" height="100%"><LineChart data={selectedTrend} margin={{ top: 8, right: 8, left: -20, bottom: 4 }}><CartesianGrid strokeDasharray="3 3" stroke="#cbd5e1" opacity={0.35} /><XAxis dataKey="label" tick={{ fontSize: 10 }} minTickGap={28} /><YAxis domain={[0, 100]} tick={{ fontSize: 10 }} /><Tooltip /><Legend /><Line type="monotone" dataKey="healthIndex" name="Health index" stroke="#10b981" strokeWidth={2.5} dot={false} /></LineChart></ResponsiveContainer> : <EmptyState message="No health trend data for this dataset." />}
          </div>
        </div>
        <div className="saas-card p-5">
          <div className="mb-4 flex items-center gap-2"><TrendingUp className="h-4 w-4 text-rose-500" /><h3 className="text-sm font-black uppercase tracking-wider text-slate-900 dark:text-white">Risk trend</h3></div>
          <div className="h-72 min-h-[18rem]">
            {selectedTrend.length ? <ResponsiveContainer width="100%" height="100%"><LineChart data={selectedTrend} margin={{ top: 8, right: 8, left: -20, bottom: 4 }}><CartesianGrid strokeDasharray="3 3" stroke="#cbd5e1" opacity={0.35} /><XAxis dataKey="label" tick={{ fontSize: 10 }} minTickGap={28} /><YAxis domain={[0, 100]} tick={{ fontSize: 10 }} /><Tooltip /><Legend /><Line type="monotone" dataKey="riskScore" name="Risk score" stroke="#f43f5e" strokeWidth={2.5} dot={false} /></LineChart></ResponsiveContainer> : <EmptyState message="No risk trend data for this dataset." />}
          </div>
        </div>
      </div>

      <div className="saas-card overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-100 p-5 dark:border-slate-800"><div><h3 className="text-sm font-black uppercase tracking-wider text-slate-900 dark:text-white">Recent anomaly events</h3><p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Latest anomaly signals from the IMS prediction stream.</p></div><AlertTriangle className="h-5 w-5 text-amber-500" /></div>
        {data.events.length ? <div className="overflow-x-auto"><table className="w-full min-w-[680px] text-left text-xs"><thead className="bg-slate-50 text-[10px] font-black uppercase tracking-wider text-slate-500 dark:bg-slate-950 dark:text-slate-400"><tr><th className="px-5 py-3">Dataset</th><th className="px-5 py-3">Timestamp</th><th className="px-5 py-3">Anomaly</th><th className="px-5 py-3">Risk</th><th className="px-5 py-3">Level</th></tr></thead><tbody>{data.events.map((event, index) => <tr key={`${event.dataset}-${event.timestamp}-${index}`} className="border-t border-slate-100 dark:border-slate-800"><td className="px-5 py-3 font-bold text-slate-900 dark:text-white">{event.dataset}</td><td className="px-5 py-3 text-slate-500">{formatTimestamp(event.timestamp)}</td><td className="px-5 py-3 font-mono-numbers text-slate-700 dark:text-slate-300">{formatNumber(event.anomalyScore, 4)}</td><td className="px-5 py-3 font-mono-numbers text-slate-700 dark:text-slate-300">{formatNumber(event.riskScore)}</td><td className={`px-5 py-3 font-black ${riskTone[event.riskLevel] || riskTone.LOW}`}>{event.riskLevel || '--'}</td></tr>)}</tbody></table></div> : <div className="p-5"><EmptyState message={data.eventsAvailable ? "No recent anomaly events." : "Events unavailable."} /></div>}
      </div>

      <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
        <span>IMS service: {data.health?.status === 'ok' ? 'online' : 'degraded'}</span>
        <span>{lastUpdated ? `Updated ${lastUpdated.toLocaleTimeString()}` : 'Not updated yet'}</span>
      </div>
    </section>
  );
}

import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, ClipboardList, RefreshCw, ShieldAlert, Wrench } from 'lucide-react';
import {
  acknowledgeAlert,
  createMaintenanceTask,
  fetchActiveAlerts,
  fetchMaintenanceTasks,
  resolveAlert,
  updateMaintenanceTask
} from '../services/imsApi';

const riskTone = {
  HIGH: 'text-orange-700 bg-orange-50 border-orange-200 dark:text-orange-300 dark:bg-orange-950/30 dark:border-orange-900',
  CRITICAL: 'text-rose-700 bg-rose-50 border-rose-200 dark:text-rose-300 dark:bg-rose-950/30 dark:border-rose-900'
};

const alertStatusTone = {
  OPEN: 'text-amber-700 bg-amber-50 dark:text-amber-300 dark:bg-amber-950/40',
  ACKNOWLEDGED: 'text-indigo-700 bg-indigo-50 dark:text-indigo-300 dark:bg-indigo-950/40',
  RESOLVED: 'text-emerald-700 bg-emerald-50 dark:text-emerald-300 dark:bg-emerald-950/40'
};

const taskStatusTone = {
  OPEN: 'text-amber-700 bg-amber-50 dark:text-amber-300 dark:bg-amber-950/40',
  SCHEDULED: 'text-sky-700 bg-sky-50 dark:text-sky-300 dark:bg-sky-950/40',
  IN_PROGRESS: 'text-indigo-700 bg-indigo-50 dark:text-indigo-300 dark:bg-indigo-950/40',
  COMPLETED: 'text-emerald-700 bg-emerald-50 dark:text-emerald-300 dark:bg-emerald-950/40',
  CANCELLED: 'text-slate-600 bg-slate-100 dark:text-slate-300 dark:bg-slate-800'
};

function formatTimestamp(value) {
  if (!value) return '--';
  const normalized = String(value).replace(' ', 'T');
  const timestamp = new Date(normalized);
  return Number.isNaN(timestamp.getTime()) ? value : timestamp.toLocaleString();
}

function number(value) {
  return value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) ? Number(value).toFixed(1) : '--';
}

function StatusBadge({ status, tone }) {
  return <span className={`inline-flex rounded-full px-2.5 py-1 text-[10px] font-black uppercase tracking-wide ${tone[status] || 'text-slate-600 bg-slate-100 dark:text-slate-300 dark:bg-slate-800'}`}>{status.replaceAll('_', ' ')}</span>;
}

function EmptyState({ children }) {
  return <div className="flex min-h-28 items-center justify-center rounded-2xl border border-dashed border-slate-300 px-4 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">{children}</div>;
}

export default function ImsMaintenanceWorkflow() {
  const [alerts, setAlerts] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [actionError, setActionError] = useState(null);
  const [busyKey, setBusyKey] = useState(null);
  const [resolutionNotes, setResolutionNotes] = useState({});

  const loadData = async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const [nextAlerts, nextTasks] = await Promise.all([fetchActiveAlerts(), fetchMaintenanceTasks()]);
      setAlerts(nextAlerts);
      setTasks(nextTasks);
    } catch (error) {
      setLoadError(error.message || 'Unable to load IMS alerts and maintenance tasks.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    const interval = setInterval(loadData, 2500);
    return () => clearInterval(interval);
  }, []);

  const tasksByAlert = useMemo(() => new Map(tasks.map((task) => [String(task.alertId), task])), [tasks]);
  const highCount = alerts.filter((alert) => alert.riskLevel === 'HIGH').length;
  const criticalCount = alerts.filter((alert) => alert.riskLevel === 'CRITICAL').length;

  const runAction = async (key, action) => {
    setBusyKey(key);
    setActionError(null);
    try {
      await action();
      await loadData();
    } catch (error) {
      setActionError(error.message || 'The workflow action could not be saved.');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <section className="space-y-4" aria-labelledby="ims-workflow-title">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2 text-indigo-600 dark:text-indigo-400">
            <Wrench className="h-4 w-4" />
            <span className="text-[10px] font-black uppercase tracking-[0.2em]">Operator workflow</span>
          </div>
          <h3 id="ims-workflow-title" className="mt-1 text-lg font-black text-slate-900 dark:text-white">Alerts &amp; maintenance</h3>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Current high and critical IMS observations move from alert to tracked resolution.</p>
        </div>
        <button onClick={loadData} disabled={isLoading} className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 shadow-sm hover:border-indigo-300 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
          <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} /> Refresh workflow
        </button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="saas-card flex items-center gap-3 p-4">
          <ShieldAlert className="h-5 w-5 text-orange-500" />
          <div><div className="text-2xl font-black text-orange-600 dark:text-orange-400">{highCount}</div><div className="text-[10px] font-black uppercase tracking-wider text-slate-500">Active high risk</div></div>
        </div>
        <div className="saas-card flex items-center gap-3 p-4">
          <AlertTriangle className="h-5 w-5 text-rose-500" />
          <div><div className="text-2xl font-black text-rose-600 dark:text-rose-400">{criticalCount}</div><div className="text-[10px] font-black uppercase tracking-wider text-slate-500">Active critical risk</div></div>
        </div>
        <div className="saas-card flex items-center gap-3 p-4">
          <ClipboardList className="h-5 w-5 text-indigo-500" />
          <div><div className="text-2xl font-black text-indigo-600 dark:text-indigo-400">{tasks.filter((task) => ['OPEN', 'SCHEDULED', 'IN_PROGRESS'].includes(task.status)).length}</div><div className="text-[10px] font-black uppercase tracking-wider text-slate-500">Active maintenance tasks</div></div>
        </div>
      </div>

      {(loadError || actionError) && (
        <div role="alert" className="flex items-start justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-300">
          <span>{actionError || `Workflow unavailable: ${loadError}`}</span>
          {loadError && !isLoading && <button onClick={loadData} className="shrink-0 font-black underline">Retry</button>}
        </div>
      )}

      {isLoading && alerts.length === 0 && tasks.length === 0 ? (
        <div className="saas-card p-8 text-center text-sm text-slate-500 dark:text-slate-400">Loading active alerts and maintenance tasks...</div>
      ) : (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
          <div className="saas-card overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-100 p-4 dark:border-slate-800">
              <div><h4 className="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-white">Active alerts</h4><p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">Latest eligible observation per IMS dataset.</p></div>
              <span className="rounded-full bg-rose-50 px-2.5 py-1 text-[10px] font-black text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">{alerts.length}</span>
            </div>
            <div className="max-h-[32rem] space-y-3 overflow-y-auto p-4">
              {alerts.length === 0 ? <EmptyState>No active high or critical IMS alerts.</EmptyState> : alerts.map((alert) => {
                const linkedTask = tasksByAlert.get(String(alert.id));
                const taskId = linkedTask?.id || alert.maintenanceTaskId;
                const contributors = Object.entries(alert.components || {})
                  .filter(([, component]) => component?.status && !['NORMAL', 'UNCONFIGURED', 'LOW'].includes(component.status));
                return (
                  <article key={alert.id} className="rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div><div className="text-sm font-black text-slate-900 dark:text-white">{alert.dataset}</div><div className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">Observed {formatTimestamp(alert.timestamp)}</div></div>
                      <div className="flex flex-wrap items-center gap-2"><span className={`rounded-full border px-2.5 py-1 text-[10px] font-black ${riskTone[alert.riskLevel]}`}>{alert.riskLevel}</span><StatusBadge status={alert.status} tone={alertStatusTone} /></div>
                    </div>
                    <div className="mt-3 grid grid-cols-3 gap-2 rounded-xl bg-slate-50 p-3 text-[10px] dark:bg-slate-950">
                      <div><span className="block text-slate-500">Risk score</span><strong className="mt-0.5 block font-mono-numbers text-slate-900 dark:text-white">{number(alert.riskScore)}</strong></div>
                      <div><span className="block text-slate-500">Health index</span><strong className="mt-0.5 block font-mono-numbers text-slate-900 dark:text-white">{number(alert.healthIndex)}</strong></div>
                      <div><span className="block text-slate-500">Anomaly score</span><strong className="mt-0.5 block font-mono-numbers text-slate-900 dark:text-white">{number(alert.anomalyScore)}</strong></div>
                    </div>
                    {contributors.length > 0 && <div className="mt-3 flex flex-wrap gap-1.5">{contributors.map(([sensor, component]) => <span key={sensor} className="rounded-full bg-slate-100 px-2 py-1 text-[10px] font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-200">{sensor}: {component.status}</span>)}</div>}
                    <p className="mt-3 text-xs leading-relaxed text-slate-700 dark:text-slate-300"><span className="font-bold">Recommended action:</span> {alert.recommendedAction}</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {alert.status === 'OPEN' && <button disabled={busyKey === `ack-${alert.id}`} onClick={() => runAction(`ack-${alert.id}`, () => acknowledgeAlert(alert.id))} className="rounded-lg border border-indigo-200 px-3 py-1.5 text-[10px] font-bold text-indigo-700 hover:bg-indigo-50 disabled:opacity-50 dark:border-indigo-900 dark:text-indigo-300 dark:hover:bg-indigo-950/40">Acknowledge</button>}
                      {!taskId && <button disabled={busyKey === `task-${alert.id}`} onClick={() => runAction(`task-${alert.id}`, () => createMaintenanceTask(alert.id))} className="rounded-lg bg-indigo-600 px-3 py-1.5 text-[10px] font-bold text-white hover:bg-indigo-700 disabled:opacity-50">Create maintenance task</button>}
                      {taskId && <span className="inline-flex items-center gap-1 rounded-lg bg-indigo-50 px-3 py-1.5 text-[10px] font-bold text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-300"><Check className="h-3 w-3" /> Task #{taskId}</span>}
                      <button disabled={busyKey === `resolve-${alert.id}`} onClick={() => runAction(`resolve-${alert.id}`, () => resolveAlert(alert.id))} className="rounded-lg border border-emerald-200 px-3 py-1.5 text-[10px] font-bold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50 dark:border-emerald-900 dark:text-emerald-300 dark:hover:bg-emerald-950/40">Resolve alert</button>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>

          <div className="saas-card overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-100 p-4 dark:border-slate-800">
              <div><h4 className="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-white">Maintenance tasks</h4><p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">Task progress and resolution notes.</p></div>
              <Wrench className="h-4 w-4 text-indigo-500" />
            </div>
            <div className="max-h-[32rem] space-y-3 overflow-y-auto p-4">
              {tasks.length === 0 ? <EmptyState>Create a maintenance task from an active alert recommendation.</EmptyState> : tasks.map((task) => (
                <article key={task.id} className="rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div><div className="text-sm font-black text-slate-900 dark:text-white">{task.machine}</div><div className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">Created {formatTimestamp(task.createdAt)}</div></div>
                    <div className="flex items-center gap-2"><span className={`rounded-full border px-2 py-1 text-[10px] font-black ${riskTone[task.priority]}`}>{task.priority}</span><StatusBadge status={task.status} tone={taskStatusTone} /></div>
                  </div>
                  <p className="mt-3 text-xs font-semibold text-slate-800 dark:text-slate-200">{task.issue}</p>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">{task.recommendedAction}</p>
                  {task.resolutionNotes && <p className="mt-2 rounded-lg bg-emerald-50 px-3 py-2 text-[11px] text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300"><strong>Resolution:</strong> {task.resolutionNotes}</p>}
                  {['OPEN', 'SCHEDULED'].includes(task.status) && <button disabled={busyKey === `start-${task.id}`} onClick={() => runAction(`start-${task.id}`, () => updateMaintenanceTask(task.id, 'IN_PROGRESS'))} className="mt-3 rounded-lg bg-indigo-600 px-3 py-1.5 text-[10px] font-bold text-white hover:bg-indigo-700 disabled:opacity-50">Start task</button>}
                  {task.status === 'IN_PROGRESS' && <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                    <input aria-label={`Resolution notes for task ${task.id}`} value={resolutionNotes[task.id] || ''} onChange={(event) => setResolutionNotes((current) => ({ ...current, [task.id]: event.target.value }))} maxLength={2000} placeholder="Optional resolution notes" className="saas-input min-w-0 flex-1 text-xs" />
                    <button disabled={busyKey === `complete-${task.id}`} onClick={() => runAction(`complete-${task.id}`, () => updateMaintenanceTask(task.id, 'COMPLETED', resolutionNotes[task.id] || null))} className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-[10px] font-bold text-white hover:bg-emerald-700 disabled:opacity-50"><Check className="h-3 w-3" /> Complete task</button>
                  </div>}
                </article>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

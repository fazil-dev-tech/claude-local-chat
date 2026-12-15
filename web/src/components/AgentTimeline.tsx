import { useState } from 'react';
import {
  Activity,
  AlertCircle,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Cpu,
  ExternalLink,
  FolderArchive,
  Search,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { normalizeStructuredDeliverables } from '../lib/markdownStreaming';
import { sanitizeUrl } from '../lib/sanitize';
import type { AgentRunTrace, ArtifactPreview } from '../types/chat';

interface AgentTimelineProps {
  trace: AgentRunTrace;
  isStreaming: boolean;
  onInspect: (trace: AgentRunTrace) => void;
  onOpenArtifact?: (artifact: ArtifactPreview) => void;
}

export function AgentTimeline({ trace, isStreaming, onInspect, onOpenArtifact }: AgentTimelineProps) {
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null);
  const expanded = userExpanded ?? isStreaming;

  const runningCount = trace.steps.filter((s) => s.status === 'running').length;
  const errorCount = trace.steps.filter((s) => s.status === 'error').length;

  return (
    <div
      data-testid="agent-timeline"
      className="mb-2 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <button
          type="button"
          onClick={() => setUserExpanded(!expanded)}
          className="flex items-center gap-2 font-medium text-[var(--text-primary)] hover:text-[var(--accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] rounded"
        >
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 text-[var(--text-muted)]" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 text-[var(--text-muted)]" />
          )}
          <Activity
            className={`h-3.5 w-3.5 ${
              isStreaming ? 'text-[var(--accent)] animate-pulse' : 'text-[var(--accent)]'
            }`}
          />
          <span>
            Agent Activity · <span className="capitalize">{trace.mode}</span>
          </span>
          <span className="rounded-full bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] font-mono text-[var(--text-secondary)]">
            {runningCount > 0
              ? `${runningCount} active`
              : `${trace.steps.length} step${trace.steps.length === 1 ? '' : 's'}`}
          </span>
          {errorCount > 0 && (
            <span className="rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
              {errorCount} fallback/warn
            </span>
          )}
        </button>

        <div className="flex items-center gap-2">
          {trace.budget && (
            <span className="hidden font-mono text-[10px] text-[var(--text-muted)] sm:inline">
              {trace.budget.callsUsed}/{trace.budget.maxAgentCalls} calls ·{' '}
              {trace.budget.tokensUsed.toLocaleString()} tok
            </span>
          )}
          <button
            type="button"
            onClick={() => onInspect(trace)}
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
          >
            <Search className="h-3 w-3" />
            Inspect
          </button>
        </div>
      </div>

      {expanded && (
        <div className="space-y-2 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]/70 px-3 py-2.5">
          {trace.planNodes.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pb-1">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                Plan:
              </span>
              {trace.planNodes.map((n) => (
                <span
                  key={n.id}
                  className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)]"
                  title={n.dependsOn.length ? `Depends on: ${n.dependsOn.join(', ')}` : 'Root task'}
                >
                  {n.agentId}: {n.title}
                </span>
              ))}
            </div>
          )}

          <div className="space-y-1.5">
            {trace.steps.map((step) => (
              <div
                key={step.nodeId}
                className="flex flex-col gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-main)] px-2.5 py-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    {step.status === 'running' ? (
                      <Clock className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
                    ) : step.status === 'error' ? (
                      <AlertCircle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                    ) : step.status === 'repaired' ? (
                      <Wrench className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                    ) : (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    )}
                    <span className="font-semibold capitalize text-[var(--text-primary)]">
                      {step.agentId}
                    </span>
                    <span className="font-mono text-[10px] text-[var(--text-muted)]">
                      ({step.nodeId})
                    </span>
                  </div>

                  <div className="flex items-center gap-2 font-mono text-[10px] text-[var(--text-muted)]">
                    <span className="inline-flex items-center gap-1 rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[var(--text-secondary)]">
                      <Cpu className="h-2.5 w-2.5" />
                      {step.modelId}
                      {step.keyId ? ` · ${step.keyId}` : ''}
                    </span>
                    {step.tokens !== undefined && <span>{step.tokens.toLocaleString()} tok</span>}
                    {step.latencyMs !== undefined && <span>{step.latencyMs}ms</span>}
                    <span
                      className={`rounded px-1.5 py-0.5 uppercase ${
                        step.status === 'error'
                          ? 'bg-red-500/15 text-red-700 dark:text-red-300'
                          : step.status === 'repaired'
                            ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                            : step.status === 'fallback'
                              ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                              : step.status === 'running'
                                ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                                : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      }`}
                    >
                      {step.status}
                    </span>
                  </div>
                </div>

                {(step.outputSummary || step.error || step.partialText) && (
                  <p className="line-clamp-2 text-[11px] text-[var(--text-secondary)]">
                    {step.error || step.outputSummary || step.partialText}
                  </p>
                )}

                <StepStructuredExtras
                  output={step.structuredOutput}
                  runId={trace.runId}
                  nodeId={step.nodeId}
                  onOpenArtifact={onOpenArtifact}
                />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function StepStructuredExtras({
  output,
  runId,
  nodeId,
  onOpenArtifact,
}: {
  output: unknown;
  runId: string;
  nodeId: string;
  onOpenArtifact?: (artifact: ArtifactPreview) => void;
}) {
  if (!output || typeof output !== 'object') return null;

  const obj = output as Record<string, unknown>;
  const citations = Array.isArray(obj.citations)
    ? obj.citations.filter(
        (c): c is { title?: string; url: string } =>
          Boolean(c && typeof c === 'object' && typeof (c as { url?: unknown }).url === 'string'),
      )
    : [];
  const deliverables = normalizeStructuredDeliverables(obj.deliverables);
  const criticScore = typeof obj.score === 'number' ? obj.score : undefined;

  if (citations.length === 0 && deliverables.length === 0 && criticScore === undefined) {
    return null;
  }

  return (
    <div className="space-y-1.5 pt-0.5">
      {criticScore !== undefined && (
        <div className="inline-flex items-center gap-1.5 rounded bg-[var(--bg-elevated)] px-2 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
          <span>Review Score: {criticScore}/100</span>
          {typeof obj.approved === 'boolean' && (
            <span
              className={
                obj.approved
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-amber-600 dark:text-amber-400'
              }
            >
              · {obj.approved ? 'Approved' : 'Revision suggested'}
            </span>
          )}
        </div>
      )}

      {citations.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {citations.slice(0, 6).map((cit, i) => {
            const safeHref = sanitizeUrl(cit.url);
            if (!safeHref) return null;
            return (
              <a
                key={i}
                href={safeHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] text-[var(--accent)] hover:underline"
              >
                <ExternalLink className="h-2.5 w-2.5" />
                <span className="max-w-[180px] truncate">{cit.title || cit.url}</span>
              </a>
            );
          })}
        </div>
      )}

      {deliverables.length > 0 && onOpenArtifact && (
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() =>
              onOpenArtifact({
                id: `${runId}-${nodeId}-bundle`,
                language: 'multi',
                title: `Agent Deliverables (${deliverables.length} files)`,
                code: deliverables[0]!.code,
                files: deliverables,
                activeFilePath: deliverables[0]!.path,
              })
            }
            className="inline-flex items-center gap-1 rounded-md border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--accent)] hover:opacity-90"
          >
            <FolderArchive className="h-3 w-3" />
            <span>Open {deliverables.length} file(s) in Canvas / ZIP</span>
          </button>
        </div>
      )}
    </div>
  );
}

export function ReasoningDisclosure({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  if (!text.trim()) return null;

  return (
    <div className="mb-2 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50 text-xs">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-2 px-3 py-1.5 text-left font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
      >
        <Brain className="h-3.5 w-3.5 text-[var(--accent)]" />
        <span>Model Thinking</span>
        <Sparkles className="h-3 w-3 text-[var(--text-muted)]" />
        <span className="ml-auto text-[10px] text-[var(--text-muted)]">
          {open ? 'Hide' : `${text.length.toLocaleString()} chars`}
        </span>
      </button>
      {open && (
        <div className="max-h-60 overflow-y-auto border-t border-[var(--border-subtle)] px-3 py-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-[var(--text-secondary)]">
          {text}
        </div>
      )}
    </div>
  );
}
